import {amount, displayMoney} from "./bank-csv.js";
import {reconcile} from "./reconcile-ledger.js";

const units = value => amount(String(value).replace(/(\.\d{8})0+$/, "$1"));
const sum = rows => rows.reduce((total, row) => total + units(row.amount), 0n);
const day = date => Date.parse(date + "T00:00:00Z") / 86400000;

export function investigate(bank, check, {start,end,balanceDate,tolerance}) {
  const ledger = check.ledger;
  const {journals,possibleLines,unmatched} = reconcile(bank,ledger,start,end,tolerance);
  const missing = bank.filter(row => !journals.has(row.line) && !possibleLines.has(row.line));
  const byId = new Map(ledger.map(entry => [entry.journal,entry]));
  const buckets = new Map();
  const key = (e,d) => [e.currency,units(e.amount),d].join("/");
  let boundary = check.boundary;
  for (const [line,id] of journals) {
    const entry = byId.get(id);
    if (entry.date < start || entry.date > balanceDate) boundary = true;
    const k = key(entry,day(entry.date));
    if (!buckets.has(k)) buckets.set(k,[]);
    buckets.get(k).push({entry,line});
  }
  // Show a bounded sample, preferring the same day even for common amounts.
  const extra = unmatched.map(entry => {
    const related = [];
    for (let i = 0; i <= tolerance && related.length < 3; i++) {
      for (const offset of i ? [-i,i] : [0]) {
        const group = buckets.get(key(entry,day(entry.date) + offset));
        if (group) related.push(...group.slice(0,3-related.length));
      }
    }
    return {entry,related,loan:loanPair(entry,related)};
  });
  const result = {extra,missing,journals,possible:possibleLines.size,boundary};
  if (check.bankOpen == null || check.ledgerOpen == null || check.difference == null) return result;
  const opening = units(check.bankOpen) - units(check.ledgerOpen);
  result.opening = opening;
  if (possibleLines.size || boundary) return result;

  const activity = ledger.filter(e => e.date >= start && e.date <= balanceDate);
  const adjustments = -sum(unmatched.filter(e => e.date <= balanceDate));
  const missingNet = sum(missing);
  const residual = units(check.difference) - opening - missingNet - adjustments;
  Object.assign(result,{adjustments,missingNet,residual});
  if (opening) {
    const date = check.openingDate?.slice(0,10);
    const prior = ledger.filter(e => e.date === date && day(start)-day(date) === 1 &&
      e.type && !/^opening[ _-]?balance$/i.test(e.type));
    if (prior.length && sum(prior) === -opening) result.overlap = prior;
  } else {
    const days = new Map();
    const add = (date,delta) => days.set(date,(days.get(date) || 0n) + delta);
    for (const row of bank) add(row.date,units(row.amount));
    for (const row of activity) add(row.date,-units(row.amount));
    result.first = [...days.keys()].sort().find(date => days.get(date) !== 0n);
  }
  return result;
}

function add(parent,tag,text) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}

