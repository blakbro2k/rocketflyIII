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
  const descriptions = new Map();
  const normalized = e => e.description.trim().replace(/\s+/g," ").toLowerCase();
  const key = (e,d) => [e.currency,units(e.amount),d].join("/");
  let boundary = check.boundary;
  for (const [line,id] of journals) {
    const entry = byId.get(id);
    if (entry.date < start || entry.date > balanceDate) boundary = true;
    const k = key(entry,day(entry.date));
    if (!buckets.has(k)) buckets.set(k,[]);
    buckets.get(k).push({entry,line});
    const name = JSON.stringify([k,normalized(entry)]);
    if (!descriptions.has(name)) descriptions.set(name,[]);
    descriptions.get(name).push({entry,line});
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
    // Look further for evidence only. Never widen the actual matching tolerance.
    for (let i = tolerance + 1; i <= 7 && related.length < 3 && normalized(entry); i++) {
      for (const offset of [-i,i]) {
        const name = JSON.stringify([key(entry,day(entry.date)+offset),normalized(entry)]);
        const group = descriptions.get(name);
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
  function transaction(parent,e) {
    const label = "#" + e.journal + " · " + e.description;
    if (check.fireflyUrl && /^\d+$/.test(e.groupId)) {
      const link = add(parent,"a",label);
      link.href = check.fireflyUrl + "/transactions/show/" + e.groupId;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    } else {
      add(parent,"span",label);
      add(parent,"small","Search Firefly III for journal_id:" + e.journal);
    }
  }
  function comparisonTable(box,entry,related) {
    const table = add(box,"table","");
    const head = add(add(table,"thead",""),"tr","");
    add(head,"th","Firefly transaction");
    add(head,"th","Bank CSV");
    const body = add(table,"tbody","");
    function row(e,status) {
      const tr = add(body,"tr","");
      const cell = add(tr,"td","");
      cell.setAttribute("data-label","Firefly transaction");
      transaction(cell,e);
      if (e.date !== entry.date) add(cell,"small",e.date);
      add(tr,"td",status).setAttribute("data-label","Bank CSV");
    }
    for (const match of related) row(match.entry,"Found");
    row(entry,"Not found");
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

  add(root,"h3",f.missing.length ? "Before you import" : "Transaction review");
  const preview = note("");
  preview.setAttribute("role","status");
  const after = note("");
  const copy = document.getElementById("selection-preview");
  selection.notify = () => {
    const p = projectImport(check,selection);
    preview.textContent = !f.missing.length
      ? f.possible ? "No confirmed missing rows to import." : "All " + bank.length + " CSV rows in this period matched. Nothing to import."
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
    add(root,"h4","Review your opening balance");
    note("Your Firefly III starting balance is " + money(f.opening < 0n ? -f.opening : f.opening) +
      (f.opening < 0n ? " higher" : " lower") + " than your bank records.");
    if (f.overlap) {
      const date = f.overlap[0].date;
      const month = new Date(date + "T00:00:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
      note("The following transactions occurred on your Firefly III opening balance date, " + date + ".");
      for (const e of f.overlap) transaction(add(root,"p",money(units(e.amount)) + " · "),e);
      note("Check your " + month + " bank statement. If your opening balance already includes these transactions, Firefly III may be counting them twice. Review the opening balance and entries before making changes.");
    } else {
      note("Compare the previous statement’s closing balance with Firefly’s earlier transactions.");
    }
  }
  if (f.possible) note("Review possible matches below. If the amount and reference agree but the wording differs, check the description in Firefly before comparing again. These rows are excluded.");
  if (f.boundary) note("A match crosses the balance cutoff. Check posting dates before importing.");
  const ordered = [...f.extra].sort((a,b) => b.related.length - a.related.length);
  for (const {entry,related} of ordered.slice(0,10)) {
    const box = add(root,"details","");
    box.open = f.extra.length <= 2;
    add(box,"summary","Transaction to review · " + entry.date + " · " + money(units(entry.amount)));
    if (related.length === 1) {
      const kind = units(entry.amount) < 0n ? "withdrawals" : units(entry.amount) > 0n ? "deposits" : "transactions";
      add(box,"p","Firefly III shows two " + kind + " for the same amount. Only one matched your bank CSV.");
    } else if (related.length) {
      add(box,"p","One Firefly transaction has no CSV match. Up to three similar transactions are shown for comparison.");
    } else {
      add(box,"p","Rocketfly III couldn’t find this Firefly transaction in your bank CSV.");
    }
    if (related.some(match => match.entry.date !== entry.date)) {
      add(box,"p","Check the posting dates and references on your statement to see whether these are separate transactions.");
    }
    comparisonTable(box,entry,related);
    if (entry.date > options.balanceDate) add(box,"p","This transaction falls after the closing balance date.");
  }
  if (ordered.length > 10) note("See In Firefly only below for the complete list.");
  if (ordered.length) note("Check your bank statement. Correct any errors in Firefly III or upload an updated bank CSV, then compare again.");
  if (f.residual) note("Compare a shorter period" + (f.first ? " around " + f.first : "") +
    " to investigate the unexplained difference of " + money(f.residual) + ".");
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
