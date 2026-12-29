import {amount, displayMoney} from "./bank-csv.js";
import {guideStatus} from "./reconciliation-guide.js";
import {renderFindings} from "./reconciliation-findings.js";
import { api } from "./access-ui.js";

const byId = id => document.getElementById(id);
const endpoint = id => "/api/accounts/" + encodeURIComponent(id) + "/reconciliation/history";
const money = value => value == null ? "Unavailable" : String(value).replace(/(\.\d\d.*?)0+$/, "$1");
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
        run.balanceDate + " · " + run.currency + " closing balances · Bank " + money(run.bankClose) + " · Firefly " + money(run.ledgerClose)].join(" · ");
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

export async function verify(bank, comparison, options, current, selection, review) {
  const panel = byId("verification");
  panel.hidden = false;
  panel.className = "pending";
  panel.textContent = "Checking transactions and balances against Firefly III…";
  const rows = bank.map(({line,date,amount,description}) => {
    const journal = comparison.journals.get(line) ?? null;
    return {date, amount, description:journal ? description : "", journal, possible:comparison.possibleLines.has(line)};
  });
  try {
    const {requestedEnd, ...verificationOptions} = options;
    const check = await api(endpoint(byId("account").value), "POST", {...verificationOptions,rows});
    if (!current()) return;
    const title = document.createElement("strong");
    const matched = check.outcome === "Reconciled" || check.outcome === "Matched through CSV";
    title.textContent = matched ? "Transactions and balances verified from " + options.start + " through " + options.balanceDate + "."
      : check.outcome + " · " + options.currency;
    panel.className = matched ? "verified" :
      check.outcome === "Unreconciled" ? "discrepancy" : "pending";
    panel.replaceChildren(title);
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
      "Opening", check.bankOpen == null ? "Unavailable" : money(check.bankOpen) + " (calculated)", money(check.ledgerOpen), "",
      "Closing", money(check.bankClose), money(check.ledgerClose), ""]) {
      const cell = document.createElement("span");
      cell.textContent = text;
      cell.style.overflowWrap = "anywhere";
      balances.append(cell);
    }
    const date = document.createElement("small");
    date.className = "balance-date";
    date.textContent = balanceDates(options.start, options.balanceDate, check.openingDate);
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
    help.removeAttribute("aria-haspopup");
    help.title = "What does this mean?";
    help.setAttribute("aria-label", help.title);
    help.setAttribute("aria-controls", "gap-explanation");
    help.setAttribute("aria-expanded", "false");
    const explanation = document.createElement("p");
    explanation.id = "gap-explanation";
    explanation.hidden = true;
    help.onclick = () => {
      explanation.hidden = !explanation.hidden;
      help.setAttribute("aria-expanded", String(!explanation.hidden));
    };
    discrepancy.row.firstChild.append(help);
    const openingNote = document.createElement("small");
    const units = value => amount(String(value).replace(/(\.\d{8})0+$/, "$1"));
    const unmatchedThroughClose = comparison.unmatched.filter(entry => entry.date <= options.balanceDate);
    const unmatchedNet = unmatchedThroughClose.reduce((total, entry) => total + units(entry.amount), 0n);
    function updateProjection() {
      const open = check.bankOpen == null ? null : units(check.bankOpen);
      const currentOpen = check.ledgerOpen == null ? null : units(check.ledgerOpen);
      const net = selection.netThrough?.(options.balanceDate) ?? 0n;
      const correction = open == null || currentOpen == null ? null : open - currentOpen;
      const close = check.ledgerClose == null ? null : units(check.ledgerClose) + net + (correction ?? 0n);
      const gap = close == null || check.bankClose == null ? null : units(check.bankClose) - close;
      balances.children[7].textContent = open == null ? "Unavailable" : displayMoney(open);
      balances.children[11].textContent = close == null ? "Unavailable" : displayMoney(close);
      adjustment.value.textContent = options.currency + " " + displayMoney(net);
      adjustment.row.title = "Selected transactions through the closing balance date";
      discrepancy.value.textContent = gap == null ? "Unavailable" : options.currency + " " + displayMoney(gap);
      discrepancy.row.className = "balance-metric" + (gap == null ? "" : gap === 0n ? " balance-gap-zero" : " balance-gap-nonzero");
      const explains = gap && unmatchedNet === -gap && unmatchedThroughClose.length === comparison.unmatched.length;
      byId("review-evidence").textContent = explains
        ? (unmatchedThroughClose.length === 1 ? "The unmatched entry accounts" : "The unmatched entries together account") +
          " for the " + options.currency + " " + displayMoney(gap < 0n ? -gap : gap) + " difference. "
        : "";
      const assumption = correction ? "selected imports and the suggested opening balance correction" : "selected imports";
      explanation.textContent = gap == null
        ? "Both closing balances are needed to calculate the difference."
        : gap === 0n
          ? "The projected closing balances match. A zero difference alone doesn’t confirm that all transactions match."
          : "After " + assumption + ", Firefly III would still be " + options.currency + " " +
            displayMoney(gap < 0n ? -gap : gap) + (gap > 0n ? " below" : " above") +
            " your bank balance on " + options.balanceDate + ".";
      openingNote.textContent = correction ? "Projection assumes a manual opening balance correction of " + options.currency + " " + displayMoney(correction) + ". No opening balance change is included in the export." : "";
    }
    updateProjection();
    details.append(balances, date, adjustment.row, discrepancy.row, explanation, openingNote);
    const counts = document.createElement("p");
    counts.textContent = byId("comparison-status").textContent;
    details.append(counts);
    byId("comparison-status").textContent = "";
    panel.append(details);
    if (matched) {
      review.prepare(comparison.unmatched, options, check);
      line(bank.length + " bank transactions matched. Nothing to import.");
      byId("comparison-status").textContent = "";
      if (options.balanceDate < requestedEnd) {
        const info = document.createElement("small");
        info.textContent = "Later transactions were reviewed through " + requestedEnd + ". Balances after " + options.balanceDate + " remain unverified.";
        panel.append(info);
      }
      loadHistory();
      return;
    }
    if (check.noOpening && !byId("status").dataset.zeroStart) line("No Firefly opening balance entry found. Check the starting balance.");
    if (check.ledgerOpen == null || check.ledgerClose == null) line("Firefly could not provide both dated balances in this currency.");
    loadHistory();
    try {
      const f = renderFindings(byId("findings"),bank,check,options,selection,comparison);
      review.prepare(comparison.unmatched, options, check, f?.extra);
      if (!f) return;
      const notify = selection.notify;
      selection.notify = () => { notify?.(); updateProjection(); };
      panel.className = guideStatus(check,f);
      if ((f.opening || f.extra.length || f.residual) && check.difference != null && Number(check.difference) !== 0) {
        title.textContent = "Firefly III is " + options.currency + " " + money(check.difference.replace(/^-/, "")) +
          (check.difference.startsWith("-") ? " above" : " below") + " your bank balance on " + options.balanceDate + ".";
      } else {
        title.textContent = "Review required";
      }
      if (f.missing.length) {
        const missing = "Firefly III is missing " + f.missing.length +
          (f.missing.length === 1 ? " transaction." : " transactions.");
        if (panel.className === "pending" && !f.possible && !f.boundary && !f.opening && !f.extra.length) title.textContent = missing;
        else line(missing);
      }
      if (f.possible) line(f.possible + " possible matches need review.");
      if (f.extra.length) line("Firefly transactions without a CSV match · " + f.extra.length);
      if (check.bankClose == null) line("Transactions only. No bank balance was verified.");
      panel.append(details);
    } catch {
      byId("findings").hidden = true;
      byId("export-panel").hidden = true;
      review.prepare(comparison.unmatched, options, check);
      line("Detailed findings unavailable. Review the individual entries below.");
    }
  } catch (error) {
    if (current()) {
      review.prepare(comparison.unmatched, options, {});
      panel.textContent = verificationError(error);
    }
  }
}