export function renderFindings(root,bank,check,options,selection,comparison) {
  root.replaceChildren();
  root.hidden = check.outcome === "Reconciled";
  if (root.hidden) return;
  const f = investigate(bank,check,options);
  const money = n => options.currency + " " + displayMoney(n);
  const note = text => add(root,"p",text);
  const button = (parent,label,action) => {
    const b = add(parent,"button",label);
    b.type = "button";
    b.onclick = action;
  };
  function show(parent,e,label) {
    const row = add(parent,"p",[label,e.date,money(units(e.amount)),e.description,e.type,
      e.counterpartyName,e.counterpartyType].filter(Boolean).join(" · ") + " · ");
    if (check.fireflyUrl && /^\d+$/.test(e.groupId)) {
      const link = add(row,"a","Review in Firefly III");
      link.href = check.fireflyUrl + "/transactions/show/" + e.groupId;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      row.append(" or ");
    }
    row.append("search ");
    add(row,"code","journal_id:" + e.journal);
  }
  if (f.journals.size !== comparison.journals.size ||
      [...f.journals].some(([line,id]) => comparison.journals.get(line) !== id) ||
      f.possible !== comparison.possibleLines.size ||
      f.missing.some(row => comparison.possibleLines.has(row.line))) {
    note("Firefly entries changed. Compare again before preparing files.");
    document.getElementById("export-panel").hidden = true;
    document.getElementById("export-guide").hidden = true;
    button(root,"Compare again",() => document.getElementById("compare").requestSubmit());
    return;
  }

  add(root,"h3","Before you import");
  const preview = note("");
  preview.setAttribute("role","status");
  const after = note("");
  const copy = document.getElementById("selection-preview");
  selection.notify = () => {
    const p = projectImport(check,selection);
    preview.textContent = !f.missing.length
      ? f.possible ? "No confirmed missing rows to import." : "All bank rows matched. Nothing to import."
      : selection.count + " of " + f.missing.length + " missing rows selected · Net change " +
        money(selection.net) + (selection.approved ? " (includes verified repeats)" : "");
    after.textContent = p && f.missing.length ? "Estimated Firefly balance on " + options.balanceDate + " · " + money(p.close) +
      (p.gap === 0n ? ". Balances would match. Verify after any changes." :
        ". Firefly would still be " + money(p.gap < 0n ? -p.gap : p.gap) +
        (p.gap > 0n ? " below" : " above") + " the bank.") : "";
    if (p && f.missing.length && p.gap && selection.count < f.missing.length && f.missingNet != null) {
      after.textContent += " Unselected rows total " + money(f.missingNet - selection.net) + ".";
    }
    copy.textContent = preview.textContent + " " + after.textContent;
  };
  selection.notify();
  if (f.opening) {
    add(root,"h4","Check the starting balance first");
    note("Firefly started " + money(f.opening < 0n ? -f.opening : f.opening) +
      (f.opening < 0n ? " above" : " below") + " the calculated bank balance. Compare the previous statement with Firefly’s earlier history.");
    if (f.overlap) {
      note("Opening-day activity accounts for this amount. Check whether it was already included in the starting balance.");
      for (const e of f.overlap.slice(0,5)) show(root,e,"Opening day");
    }
  }
  if (f.possible) note("Review possible matches below. If the amount and reference agree but the wording differs, check the description in Firefly before comparing again. These rows are excluded.");
  if (f.boundary) note("A match crosses the balance cutoff. Check posting dates before importing.");
  const ordered = [...f.extra].sort((a,b) => b.related.length - a.related.length);
  for (const {entry,related,loan} of ordered.slice(0,10)) {
    const box = add(root,"details","");
    box.open = f.extra.length <= 2;
    const heading = loan ? "Possible duplicate loan payment" :
      related.length ? "Possible duplicate" : "Only in Firefly";
    add(box,"summary",heading + " · " + entry.date + " · " + money(units(entry.amount)));
    if (entry.date > options.balanceDate) add(box,"p","After the balance cutoff. Excluded from this calculation.");
    else if (f.residual === 0n && !f.opening && !f.missing.length && f.extra.length === 1 && f.adjustments) {
      add(box,"p","This extra entry accounts for the entire difference. Check the statement before changing Firefly.");
    }
    if (loan) add(box,"p","One withdrawal points to an expense and the other to a loan. Importing bank rows cannot remove an extra withdrawal.");
    for (const {entry:e,line} of related) show(box,e,"CSV line " + line);
    show(box,entry,"No CSV match");
    if (related.length) {
      const answer = add(box,"p","");
      const single = related.length === 1;
      add(box,"strong",single ? "How many of these transactions appear on your bank statement?" :
        "Check each reference against the bank statement. Up to three similar entries are shown.");
      if (single) {
        const controls = add(box,"div","");
        button(controls,"One transaction",() => {
          answer.textContent = loan
            ? "Check whether the payment reduced the loan. Review #" + loan.debt +
              " against the loan statement and #" + loan.expense +
              " against the expense record. If both record the same payment, keep the entry that correctly updates both accounts and correct the duplicate in Firefly. A CSV match alone cannot decide this."
            : "Compare the references and destination accounts. If both entries record the same transaction, correct the duplicate in Firefly.";
        });
        button(controls,"Two transactions",() => {
          answer.textContent = "Keep both entries. Check the statement dates and export a CSV that includes both transactions, then compare again.";
        });
        box.append(answer);
      }
    } else {
      add(box,"p",units(entry.amount) > 0n
        ? "Confirm this credit posted. If temporary, check for a reversal before making changes."
        : "Check the account and posting date. If this appears on the statement, check your CSV coverage.");
    }
  }
  if (ordered.length > 10) note("See In Firefly only below for the complete list.");
  if (f.residual != null) {
    const math = add(root,"details","");
    add(math,"summary","Show calculation");
    for (const [label,n] of [["Opening gap",f.opening],["All missing bank rows",f.missingNet],
      ["Impact of Firefly-only entries on the gap",f.adjustments],["Unexplained",f.residual]]) {
      add(math,"div",label + " · " + money(n));
    }
    if (f.residual) note("Compare a shorter period" + (f.first ? " around " + f.first : "") +
      " to investigate the unexplained difference of " + money(f.residual) + ".");
  }
  if (check.bankClose == null || options.balanceDate !== options.end) {
    note("To verify through " + options.end + ", enter that day’s posted bank balance, excluding pending transactions.");
    button(root,"Enter posted balance",() => document.getElementById("closing").focus());
  }
  if (f.missing.length) {
    const link = add(root,"a","Review selected rows");
    link.href = "#export-panel";
  }
  button(root,"Compare again",() => document.getElementById("compare").requestSubmit());
}

export function projectImport(check,selection) {
  if (check.bankClose == null || check.ledgerClose == null) return null;
  const close = units(check.ledgerClose) + selection.net;
  return {close,gap:units(check.bankClose)-close};
}

function loanPair(entry,related) {
  if (related.length !== 1 || units(entry.amount) >= 0n) return null;
  const pair = [entry,related[0].entry];
  if (!pair.every(e => e.date === entry.date && e.type?.toLowerCase() === "withdrawal")) return null;
  const debt = pair.find(e => /^(loan|debt|mortgage|liabilit(y|ies))( account)?$/i.test(e.counterpartyType));
  const expense = pair.find(e => /^expense( account)?$/i.test(e.counterpartyType));
  return debt && expense ? {debt:debt.journal,expense:expense.journal} : null;
}
