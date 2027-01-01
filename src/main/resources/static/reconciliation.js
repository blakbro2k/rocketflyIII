import { formatAmount, currencyLabel, refreshCurrencies } from "./currency.js";
import {initReview} from "./transaction-review.js";
import {permittedAccounts, directory, groupedReview, mappingProblems} from "./opposing-accounts.js";
import {setupGuide,targetBalance,validCutoff,openingRange} from "./reconciliation-guide.js";
import { bindHelp, checkAccount, loadHistory, invalidateHistory, verify } from "./reconciliation-history.js";
import { recommendDate, closingCandidate, parseCsv, preview, displayMoney, errorExplanations } from "./bank-csv.js";
import { importStage, importFiles, batchScope, resumeBatch, recordDownload } from "./reconciliation-export.js";
import { reconcile } from "./reconcile-ledger.js";
import { api } from "./access-ui.js";
import { monthPicker } from "./settings.js";

const form = document.querySelector("#audit");
const account = document.querySelector("#account");
const shown = (units, code) => code ? code + " " + displayMoney(units) : formatAmount(displayMoney(units), account.selectedOptions[0].dataset.currency);
const start = document.querySelector("#start");
const end = document.querySelector("#end");
const next = document.querySelector("#continue");
const upload = document.querySelector("#upload");
const status = document.querySelector("#status");
const csv = document.querySelector("#csv");
const [year, month] = monthPicker.value.split("-").map(Number);
start.value = monthPicker.value + "-01";
end.value = monthPicker.value + "-" + new Date(year, month, 0).getDate();
end.min = start.value;

const openingCheck = document.getElementById("opening-check");
const openingWarning = document.getElementById("opening-range");
function continueUpload() {
  openingCheck.hidden = true;
  openingWarning.hidden = true;
  upload.hidden = false;
  document.getElementById("upload-heading").focus();
}
document.getElementById("zero-start").onclick = () => {
  status.dataset.zeroStart = "true";
  status.textContent += " · Zero start confirmed for this comparison";
  continueUpload();
};
document.getElementById("existing-start").onclick = () => {
  document.getElementById("opening-help").hidden = false;
};
document.getElementById("retry-opening").onclick = () => form.requestSubmit();

const scopePicker = document.getElementById("scope");
let revision = 0;
form.addEventListener("input", () => {
  revision++;
  start.disabled = scopePicker.value === "all";
  end.min = start.disabled ? "" : start.value;
  openingCheck.hidden = true;
  openingWarning.hidden = true;
  upload.hidden = true;
  resetCsv();
  status.textContent = "";
  next.disabled = !account.options.length;
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  const current = ++revision;
  next.disabled = true;
  openingCheck.hidden = true;
  openingWarning.hidden = true;
  upload.hidden = true;
  resetCsv();
  delete status.dataset.zeroStart;
  status.textContent = "Checking account and dates…";
  try {
    const dates = new URLSearchParams({start: start.disabled ? end.value : start.value, end: end.value});
    const audit = await api("/api/accounts/" + encodeURIComponent(account.value) + "/reconciliation?" + dates);
    if (current !== revision) return;
    if (start.disabled) {
      const first = audit.openingDate?.slice(0,10);
      if (!first || first > end.value) {
        status.textContent = first ? "Choose an end date on or after " + first + "." :
          "No opening date found. Choose a specific date range to continue.";
        next.disabled = false;
        return;
      }
      start.value = first;
    }
    status.textContent = account.selectedOptions[0].text + " · " + start.value + " through " + audit.end;
    if (!audit.openingDate && account.selectedOptions[0].dataset.type === "liability") {
      // Liabilities may have no Firefly opening date. A window comparison can
      // still use the dated ledger balances; don't require a false zero-start claim.
      status.textContent += " · No opening date, verify the signed statement balance";
      continueUpload();
      return;
    }
    if (!audit.openingDate) {
      openingCheck.hidden = false;
      byId("opening-help").hidden = true;
      byId("zero-start").focus();
      return;
    }
    status.textContent += " · Opening balance found " + audit.openingDate.slice(0,10);
    const range = openingRange(start.value, end.value, audit.openingDate);
    if (range) {
      const apply = byId("use-next-day");
      byId("range-note").textContent = "Firefly recorded the opening balance on " + range.opening +
        ". Your opening snapshot precedes that entry. " +
        (range.suggested ? "If that balance represents the end of the day, start the following day." :
          "Your period ends on or before that date. Edit both dates to audit later activity.");
      apply.hidden = !range.suggested;
      if (range.suggested) {
        apply.textContent = "Start on " + range.suggested;
        apply.onclick = () => {
          start.value = range.suggested;
          start.dispatchEvent(new Event("input", {bubbles:true}));
          form.requestSubmit();
        };
      }
      byId("keep-range").onclick = continueUpload;
      openingWarning.hidden = false;
      openingWarning.focus();
      return;
    }
    continueUpload();
  } catch (error) {
    if (current === revision) status.textContent = error.message;
  } finally {
    if (current === revision) next.disabled = false;
  }
});

