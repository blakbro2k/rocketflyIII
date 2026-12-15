import {renderFindings} from "./reconciliation-findings.js";
import { api } from "./access-ui.js";

const byId = id => document.getElementById(id);
const endpoint = id => "/api/accounts/" + encodeURIComponent(id) + "/reconciliation/history";
const money = value => value == null ? "Unavailable" : String(value).replace(/(\.\d\d.*?)0+$/, "$1");
let request = 0;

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

export async function verify(bank, comparison, options, current, selection) {
  const panel = byId("verification");
  panel.hidden = false;
  panel.className = "pending";
  panel.textContent = "Checking balances and saving this comparison…";
  const rows = bank.map(({line,date,amount,description}) => {
    const journal = comparison.journals.get(line) ?? null;
    return {date, amount, description:journal ? description : "", journal, possible:comparison.possibleLines.has(line)};
  });
  try {
    const check = await api(endpoint(byId("account").value), "POST", {...options,rows});
    if (!current()) return;
    const title = document.createElement("strong");
    const matched = check.outcome === "Reconciled" || check.outcome === "Matched through CSV";
    title.textContent = matched ? "Firefly III balances match your bank records through " + options.balanceDate + "."
      : check.outcome + " · " + options.currency;
    panel.className = matched ? "verified" :
      check.outcome === "Unreconciled" ? "discrepancy" : "pending";
    panel.replaceChildren(title);
    function line(text) {
      const item = document.createElement("div");
      item.textContent = text;
      panel.append(item);
    }
    if (check.difference != null && Number(check.difference) !== 0) {
      title.textContent = "Rocketfly III found a balance mismatch of " + options.currency + " " +
        money(check.difference.replace(/^-/, "")) + " on " + options.balanceDate + ".";
      line("The Firefly account balance is " + (check.difference.startsWith("-") ? "higher" : "lower") +
        " than the bank balance.");
    }
    const balances = document.createElement("div");
    balances.className = "balance-grid";
    for (const text of ["Balance", "Bank balance", "Firefly account balance", "Opening", check.bankOpen == null ? "Unavailable" : money(check.bankOpen) + " (calculated)", money(check.ledgerOpen),
      "Closing " + options.balanceDate, money(check.bankClose), money(check.ledgerClose)]) {
      const cell = document.createElement("span");
      cell.textContent = text;
      balances.append(cell);
    }
    panel.append(balances);
    if (matched) {
      line(bank.length + " bank transactions matched. Nothing to import.");
      byId("comparison-status").textContent = "";
      if (options.balanceDate !== options.end) {
        const info = document.createElement("small");
        info.textContent = "Later dates are unverified. To check through " + options.end +
          ", upload an updated CSV or enter that day’s posted balance above and compare again.";
        panel.append(info);
      }
      loadHistory();
      return;
    }
    if (check.noOpening && !byId("status").dataset.zeroStart) line("No Firefly opening balance entry found. Check the starting balance.");
    if (check.ledgerOpen == null || check.ledgerClose == null) line("Firefly could not provide both dated balances in this currency.");
    loadHistory();
    try {
      renderFindings(byId("findings"),bank,check,options,selection,comparison);
      if (comparison.unmatched.length <= 10) byId("ledger-only").hidden = true;
    } catch {
      byId("findings").hidden = true;
      line("Detailed findings unavailable. Review the individual entries below.");
    }
  } catch (error) {
    if (current()) panel.textContent = verificationError(error);
  }
}
