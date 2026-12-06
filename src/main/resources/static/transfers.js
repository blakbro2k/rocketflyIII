import { monthPicker } from "./settings.js";
import { api } from "./access-ui.js";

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

function showLeg(parent, title, leg) {
  const section = document.createElement("section");
  addText(section, "h3", title);
  addText(section, "p", `${leg.account} · ${leg.date}`);
  addText(section, "p", leg.description || "No description");
  addText(section, "small", `Firefly transaction #${leg.groupId} · journal #${leg.journalId}`);
  parent.append(section);
}

function showSuggestion(suggestion) {
  const card = document.createElement("article");
  card.className = "transfer-candidate";
  const { withdrawal, deposit, daysApart, competing, recordedTransferOverlap } = suggestion;
  addText(card, "h2", `${withdrawal.currency} ${withdrawal.amount}`);
  const legs = document.createElement("div");
  legs.className = "transfer-legs";
  showLeg(legs, "Withdrawal", withdrawal);
  showLeg(legs, "Deposit", deposit);
  card.append(legs);
  addText(card, "p", `Why suggested: equal amount and currency; ${daysApart} day${daysApart === 1 ? "" : "s"} apart; distinct accounts.`);
  if (competing) addText(card, "strong", "Competing matches: at least one transaction has another possible partner.");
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
    for (const pair of pairs) showSuggestion(pair);
    button.textContent = "Search again / refresh";
  } catch (error) {
    status.textContent = `${error.message} Try a shorter range or check Firefly III connectivity.`;
  } finally {
    button.disabled = false;
  }
});
