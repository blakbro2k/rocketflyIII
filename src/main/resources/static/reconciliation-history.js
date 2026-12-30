import { formatAmount } from "./currency.js";
import {amount, displayMoney} from "./bank-csv.js";
import {renderFindings} from "./reconciliation-findings.js";
import { api } from "./access-ui.js";

const byId = id => document.getElementById(id);
const endpoint = id => "/api/accounts/" + encodeURIComponent(id) + "/reconciliation/history";
const money = (value, code) => value == null ? "Unavailable" : formatAmount(value, code);
let request = 0;

export function invalidateHistory() {
  request++;
  byId("last-check").textContent = "";
  byId("history-list").replaceChildren();
  byId("history").hidden = true;
}

export async function loadHistory() {
  const id = byId("account").value, version = ++request;
  const title = byId("last-check"), list = byId("history-list");
  title.textContent = "";
  list.replaceChildren();
  byId("history").hidden = true;
  if (!id) return;
  try {
    const {recent,lastSuccess} = await api(endpoint(id));
    if (version !== request) return;
    const period = run => run.start + " through " + (run.outcome === "Matched through CSV" ? run.balanceDate : run.end) + " · " + new Date(run.checkedAt).toLocaleString();
    title.textContent = lastSuccess ? "Last successful reconciliation · " + period(lastSuccess)
      : "No successful reconciliation recorded yet.";
    for (const run of recent) {
      const li = document.createElement("li");
      const missing = run.bankRows - run.matched - run.possible;
      li.textContent = [run.outcome, period(run), run.matched + "/" + run.bankRows + " matched",
        missing + " missing", run.possible + " possible", run.additional + " unconfirmed Firefly entries",
        run.balanceDate + " · " + run.currency + " closing balances · Bank " + money(run.bankClose, run.currency) + " · Firefly " + money(run.ledgerClose, run.currency)].join(" · ");
      list.append(li);
    }
    byId("history").hidden = !recent.length;
  } catch {
    if (version === request) title.textContent = "Reconciliation history unavailable.";
  }
}

export function checkAccount(total, matched, extra) {
  return total > 0 && (matched === 0 || (total >= 20 && matched / total < 0.05 && extra > 0));
}

export function verificationError(error) {
  const messages = {
    400:"Check the dates, currency and balance format, then compare again.",
    401:"Sign in again and repeat the comparison.",
    403:"Refresh the page and check that you still have reconciliation access for this account.",
    409:"A Firefly match changed during verification. Compare again before importing.",
    413:"The verification request was too large. Try a shorter audit period.",
    422:"An amount cannot be verified without rounding. Check the amounts and currency precision.",
    500:"Rocketfly III could not complete verification or save the result. Ask your administrator to check the server logs.",
    502:"Rocketfly III could not read a complete Firefly response. Retry the comparison.",
    503:"Firefly III was unavailable during verification. Try again shortly."
  };
  const reason = messages[error.status] || "Retry the comparison. If this continues, check the Rocketfly III logs.";
  return "Comparison completed. Verification failed" + (error.status ? " (HTTP " + error.status + ")" : "") + ". " + reason;
}

export function balanceDates(start, closing, openingDate) {
  const previous = new Date(start + "T00:00:00Z");
  previous.setUTCDate(previous.getUTCDate() - 1);
  const prior = previous.toISOString().slice(0,10);
  const initial = openingDate?.slice(0,10);
  const dates = "Opening balance as of " + prior + " · Closing balance as of " + closing + ".";
  return initial && prior < initial
    ? dates + " Firefly recorded the initial balance on " + initial +
      ", after the opening snapshot. The opening amount shown excludes that entry."
    : dates;
}

export function bindHelp(button, content) {
  function toggle(open) {
    content.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  }
  toggle(false);
  button.onclick = () => toggle(content.hidden);
  button.onkeydown = content.onkeydown = event => {
    if (event.key === "Escape" && !content.hidden) {
      toggle(false);
      button.focus();
    }
  };
}

function nextSteps(guidance, later, currency) {
  const render = text => text.replace(/\{(closingDifference|openingDifference)\}/g,
    (_, key) => money(guidance[key], currency));
  const steps = byId("review-steps");
  const actions = byId("review-actions");
  const messages = [...(guidance?.actions || [])];
  if (later) messages.push("Check later Firefly entries against a statement covering the rest of the period.");
  byId("review-evidence").textContent = render(guidance?.outcome || "");
  actions.replaceChildren(...messages.map(message => {
    const p = document.createElement("p");
    p.textContent = render(message);
    return p;
  }));
  byId("review-resolution").textContent = guidance?.expectedResolution || "";
  steps.hidden = !guidance && !later && byId("ledger-only").hidden;
}

