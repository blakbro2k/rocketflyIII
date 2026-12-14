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
    const period = run => run.start + " through " + run.end + " · " + new Date(run.checkedAt).toLocaleString();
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

export async function verify(bank, comparison, options, current) {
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
    title.textContent = check.outcome + " · " + options.currency;
    panel.className = check.outcome === "Reconciled" ? "verified" :
      check.outcome === "Unreconciled" ? "discrepancy" : "pending";
    panel.replaceChildren(title);
    function line(text) {
      const item = document.createElement("div");
      item.textContent = text;
      panel.append(item);
    }
    line("Closing balance on " + options.balanceDate + " · Bank " + money(check.bankClose) + " · Firefly " + money(check.ledgerClose));
    if (check.difference != null) line("Difference (bank minus Firefly) · " + money(check.difference));
    line("Opening balance · Bank (calculated) " + money(check.bankOpen) + " · Firefly " + money(check.ledgerOpen));
    if (check.noOpening) line("No Firefly opening balance entry found. Check the starting balance.");
    if (options.balanceDate !== options.end) line("The CSV balance is from an earlier date. Enter the posted bank balance for " + options.end + " to verify the full period.");
    if (check.bankClose == null) line("Confirm the bank closing balance and compare again to verify this period.");
    if (check.ledgerOpen == null || check.ledgerClose == null) line("Firefly could not provide both dated balances in this currency.");
    if (check.boundary) line("Some matches fall outside this period. Review the posting dates.");
    if (check.additional) line("Review Firefly entries without a confirmed bank match below.");
    loadHistory();
  } catch {
    if (current()) panel.textContent = "Verification unavailable. Check your connection and compare again before relying on these results.";
  }
}