const byId = id => document.getElementById(id);
const mapping = byId("mapping"), result = byId("preview"), feedback = byId("csv-status");
const mappingError = byId("mapping-error");
let source = "", records = [], report, page = 0, readVersion = 0;
let comparison, comparisonVersion = 0;
let auditTag = "", auditStamp = "", tagLocked = false;
let tagRequest = 0, tagTimer;
function suggestedAuditName() {
  const label = account.selectedOptions[0]?.text || "Account";
  const suffix = label.match(/\((\d+)\)\s*$/)?.[1]?.slice(-4) || "";
  const base = label.replace(/\(\d+\)\s*$/, "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "Account";
  return base.slice(0, suffix ? 19-suffix.length : 20).replace(/-+$/, "") + (suffix ? "-"+suffix : "");
}
function queueTagPreview() {
  clearTimeout(tagTimer);
  const request = ++tagRequest;
  const version = comparisonVersion;
  byId("audit-tag-status").textContent = "Checking audit tag…";
  tagTimer = setTimeout(async () => {
    if (request !== tagRequest || version !== comparisonVersion) return;
    try { await resolveTag(); } catch(e) {
      if ((request === tagRequest || request + 1 === tagRequest) && version === comparisonVersion && !tagLocked) byId("audit-tag-status").textContent = e.message;
    }
  }, 300);
}
const pad = n => String(n).padStart(2,"0");
function localStamp() {
  const d = new Date();
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+" @ "+pad(d.getHours())+"-"+pad(d.getMinutes());
}
async function resolveTag() {
  const name = byId("audit-name").value.trim();
  if (!/^[A-Za-z0-9-]{1,20}$/.test(name)) throw Error("Enter a short name of 1–20 letters, digits or hyphens.");
  if (!auditStamp) auditStamp = localStamp();
  const version = comparisonVersion, request = ++tagRequest;
  clearTimeout(tagTimer);
  const params = new URLSearchParams({name,stamp:auditStamp,retained:tagLocked ? auditTag : ""});
  const result = await api("/api/accounts/"+encodeURIComponent(account.value)+"/reconciliation/audit-tag?"+params);
  if (request !== tagRequest || version !== comparisonVersion || name !== byId("audit-name").value.trim()) throw Error("Audit changed; preview again.");
  const changed = auditTag && auditTag !== result.tag;
  auditTag = result.tag;
  byId("audit-tag-status").textContent = (changed ? "Tag changed: " : "Audit tag: ") + auditTag;
  return changed;
}
byId("audit-name").oninput = () => { if (!tagLocked) { auditTag = ""; queueTagPreview(); } };
const review = initReview();
function clearComparison() {
  comparisonVersion++;
  tagRequest++; clearTimeout(tagTimer);
  comparison = null;
  byId("account-warning").hidden = true;
  byId("verification").hidden = true;
  byId("findings").hidden = true;
  byId("findings").replaceChildren();
  byId("export-panel").hidden = true;
  byId("comparison-status").hidden = false;
  byId("verified-rows").replaceChildren();
  byId("export-rows").replaceChildren();
  byId("mapping-review").replaceChildren();
  byId("export-status").textContent = "";
  byId("comparison-status").textContent = "";
  byId("possible-matches").hidden = true;
  byId("possible-matches").querySelector("ul").replaceChildren();
  review.clear();
  byId("review-steps").hidden = true;
  for (const id of ["review-evidence","review-actions","review-resolution"]) byId(id).replaceChildren();
}
const labels = {
  date:"Reconciliation date", posted:"Posting date (overrides reconciliation date when present)", description:"Description",
  amount:"Amount", debit:"Debit / money out", credit:"Credit / money in",
  balance:"Running balance (optional)", currency:"Posted currency (optional)", account:"Statement account number (optional)"
};
const roleGroups = [
  ["Required", ["date", "description"]],
  ["Required amount — signed or debit and credit", ["amount", "debit", "credit"]],
  ["Optional", ["posted", "currency", "account", "balance"]]
];
const aliases = {
  date:["date","transaction date","effective date"], posted:["posting date","post date","posted date"], description:["description","memo"],
  amount:["amount","signed amount"], debit:["debit","withdrawal"], credit:["credit","deposit"],
  balance:["balance","running balance"], currency:["currency","currency code"], account:["account number","statement account number"]
};
function resetAuditTag() {
  auditTag = auditStamp = ""; tagLocked = false;
  byId("audit-name").disabled = false; byId("audit-name").value = ""; byId("audit-tag-status").textContent = "";
}
function resetCsv() {
  resetAuditTag();
  clearComparison();
  readVersion++;
  csv.value = "";
  source = "";
  records = [];
  report = null;
  result.hidden = mapping.hidden = true;
  feedback.textContent = "";
  mappingError.textContent = "";
  mapping.reset();
  syncDateFormat();
}
// A denied recheck invalidates the active preview and every download receipt.
// Restored grants require a reload and a new comparison.
document.addEventListener("rocketfly:access-denied", () => {
  revision++;
  invalidateHistory();
  resetCsv();
  account.replaceChildren();
  next.disabled = true;
  upload.hidden = true;
  openingCheck.hidden = openingWarning.hidden = true;
  for (const id of ["rows", "history-list", "last-check", "audit-context", "totals", "target-summary", "balance-reason", "effective-audit-scope"])
    byId(id).replaceChildren();
  byId("history").hidden = true;
  byId("closing").value = "";
  status.textContent = "Access changed. Reload the page to check your permissions and start a fresh comparison.";
});

function syncDateFormat() {
  const custom = byId("format").value === "custom";
  byId("custom-format-row").hidden = !custom;
  byId("custom-format").required = custom;
}
byId("format").addEventListener("change", syncDateFormat);
function auditOptions() {
  const choice = account.selectedOptions[0];
  return {start:start.value,end:end.value,number:choice.dataset.number,currency:choice.dataset.currency,
    reverse:byId("reverse").checked,format:byId("format").value === "custom" ? byId("custom-format").value : byId("format").value};
}

function dateAdvice() {
  const advice = byId("date-advice");
  byId("columns").before(advice);
  advice.hidden = true;
  if (!records.length) return;
  const controls = [...byId("columns").querySelectorAll("select")];
  const map = {};
  for (const [i,control] of controls.entries()) {
    if (!control.value) continue;
    if (control.value in map) return;
    map[control.value] = i;
  }
  const best = recommendDate(records,map,auditOptions());
  if (!best) return;
  const selected = best.index === (map.posted ?? map.date);
  const name = best.header || "Column " + (best.index+1);
  const message = best.verified
    ? (selected ? name + " agrees with your running balances." :
      "Use " + name + " for reconciliation. Its dates agree with your running balances.")
    : "Based on the column names, try " + name + " for reconciliation. Running balances haven’t been verified.";
  advice.querySelector("span").textContent = message;
  const apply = byId("apply-date");
  apply.hidden = selected;
  apply.textContent = "Use " + name;
  apply.onclick = () => {
    const refresh = !result.hidden;
    if (map.date != null) controls[map.date].value = "";
    if (map.posted != null) controls[map.posted].value = "";
    controls[best.index].value = "date";
    controls[best.index].dispatchEvent(new Event("input",{bubbles:true}));
    updateRequirements();
    dateAdvice();
    if (refresh) updatePreview();
  };
  advice.hidden = false;
}
mapping.addEventListener("change",dateAdvice);

function updateRequirements() {
  const assigned = new Map();
  byId("columns").querySelectorAll("select").forEach((select, index) => {
    if (!select.value) return;
    const header = records[0].fields[index].trim() || "Unnamed column";
    if (!assigned.has(select.value)) assigned.set(select.value, []);
    assigned.get(select.value).push((index + 1) + ". " + header);
  });

  function show(role, hint, columns = []) {
    const item = byId("required-" + role);
    item.classList.toggle("mapped", columns.length > 0);
    item.querySelector("span").textContent = columns.length ? "✓ " + columns.join(" + ") : hint;
  }
  for (const role of ["date", "description"]) {
    const columns = assigned.get(role) || [];
    if (columns.length === 1) show(role, "", columns);
    else show(role, columns.length ? "Choose only one column" : "Choose a column");
  }

  const amount = assigned.get("amount") || [];
  const debit = assigned.get("debit") || [];
  const credit = assigned.get("credit") || [];
  if (amount.length && (debit.length || credit.length)) {
    show("amount", "Choose one amount format");
  } else if (amount.length > 1 || debit.length > 1 || credit.length > 1) {
    show("amount", "Use each role only once");
  } else if (amount.length || (debit.length && credit.length)) {
    show("amount", "", [...amount, ...debit, ...credit]);
  } else {
    show("amount", debit.length ? "Choose Credit" : credit.length ? "Choose Debit" : "Choose an amount format");
  }
}
byId("columns").addEventListener("change", updateRequirements);

function readColumns() {
  clearComparison();
  mappingError.textContent = "";
  records = [];
  byId("date-advice").hidden = true;
  byId("requirements").hidden = true;
  byId("columns").replaceChildren();
  result.hidden = true;
  try {
    const delimiter = byId("delimiter").value;
    records = parseCsv(source, delimiter === "tab" ? "\t" : delimiter);
    const headers = records[0].fields;
    const assigned = new Set();
    headers.forEach((header, index) => {
      const label = document.createElement("label"), select = document.createElement("select");
      const column = document.createElement("span"), example = document.createElement("small");
      column.textContent = (index + 1) + ". " + (header.trim() || "Unnamed column");
      const sample = records.find((record, i) => i > 0 && record.fields[index]?.trim());
      if (sample) {
        example.textContent = "Example: " + sample.fields[index].slice(0, 100);
        column.append(example);
      }
      for (const [title, roles] of roleGroups) {
        const group = document.createElement("optgroup");
        group.label = title;
        for (const role of roles) group.append(new Option(labels[role], role));
        select.append(group);
      }
      select.add(new Option("Ignore this column", "", true, true));
      const guess = Object.keys(aliases).find(key => aliases[key].includes(header.trim().toLowerCase()));
      if (guess && !assigned.has(guess)) {
        select.value = guess;
        assigned.add(guess);
      }
      label.append(column, select);
      byId("columns").append(label);
    });
    updateRequirements();
    dateAdvice();
    byId("requirements").hidden = false;
    feedback.textContent = "";
  } catch (error) { feedback.textContent = error.message; }
}
csv.addEventListener("change", async () => {
  resetAuditTag();
  clearComparison();
  const version = ++readVersion, file = csv.files[0];
  report = null; source = ""; records = [];
  mappingError.textContent = "";
  mapping.reset();
  syncDateFormat();
  result.hidden = mapping.hidden = true;
  feedback.textContent = "";
  if (!file) return;
  try {
    if (file.size > 10 * 1024 * 1024) throw Error("Choose a CSV smaller than 10 MiB.");
    const content = await file.text();
    if (version !== readVersion) return;
    source = content;
    mapping.hidden = false;
    readColumns();
  } catch (error) { if (version === readVersion) feedback.textContent = error.message; }
});
byId("delimiter").addEventListener("change",readColumns);
mapping.addEventListener("input", event => {
  clearComparison();
  mappingError.textContent = "";
  if (event.target === byId("reverse")) {
    if (report) updatePreview();
    return;
  }
  result.hidden = true;
  report = null;
});
const reviewExplanations = {
  ...errorExplanations,
  "Outside audit period": "The transaction date falls outside the selected range. This row is excluded from the totals.",
  "Repeated occurrence": "Multiple rows share the same transaction details. Each occurrence is included in the totals."
};
function reviewLabels(row) {
  const labels = [...row.problems];
  if (row.outside) labels.push("Outside audit period");
  if (row.repeat) labels.push("Repeated occurrence");
  return labels;
}
function rowLink(row, index) {
  const link = document.createElement("a");
  link.href = "#source-" + row.line;
  const targetPage = Math.floor(index / 50);
  link.textContent =  "Line " + row.line + " (pg " + (targetPage + 1) + ")";
  link.onclick = event => {
    event.preventDefault();
    page = targetPage;
    renderPage();
    byId("source-" + row.line).focus();
  };
  return link;
}
function renderPage() {
  const body = byId("rows");
  const headings = body.closest("table").tHead.rows[0].cells;
  body.replaceChildren();
  for (const row of report.rows.slice(page*50,(page+1)*50)) {
    const tr = body.insertRow(), notes = reviewLabels(row);
    tr.id = "source-" + row.line;
    tr.tabIndex = -1;
    for (const value of [row.line,row.date,row.transactionDate,row.description,row.amount == null ? "" :
      shown(row.amount)])
      tr.insertCell().textContent = value ?? "";
    const cell = tr.insertCell();
    if (notes.length) {
      const list = document.createElement("div");
      list.className = "review-labels";
      for (const note of notes) {
        const mark = document.createElement("mark");
        mark.textContent = note;
        list.append(mark);
      }
      cell.append(list);
    } else {
      const ready = document.createElement("strong");
      ready.className = "review-ready";
      ready.textContent = "Ready";
      cell.append(ready);
    }
    if (comparison?.results.has(row.line)) {
      if (!notes.length) cell.replaceChildren();
      const outcome = document.createElement("div");
      outcome.textContent = comparison.results.get(row.line);
      cell.append(outcome);
      const balance = comparison.running?.get(row.line);
      if (balance != null) {
        const running = document.createElement("small");
        running.textContent = "Calculated balance · " + formatAmount(balance,account.selectedOptions[0].dataset.currency);
        cell.append(running);
      }
    }
    Array.from(tr.cells).forEach((field, index) => {
      field.dataset.label = headings[index].textContent;
    });
  }
  const pages = Math.max(1,Math.ceil(report.rows.length/50));
  pageInput.max = String(pages);
  pageInput.value = String(page + 1);
  pageInput.disabled = pages === 1;
  byId("page-total").textContent = "of " + pages;
  byId("previous").disabled = page === 0;
  byId("following").disabled = page+1 >= pages;
}
const pageInput = byId("page");
pageInput.onfocus = () => pageInput.select();
pageInput.onblur = () => { pageInput.value = String(page + 1); };
byId("page-jump").onsubmit = event => {
  event.preventDefault();
  if (!pageInput.reportValidity() || pageInput.disabled) return;
  page = pageInput.valueAsNumber - 1;
  renderPage();
  byId("rows").rows[0]?.focus({preventScroll:true});
  byId("rows").closest("table").scrollIntoView({block:"start"});
};
byId("previous").onclick = () => { page--; renderPage(); };
byId("following").onclick = () => { page++; renderPage(); };
mapping.addEventListener("submit", event => {
  event.preventDefault();
  page = 0;
  updatePreview();
  const target = result.hidden ? (mappingError.textContent ? mappingError : feedback) : byId("preview-heading");
  target.focus();
});

function updatePreview() {
  clearComparison();
  mappingError.textContent = "";
  if (!records.length) return;
  const map = {};
  const choice = account.selectedOptions[0], currency = choice.dataset.currency;
  try {
    byId("columns").querySelectorAll("select").forEach((select, index) => {
      const role = select.value;
      if (!role) return;
      if (role in map) throw Error("Choose only one column for " + labels[role] + ".");
      map[role] = index;
    });
    report = preview(records,map,auditOptions());
    dateAdvice();
    const candidate = closingCandidate(records, report.rows, map.balance);
    report.candidate = candidate;
    const missing = map.balance == null || report.rows.some((row,i) =>
      !row.outside && !records[i+1].fields[map.balance]?.trim());
    const reason = byId("balance-reason");
    reason.hidden = !!candidate;
    reason.textContent = candidate ? "" :
      (!report.inRange ? "There are no bank transactions in this period. Check your CSV and dates." :
        missing ? "Your CSV is missing running balances." :
        report.eligible < 2 ? "One transaction isn’t enough to verify a running balance." :
        "The running balances are inconsistent with the amounts or date order.") +
      " Enter the closing balance from your bank.";
    const hint = byId("date-advice");
    if (!candidate && map.balance != null && !hint.hidden && !byId("apply-date").hidden) {
      byId("preview-heading").after(hint);
    } else {
      byId("columns").before(hint);
    }
    const dates = report.rows.filter(row => !row.outside && !row.problems.length).map(row => row.date).sort();
    report.evidenceEnd = dates.at(-1);
    const targetDate = byId("balance-date");
    targetDate.min = report.evidenceEnd || start.value;
    targetDate.max = end.value;
    byId("closing-label").textContent = "Closing bank balance (" + currencyLabel(currency) + ")";
    byId("reset-target").hidden = !candidate;
    byId("target-edit").querySelector("summary").textContent = candidate ? "Change closing balance" : "Balance details";
    byId("target-edit").open = !candidate;
    byId("closing").value = "";
    targetDate.value = candidate?.date || end.value;
    describeTarget();
    const errors = report.rows.filter(row => row.problems.length).length;
    const outside = report.rows.filter(r => r.outside).length;
    feedback.textContent = errors + " rows with errors · " + outside + " outside the audit period";
    const legend = byId("error-key");
    legend.replaceChildren();
    const locations = byId("repeat-lines");
    const list = locations.querySelector("ul");
    list.replaceChildren();
    locations.open = false;
    const groups = new Map();
    let repeats = 0;
    report.rows.forEach((row, index) => {
      if (!row.repeat) return;
      repeats++;
      if (!groups.has(row.repeatGroup)) {
        const item = document.createElement("li");
        item.textContent = [row.date, shown(row.amount), row.description].join(" · ");
        const links = document.createElement("div");
        item.append(links);
        list.append(item);
        groups.set(row.repeatGroup, links);
      }
      const links = groups.get(row.repeatGroup);
      if (links.childElementCount) links.append(" · ");
      links.append(rowLink(row, index));
    });
    locations.hidden = repeats === 0;
    const tags = new Set(report.rows.flatMap(reviewLabels));
    if (tags.delete("Repeated occurrence")) tags.add("Repeated occurrence");
    for (const label of tags) {
      const term = document.createElement("dt"), detail = document.createElement("dd");
      const entry = document.createElement("div");
      term.textContent = label;
      detail.textContent = " – " + reviewExplanations[label];
      if (label === "Repeated occurrence" || label === "Outside audit period") entry.className = "warning";
      if (label === "Repeated occurrence") detail.textContent = " – " + repeats + " rows share transaction details. Included in preview totals. The standard export skips these rows. Complete any standard import first, then compare again to verify repeats.";
      entry.append(term, detail);
      legend.append(entry);
    }
    byId("totals").hidden = report.rows.length > 0 && report.rows.every(row => !row.date);
    byId("audit-context").textContent = choice.text + " · " + start.value + " through " + end.value + " · " + csv.files[0].name;
    byId("totals").textContent = [report.inRange + " rows in range",
      report.eligible + " rows included in totals","Money in " + shown(report.incoming),
      "Money out " + shown(report.outgoing)].join(" · ");
    renderPage(); result.hidden = false;
  } catch (error) { report = null; result.hidden = true; feedback.textContent = ""; mappingError.textContent = error.message; }
}

function target() {
  return targetBalance(report.candidate,byId("closing").value,byId("balance-date").value);
}
bindHelp(byId("balance-help"), byId("balance-info"));
const displayDate = new Intl.DateTimeFormat("en-US", {dateStyle:"long", timeZone:"UTC"});
function formatDate(value) {
  return displayDate.format(new Date(value + "T00:00:00Z"));
}
function describeTarget() {
  const {closing,balanceDate} = target();
  const manual = !!byId("closing").value.trim();
  const input = byId("closing");
  input.required = !report.candidate || balanceDate !== report.candidate.date;
  input.setCustomValidity(closing != null ? "" : manual
    ? "Check the amount. Select the question mark for examples."
    : "Enter your closing bank balance, including zero if applicable.");
  byId("effective-audit-scope").textContent =
    "Transaction period: " + formatDate(start.value) + " – " + formatDate(end.value) +
    (report.rows.some(row => row.problems.length) ? ". Correct CSV errors before comparing." : "");
  const summary = byId("target-summary");
  summary.textContent = closing == null
    ? manual ? "Check the amount. Select the question mark for examples." : ""
    : !balanceDate ? "Choose a balance date."
    : formatAmount(closing, account.selectedOptions[0].dataset.currency) + " on " + formatDate(balanceDate) +
      (manual ? " · Entered manually." : " · From your bank CSV.") +
      (balanceDate < end.value ? " Later transactions are reviewed but balances after this date remain unverified." : "");
  summary.hidden = !summary.textContent;
}
byId("reset-target").onclick = () => {
  byId("closing").value = "";
  byId("balance-date").value = report.candidate.date;
  byId("closing").dispatchEvent(new Event("input",{bubbles:true}));
  byId("target-edit").open = false;
};
byId("compare").addEventListener("invalid",event => {
  if (event.target.closest("#target-edit")) byId("target-edit").open=true;
},true);
account.addEventListener("change", loadHistory);
byId("compare").addEventListener("input", () => {
  clearComparison();
  if (report) { report.standardLines = null; report.receipt = null; describeTarget(); renderPage(); }
});
byId("compare").addEventListener("submit", async event => {
  event.preventDefault();
  clearComparison();
  renderPage();
  const version = comparisonVersion, message = byId("comparison-status");
  const currency = account.selectedOptions[0].dataset.currency;
  if (!currency || report.rows.some(row => row.problems.length)) {
    message.textContent = "Resolve CSV errors and verify the account currency before comparing.";
    return;
  }
  const tolerance = Number(byId("tolerance").value);
  const checkpoint = target();
  const effectiveEnd = checkpoint.balanceDate;
  if (checkpoint.closing == null || !validCutoff(effectiveEnd, report.evidenceEnd, end.value, start.value)) {
    message.textContent = "Enter a closing bank balance within the selected period, dated on or after any included transactions.";
    return;
  }
  // Review the full statement period, even when the last posted balance is earlier.
  const params = new URLSearchParams({start:start.value, end:end.value, tolerance});
  message.textContent = "Reading Firefly account history…";
  try {
    await refreshCurrencies();
    if (version !== comparisonVersion) return;
    const entries = await api("/api/accounts/" + encodeURIComponent(account.value) + "/reconciliation/ledger?" + params);
    if (version !== comparisonVersion) return;
    const bank = report.rows.filter(row => !row.outside).map(row => ({
      line:row.line, date:row.date, description:row.description, amount:displayMoney(row.amount), currency, repeat:!!row.repeat
    }));
    comparison = reconcile(bank,entries,start.value,end.value,tolerance);
    const outcomes = [...comparison.results.values()];
    const matched = outcomes.filter(text=>text.startsWith("Matched")).length;
    const missing = outcomes.filter(text=>text.startsWith("No Firefly match")).length;
    const possibleCount = outcomes.length - matched - missing;
    message.textContent = matched + " of " + outcomes.length + " bank rows matched. " +
      "No Firefly match found for " + missing + ". Possible matches to review: " + possibleCount +
      ". In Firefly only: " + comparison.unmatched.length + ".";
    if (checkAccount(outcomes.length, matched, comparison.unmatched.length)) {
      byId("account-warning").hidden = false;
      byId("account-reason").textContent = "Only " + matched + " of " + outcomes.length +
        " rows matched " + account.selectedOptions[0].text + ". Confirm that " + csv.files[0].name +
        " belongs to this account. Check the date range and amount signs before exporting.";
    }
    const possible = byId("possible-matches"), possibleList = possible.querySelector("ul");
    report.rows.forEach((row,index) => {
      const outcome = comparison.results.get(row.line);
      if (!outcome?.startsWith("Possible match")) return;
      const li = document.createElement("li");
      li.append(rowLink(row,index), " · " + row.date + " · " + row.description + " · " + outcome);
      possibleList.append(li);
    });
    possible.hidden = !possibleList.childElementCount;
    possible.open = possibleList.childElementCount <= 10;
    possible.querySelector("summary").textContent = "Possible matches to review (" + possibleList.childElementCount + ")";
    async function loadAccounts() {
      const root = "/api/accounts/" + encodeURIComponent(account.value) + "/reconciliation/";
      const before = new Date(start.value + "T00:00:00Z");
      before.setUTCDate(before.getUTCDate() - tolerance - 1);
      const last = before.toISOString().slice(0,10);
      before.setUTCDate(before.getUTCDate() - 89);
      const prior = new URLSearchParams({start:before.toISOString().slice(0,10),end:last,tolerance:0});
      const earlier = await api(root + "ledger?" + prior).catch(() => null);
      if (version !== comparisonVersion) return;
      const rows = bank.filter(r=>comparison.results.get(r.line)==="No Firefly match found")
        .map(r=>({line:r.line,description:r.description,outgoing:r.amount.startsWith("-")}));
      const history = entries.concat(earlier || []).filter(e=>e.counterpartyId).slice(0,20000)
        .map(e=>({description:e.description,id:e.counterpartyId}));
      const result = await api(root + "counterparties","POST",{rows,history});
      if (version !== comparisonVersion) return;
      byId("mapping-history").textContent = earlier ? "" : "Earlier history unavailable. Check the suggested names.";
      return {accounts:permittedAccounts(result.accounts,account.value),suggestions:result.suggestions};
    }
    const existing = missing ? await loadAccounts().catch(()=>null) : null;
    if (version !== comparisonVersion) return;
    const selection = prepareExport(bank, params, tolerance, existing);
    // Only the period backed by a posted balance may enter history and account badges.
    void verify(bank, comparison, {start:start.value, end:effectiveEnd, tolerance, currency,
      ...checkpoint, requestedEnd:end.value}, () => version === comparisonVersion, selection, review);
    renderPage();
  } catch (error) {
    if (version === comparisonVersion) message.textContent = "Comparison unavailable. " + error.message;
  }
});

function showCurrencyNotice(chosen, currency) {
    const notice = byId("currency-notice");
    notice.replaceChildren();
    const selected = new Set(chosen);
    const mixed = report.rows.flatMap((row,index) => row.foreignCurrency && selected.has(row) ? [index] : []);
    if (mixed.length) {
      const warning = document.createElement("div");
      warning.className = "warning";
      const title = document.createElement("strong");
      title.textContent = "Mixed currencies detected";
      const codes = [...new Set([currency,...mixed.map(i=>report.rows[i].foreignCurrency)])];
      warning.append(title, " – " + codes.join(", ") + ". Confirm that the mapped amounts are already in " +
        currency + " and any exchange conversions are correct. Rocketfly exports these amounts without converting them.",document.createElement("br"));
      const link = document.createElement("a");
      link.href = "#currency-review";
      link.textContent = "Review mixed-currency transactions (" + mixed.length + ")";
      link.onclick = event => {
        event.preventDefault();
        const dialog = document.createElement("dialog");
        dialog.id = "currency-review";
        dialog.setAttribute("aria-label","Review mixed-currency transactions");
        dialog.style.maxWidth = "min(90vw, 44rem)";
        const back = document.createElement("button");
        back.type = "button";
        back.textContent = "← Back to reconciliation";
        back.onclick = () => dialog.close();
        dialog.onclose = () => dialog.remove();
        dialog.append(back);
        let offset = 0;
        const more = document.createElement("button");
        more.type = "button";
        more.textContent = "Show more";
        function showRows() {
          for (const i of mixed.slice(offset,offset+25)) {
            const heading = document.createElement("h3");
            heading.textContent = "Line " + report.rows[i].line;
            dialog.append(heading);
            records[i+1].fields.forEach((value,j) => {
              const field = document.createElement("div");
              field.style.whiteSpace = "pre-wrap";
              field.style.overflowWrap = "anywhere";
              field.textContent = records[0].fields[j] + ": " + value;
              dialog.append(field);
            });
          }
          offset += 25;
          if (offset < mixed.length) dialog.append(more);
          else more.remove();
        }
        more.onclick = showRows;
        showRows();
        document.body.append(dialog);
        dialog.showModal();
      };
      warning.append(link);
      notice.append(warning);
    }
}

function prepareExport(bank, params, tolerance, existing) {

  const stage = importStage(report.rows, comparison.results);
  const {eligible,held,groups} = stage;
  const choice = account.selectedOptions[0];
  const owner = {id:choice.value, name:choice.text, currency:choice.dataset.currency, type:choice.dataset.type};
  const scope = results => batchScope(results === comparison.results ? stage : importStage(report.rows, results),
    results, owner, params, auditTag);
  const standard = eligible.length > 0;
  if (standard) report.standardLines = [...new Set([...(report.standardLines || []), ...eligible.map(row => row.line)])];
  const completed = !standard && !!report.standardLines?.every(line => comparison.journals.has(line));
  const candidates = standard ? eligible : groups.flatMap(group => group.missing);
  const mappingToggle = byId("map-accounts");
  mappingToggle.checked = !!report.custom;
  mappingToggle.onchange = () => { report.custom = mappingToggle.checked; update(); };
  const review = existing && groupedReview(byId("mapping-review"), candidates, existing, update, shown);
  if (!review) {
    byId("mapping-review").replaceChildren();
    byId("mapping-history").textContent = "Account lookup unavailable. Compare again before exporting.";
  }
  const previous = report.receipt;
  const restored = resumeBatch(previous, scope(comparison.results),
    report.rows, owner, !standard, auditTag, true);
  report.receipt = restored;
  let guide;
  byId("export-again").onclick = () => {
    byId("compare").requestSubmit();
    byId("compare").scrollIntoView();
  };
  const approved = new Set();
  const repeatButtons = [byId("verified-csv"), byId("verified-json")];
  const verifiedList = byId("verified-rows");
  byId("verified-panel").hidden = !groups.length;
  for (const group of groups) {
    const first = group.rows[0];
    const item = document.createElement("div");
    const heading = document.createElement("strong");
    heading.textContent = [first.date, first.description, shown(first.amount) + " each"].join(" · ");
    item.append(heading);
    for (const row of group.rows) {
      const detail = document.createElement("div");
      detail.textContent = "Line " + row.line + " · " + (group.missing.includes(row)
        ? "Missing — include if verified" : comparison.results.get(row.line) + " — skip");
      item.append(detail);
    }
    const label = document.createElement("label");
    label.className = "check-row";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = !!restored && group.missing.every(row => restored.lines.has(row.line));
    if (box.checked) group.missing.forEach(row => approved.add(row));
    box.onchange = () => {
      for (const row of group.missing) {
        if (box.checked) approved.add(row);
        else approved.delete(row);
      }
      update();
    };
    label.append(box, " I verified all " + group.rows.length + " separate transactions on my bank statement.");
    item.append(label);
    verifiedList.append(item);
  }

  const selected = new Set(eligible.filter(row => !restored || restored.lines.has(row.line)));
  const panel = byId("export-panel");
  const list = byId("export-rows");
  const buttons = [byId("export-csv"), byId("export-json")];
  const selection = {notify:null};
  selection.running = values => {
    comparison.running = new Map(bank.map((row,i)=>[row.line,values[i]]));
    renderPage();
  };
  let selectionVersion = 0;

  function update(keepFocus=false) {
    selectionVersion++;
    byId("export-status").textContent = "";
    byId("verified-count").textContent = approved.size + " of " + held + " missing repeats selected";
    const chosen = [...selected,...approved];
    selection.count = chosen.length;
    showCurrencyNotice(chosen, owner.currency);
    selection.unresolved = review?.(chosen, keepFocus, mappingToggle.checked) ?? 1;
    selection.newAccounts = new Set(chosen.filter(r=>r.opposing && !r.opposing.id).map(r=>r.opposing.name)).size;
    byId("account-options").hidden = !mappingToggle.checked && !selection.unresolved && !selection.newAccounts;
    byId("default-opposing").textContent = selection.unresolved ? "Choose an account for each unresolved merchant." :
      selection.newAccounts ? "Confirm new accounts. Firefly will create them when you import." :
      "All selected transactions have existing accounts.";
    if (!keepFocus) selection.movements = chosen.map(row=>({date:row.date,amount:displayMoney(row.amount)}));
    selection.approved = approved.size;
    if (!keepFocus) selection.notify?.();
    if (guide) {
      report.receipt = null;
      byId("batch-status").textContent = "";
      guide.reset();
    }
    repeatButtons.forEach(button => { button.hidden = !approved.size; });
    byId("repeat-caution").hidden = !approved.size;
    byId("export-count").hidden = !standard;
    byId("export-count").textContent = selected.size + " of " + eligible.length +
      " standard transactions selected. Check the list before downloading.";
    buttons.forEach(button => { button.hidden = !selected.size; });
  }
  const fragment = document.createDocumentFragment();
  for (const row of eligible) {
    const label = document.createElement("label");
    label.className = "check-row";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = selected.has(row);
    box.onchange = () => {
      if (box.checked) selected.add(row);
      else selected.delete(row);
      update();
    };
    label.append(box, " Line " + row.line + " · " + row.date + " · " + shown(row.amount) + " · " + row.description);
    fragment.append(label);
  }
  list.replaceChildren(fragment);
  byId("export-review").open = false;
  byId("export-review").hidden = !eligible.length;
  byId("export-help").hidden = !eligible.length;
  selection.showGuide = () => {
    if (!standard && !held) return;
    guide = setupGuide({standard,held,completed,selection,downloaded:restored?.downloaded});
    byId("batch-status").textContent = restored
      ? "Unchanged batch. Previous download requests retained. Firefly still has missing transactions."
      : previous && previous.verified !== standard
        ? "Outstanding transactions changed. Discard the old files and review this batch." : "";
    panel.hidden = false;
    if (!tagLocked) {
      if (!byId("audit-name").value) byId("audit-name").value = suggestedAuditName();
      queueTagPreview();
    }
  };
  update();
  for (const [index, ext] of ["csv","json"].entries()) {
    buttons[index].onclick = () => download(ext, false);
    repeatButtons[index].onclick = () => download(ext, true);
  }
  return selection;

  async function download(ext, verified) {
    const version = comparisonVersion, revision = selectionVersion;
    if (verified === standard) return;
    const rows = report.rows.filter(row => (verified ? approved : selected).has(row));
    if (!rows.length || selection.unresolved || (verified && !groups.length)) return;
    try {
      const endpoint = "/api/accounts/" + encodeURIComponent(account.value) + "/reconciliation/ledger?";
      const [ledger, permitted] = await Promise.all([
        api(endpoint + params),
        api("/api/accounts/" + encodeURIComponent(account.value) + "/reconciliation/counterparties")
      ]);
      if (version !== comparisonVersion || revision !== selectionVersion) return;
      if (mappingProblems(rows,directory(permittedAccounts(permitted,owner.id))).size) {
        report.receipt = null;
        clearComparison();
        renderPage();
        byId("comparison-status").textContent = "Opposing accounts changed. Discard earlier files and compare again.";
        byId("comparison-status").scrollIntoView();
        return;
      }
      const fresh = reconcile(bank, ledger, params.get("start"), params.get("end"), tolerance);
      if (scope(fresh.results) !== scope(comparison.results) ||
          rows.some(row => fresh.results.get(row.line) !== "No Firefly match found")) {
        report.receipt = null;
        clearComparison();
        renderPage();
        const message = byId("comparison-status");
        message.textContent = "Firefly matches changed. Discard earlier files, compare again and review your selections.";
        message.scrollIntoView();
        return;
      }
      if (!auditTag) { await resolveTag(); byId("export-status").textContent = "Review the audit tag, then download again."; return; }
      if (await resolveTag()) { byId("export-status").textContent = "Audit tag changed. Review it and download again."; return; }
      if (version !== comparisonVersion || revision !== selectionVersion) return;
      const files = importFiles(rows, owner, verified, auditTag, true);
      tagLocked = true; byId("audit-name").disabled = true;
      const url = URL.createObjectURL(new Blob([files[ext]], {
        type:ext === "csv" ? "text/csv;charset=utf-8" : "application/json"
      }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "audit-" + choice.value + "-" + params.get("start") + "_to_" + params.get("end") + (verified ? "-verified-repeats." : "-standard.") + ext;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      report.receipt = recordDownload(report.receipt, scope(comparison.results), rows, files, ext);
      byId("batch-status").textContent = "";
      guide.downloaded(ext);
    } catch (error) {
      if (version === comparisonVersion) byId("export-status").textContent = error.message;
    }
  }
}

try {
  if (!await api("/api/me/reconciliation")) throw new Error("Access denied.");
  const types = ["asset", "liability"];
  const groups = await Promise.all(types.map(type => api("/api/accounts?type=" + type)));
  for (const [index, items] of groups.entries()) {
    if (!items.length) continue;
    const group = document.createElement("optgroup");
    group.label = index === 0 ? "Asset accounts" : "Liability accounts";
    for (const item of items) {
      const option = new Option(item.attributes.name, item.id);
      option.dataset.currency = item.attributes.currency_code || "";
      option.dataset.number = item.attributes.account_number || "";
      option.dataset.type = types[index];
      group.append(option);
    }
    account.append(group);
  }
  next.disabled = !account.options.length;
  loadHistory();
  if (next.disabled) status.textContent = "No accessible asset or liability accounts.";
} catch (error) {
  status.textContent = error.message;
}
