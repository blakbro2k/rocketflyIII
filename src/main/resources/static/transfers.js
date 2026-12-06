import { monthPicker } from "./settings.js";
import { api } from "./access-ui.js";
import { formatAmount } from "./currency.js";

const form = document.querySelector("#transfer-search");
const start = document.querySelector("#start");
const end = document.querySelector("#end");
const status = document.querySelector("#transfer-status");
const results = document.querySelector("#transfer-results");
const button = form.querySelector("button");
const [year, month] = monthPicker.value.split("-").map(Number);
start.value = `${monthPicker.value}-01`;
end.value = `${monthPicker.value}-${new Date(year, month, 0).getDate()}`;

function addText(parent, tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  parent.append(element);
  return element;
}

function accountBlock(account, role) {
  const block = document.createElement("div");
  block.className = "transfer-node transfer-account";
  addText(block, "small", role);
  addText(block, "b", account?.name || (account?.id ? "Unnamed account" : "Restricted account"));
  const type = account?.type?.replace(/ account$/i, "");
  if (type) addText(block, "span", type[0].toUpperCase() + type.slice(1));
  else if (account?.id) addText(block, "span", "Type unavailable");
  return block;
}

function arrow() {
  const element = document.createElement("span");
  element.className = "transfer-arrow";
  element.textContent = "→";
  element.setAttribute("aria-hidden", "true");
  return element;
}

function flow(parent, source, middle, destination) {
  const row = document.createElement("div");
  row.className = "transfer-flow";
  row.append(source, arrow(), middle, arrow(), destination);
  parent.append(row);
}

function originalTransaction(leg, type) {
  const link = document.createElement("a");
  link.className = "transfer-node transfer-record";
  link.href = "account.html?" + new URLSearchParams({ id: leg.accountId, month: leg.date.slice(0, 7) });
  link.setAttribute("aria-label", `Open ${leg.account} activity for ${leg.date.slice(0, 7)}, ${type} transaction ${leg.groupId}`);
  addText(link, "b", type);
  addText(link, "span", formatAmount(leg.amount, leg.currency, { maximumFractionDigits: 12 })).className = "transfer-amount";
  addText(link, "small", `Transaction #${leg.groupId}`);
  if (leg.groupId !== leg.journalId) addText(link, "small", `Journal #${leg.journalId}`);
  addText(link, "small", leg.date);
  addText(link, "span", leg.description || "No description");
  addText(link, "small", "View account activity ↗");
  return link;
}

function alternatives(index, leg, currentNumber) {
  const numbers = index.get(leg.journalId) || [];
  return { numbers, currentNumber, count: Math.max(0, numbers.length - 1) };
}

function showAlternatives(card, leg, matches, direction) {
  if (!matches.count) return;
  addText(card, "p", `Transaction #${leg.groupId} has ${matches.count} other possible ${direction}${matches.count === 1 ? "" : "s"}:`);
  const links = document.createElement("div");
  links.className = "transfer-alternatives";
  function appendLink(parent, number) {
    const link = addText(parent, "a", `#${number}`);
    link.href = `#suggestion-${number}`;
    link.setAttribute("aria-label", `Go to suggestion ${number}`);
  }
  let shown = 0;
  for (const number of matches.numbers) {
    if (number === matches.currentNumber) continue;
    if (shown === 10) break;
    appendLink(links, number);
    shown++;
  }
  card.append(links);
  if (matches.count > shown) {
    const more = document.createElement("details");
    addText(more, "summary", `Show ${matches.count - shown} more competing suggestions`);
    more.addEventListener("toggle", () => {
      if (!more.open || more.querySelector("div")) return;
      const remaining = document.createElement("div");
      remaining.className = "transfer-alternatives";
      let skipped = 0;
      for (const number of matches.numbers) {
        if (number === matches.currentNumber || skipped++ < shown) continue;
        appendLink(remaining, number);
      }
      more.append(remaining);
    });
    card.append(more);
  }
}

function showSuggestion(suggestion, number, withdrawalMatches, depositMatches) {
  const card = document.createElement("article");
  card.className = "transfer-candidate";
  card.id = `suggestion-${number}`;
  const { withdrawal, deposit, daysApart, competing, recordedTransferOverlap } = suggestion;
  addText(card, "h2", `Transfer suggestion #${number}`).className = "transfer-card-title";
  addText(card, "h2", "Existing transactions");
  flow(card, accountBlock(withdrawal.originalSource, "Source account"), originalTransaction(withdrawal, "Withdrawal"), accountBlock(withdrawal.originalDestination, "Destination account"));
  flow(card, accountBlock(deposit.originalSource, "Source account"), originalTransaction(deposit, "Deposit"), accountBlock(deposit.originalDestination, "Destination account"));
  const proposed = document.createElement("section");
  proposed.className = "transfer-proposed";
  addText(proposed, "h2", "Suggested transfer");
  const middle = document.createElement("div");
  middle.className = "transfer-node transfer-suggested";
  addText(middle, "b", "Potential transfer");
  addText(middle, "span", formatAmount(withdrawal.amount, withdrawal.currency, { maximumFractionDigits: 12 })).className = "transfer-amount";
  addText(middle, "small", "Not yet recorded");
  flow(proposed, accountBlock(withdrawal.originalSource, "Proposed source"), middle, accountBlock(deposit.originalDestination, "Proposed destination"));
  card.append(proposed);
  addText(card, "p", `Why suggested: equal amount and currency; ${daysApart} day${daysApart === 1 ? "" : "s"} apart; distinct accounts.`);
  if (competing) {
    const otherDeposits = alternatives(withdrawalMatches, withdrawal, number);
    const otherWithdrawals = alternatives(depositMatches, deposit, number);
    const count = otherDeposits.count + otherWithdrawals.count;
    addText(card, "strong", `Competing matches: ${count} additional possible pair${count === 1 ? "" : "s"}.`);
    showAlternatives(card, withdrawal, otherDeposits, "destination");
    showAlternatives(card, deposit, otherWithdrawals, "source");
  }
  if (recordedTransferOverlap) addText(card, "strong", "Possible overlap with an existing transfer between these accounts.");
  results.append(card);
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const days = (Date.parse(end.value) - Date.parse(start.value)) / 86400000;
  results.replaceChildren();
  if (days < 0 || days > 365) {
    status.textContent = "Choose a valid date range of up to 366 days.";
    return;
  }
  button.disabled = true;
  status.textContent = "Searching authorized accounts…";
  try {
    const pairs = await api(`/api/utilities/transfers?${new URLSearchParams({ start: start.value, end: end.value })}`);
    status.textContent = pairs.length ? `${pairs.length} potential pair${pairs.length === 1 ? "" : "s"} — review before correcting.` : "No potential transfers found for this date range and your accessible accounts.";
    const withdrawalMatches = new Map(), depositMatches = new Map();
    for (const [index, { withdrawal, deposit }] of pairs.entries()) {
      if (!withdrawalMatches.has(withdrawal.journalId)) withdrawalMatches.set(withdrawal.journalId, []);
      if (!depositMatches.has(deposit.journalId)) depositMatches.set(deposit.journalId, []);
      withdrawalMatches.get(withdrawal.journalId).push(index + 1);
      depositMatches.get(deposit.journalId).push(index + 1);
    }
    for (const [index, pair] of pairs.entries()) showSuggestion(pair, index + 1, withdrawalMatches, depositMatches);
    button.textContent = "Search again / refresh";
  } catch (error) {
    status.textContent = `${error.message} Try a shorter range or check Firefly III connectivity.`;
  } finally {
    button.disabled = false;
  }
});