function balanceReview(check, options) {
  const {calculatedClose,ledgerGap,targetGap} = check.review;
  const fmt = n => money(n,options.currency);
  const magnitude = n => fmt(n?.replace(/^-/,""));
  const zero = n => n != null && /^-?0+([.]0+)?$/.test(n);
  const rows = byId("balance-rows");
  rows.replaceChildren();
  for (const values of [
    ["Opening",check.ledgerOpen,check.ledgerOpen,check.ledgerOpen == null ? null : "0"],
    ["Closing",check.ledgerClose,calculatedClose,ledgerGap]
  ]) {
    const tr = rows.insertRow();
    values.forEach((value,i)=>{ tr.insertCell().textContent = i === 0 ? value : i === 3 ? magnitude(value) : fmt(value); });
  }
  const verdict = calculatedClose == null ? "Opening balance unavailable. The CSV closing balance could not be calculated." :
    (zero(ledgerGap) ? "Firefly and Rocketfly agree at " + fmt(calculatedClose) + ". " :
      "Rocketfly calculates a closing balance of " + fmt(calculatedClose) + ". ") +
    (zero(targetGap) ? "The CSV supports the expected closing balance." :
      "The CSV does not support the expected closing balance of " + fmt(check.bankClose) + ".");
  byId("balance-context").textContent = byId("account").selectedOptions[0].text + " · " + options.start + " through " + options.balanceDate;
  byId("balance-verdict").textContent = verdict;
  byId("balance-inferred").textContent = "Opening balance implied by the expected close and CSV activity · " + fmt(check.bankOpen);
  byId("balance-expected").textContent = "Expected closing balance · " + fmt(check.bankClose);
  const gap = byId("balance-discrepancy");
  gap.textContent = "Difference from expected · " + magnitude(targetGap) +
    (targetGap == null || zero(targetGap) ? "" : targetGap.startsWith("-") ? " above" : " below");
  gap.className = targetGap == null ? "" : zero(targetGap) ? "balance-gap-zero" : "balance-gap-nonzero";
  byId("balance-counts").textContent = byId("comparison-status").textContent;
  byId("balance-review-link").hidden = false;
  return zero(ledgerGap) && targetGap != null && !zero(targetGap) ? verdict + " " + gap.textContent : "";
}

export async function verify(bank, comparison, options, current, selection, review) {
  const panel = byId("verification");
  panel.hidden = false;
  panel.className = "pending";
  panel.textContent = "Checking transactions and balances against Firefly III…";
  const rows = bank.map(({line,date,amount,description,repeat,currency}) => {
    const journal = comparison.journals.get(line) ?? null;
    return {date, amount, repeat, currency, description:journal ? description : "", journal, possible:comparison.possibleLines.has(line)};
  });
  try {
    const {requestedEnd, ...verificationOptions} = options;
    const check = await api(endpoint(byId("account").value), "POST", {...verificationOptions,rows});
    if (!current()) return;
    selection.running(check.running);
    const title = document.createElement("strong");
    const matched = check.outcome === "Reconciled" || check.outcome === "Matched through CSV";
    title.textContent = matched ? "Transactions and balances verified from " + options.start + " through " + options.balanceDate + "."
      : check.outcome + " · " + options.currency;
    panel.className = matched ? "verified" :
      check.outcome === "Unreconciled" ? "discrepancy" : "pending";
    panel.replaceChildren(title);
    const discrepancySummary = balanceReview(check,options);
    if (discrepancySummary) title.textContent = discrepancySummary;
    function line(text) {
      const item = document.createElement("div");
      item.textContent = text;
      panel.append(item);
    }
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Audit details";
    details.append(summary);
    const balances = document.createElement("div");
    balances.className = "balance-grid";
    for (const text of ["Balance", "Bank", "Current Firefly", "Proposed Firefly",
      "Opening", check.bankOpen == null ? "Unavailable" : money(check.bankOpen, options.currency) + " (inferred from CSV and closing balance)", money(check.ledgerOpen, options.currency), "",
      "Closing", money(check.bankClose, options.currency), money(check.ledgerClose, options.currency), ""]) {
      const cell = document.createElement("span");
      cell.textContent = text;
      cell.style.overflowWrap = "anywhere";
      balances.append(cell);
    }
    const date = document.createElement("small");
    date.className = "balance-date";
    date.textContent = check.initialIncluded
      ? "Opening includes the initial balance recorded on " + options.start + ". Closing balance as of " + options.balanceDate + "."
      : balanceDates(options.start, options.balanceDate, check.openingDate);
    const later = comparison.unmatched.some(entry => entry.date > options.balanceDate);
    function metric(label) {
      const row = document.createElement("p");
      row.className = "balance-metric";
      const name = document.createElement("span");
      name.textContent = label;
      const value = document.createElement("strong");
      row.append(name, value);
      return {row,value};
    }
    const adjustment = metric("Net adjustment");
    const discrepancy = metric("Projected closing balance discrepancy");
    const help = byId("balance-help").cloneNode(true);
    help.id = "gap-help";
    help.title = "What does this mean?";
    help.setAttribute("aria-label", help.title);
    help.setAttribute("aria-controls", "gap-explanation");
    const explanation = document.createElement("p");
    explanation.id = "gap-explanation";
    bindHelp(help, explanation);
    discrepancy.row.firstChild.append(help);
    const units = value => amount(String(value).replace(/(\.\d{8})0+$/, "$1"));
    const shown = n => formatAmount(displayMoney(n), options.currency);
    let requestId = 0;
    async function updateProjection() {
      const id = ++requestId;
      let result;
      if (selection.count) {
        balances.children[11].textContent = adjustment.value.textContent = discrepancy.value.textContent = "…";
        explanation.textContent = "Calculating selected imports…";
        selection.showProjection?.(null);
        try {
          result = await api(endpoint(byId("account").value) + "?projection","POST",{
            cutoff:options.balanceDate,bankClose:check.bankClose,ledgerClose:check.ledgerClose,rows:selection.movements
          });
        } catch {
          if (!current() || id !== requestId) return;
          balances.children[11].textContent = adjustment.value.textContent = discrepancy.value.textContent = "Unavailable";
          explanation.textContent = "Compare again to retry the projection.";
          return;
        }
        if (!current() || id !== requestId) return;
      } else {
        result = {net:"0",close:check.ledgerClose,gap:check.difference};
      }
      const net = units(result.net);
      const close = result.close == null ? null : units(result.close);
      const gap = result.gap == null ? null : units(result.gap);
      selection.showProjection?.({net,close,gap});
      balances.children[7].textContent = money(check.ledgerOpen, options.currency);
      balances.children[11].textContent = close == null ? "Unavailable" : shown(close);
      adjustment.value.textContent = shown(net);
      adjustment.row.title = "Selected transactions through the closing balance date";
      discrepancy.value.textContent = gap == null ? "Unavailable" : shown(gap);
      discrepancy.row.className = "balance-metric" + (gap == null ? "" : gap === 0n ? " balance-gap-zero" : " balance-gap-nonzero");
      explanation.textContent = gap == null
        ? "Both closing balances are needed to calculate the difference."
        : gap === 0n
          ? "The projected closing balances match. A zero difference alone doesn’t confirm that all transactions match."
          : "After selected imports, Firefly III would still be " + shown(gap < 0n ? -gap : gap) + (gap > 0n ? " below" : " above") +
            " your bank balance on " + options.balanceDate + ".";
    }
    if (matched) void updateProjection();
    details.append(balances, date, adjustment.row, discrepancy.row, explanation);
    const counts = document.createElement("p");
    counts.textContent = byId("comparison-status").textContent;
    details.append(counts);
    byId("comparison-status").textContent = "";
    panel.append(details);
    if (matched) {
      review.prepare(comparison.unmatched, options, check);
      line(check.guidance.expectedResolution);
      if (later) nextSteps(null, true);
      byId("comparison-status").textContent = "";
      if (options.balanceDate < requestedEnd) {
        const info = document.createElement("small");
        info.textContent = "Later transactions were reviewed through " + requestedEnd + ". Balances after " + options.balanceDate + " remain unverified. Use a later closing balance to verify the full period.";
        panel.append(info);
      }
      loadHistory();
      return;
    }
    if (check.noOpening && !byId("status").dataset.zeroStart) line("No Firefly opening balance entry found. Check the starting balance.");
    loadHistory();
    try {
      const f = renderFindings(byId("findings"),bank,check,options,selection,comparison);
      review.prepare(comparison.unmatched, options, check, f?.extra);
      if (!f) { nextSteps(null, false); return; }
      selection.notify = updateProjection;
      void updateProjection();
      const guidance = check.guidance;
      panel.className = guidance.severity === "error" ? "discrepancy" : "pending";
      if (!discrepancySummary) title.textContent = check.difference != null && units(check.difference) !== 0n
        ? "Firefly III is " + shown(units(check.difference.replace(/^-/, ""))) +
          (check.difference.startsWith("-") ? " above" : " below") + " your bank balance on " + options.balanceDate + "."
        : "Review required";
      nextSteps(guidance, later, options.currency);
      panel.append(details);
    } catch {
      byId("findings").hidden = true;
      byId("export-panel").hidden = true;
      review.prepare(comparison.unmatched, options, check);
      nextSteps(null, false);
      line("Detailed findings unavailable. Review the individual entries below.");
    }
  } catch (error) {
    if (current()) {
      review.prepare(comparison.unmatched, options, {});
      nextSteps(null, false);
      panel.textContent = verificationError(error);
    }
  }
}
