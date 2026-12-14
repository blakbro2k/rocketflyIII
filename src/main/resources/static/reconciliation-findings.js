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
    return {entry,related};
  });
  const result = {extra,missing,possible:possibleLines.size,boundary};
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

export function renderFindings(root,bank,check,options) {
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
  add(root,"h3","Reconciliation findings");
  if (check.bankClose == null || options.balanceDate !== options.end) {
    note("Enter the posted balance at the end of " + options.end +
      ". Exclude pending transactions and holds. Then compare again.");
    button(root,"Enter posted balance",() => document.getElementById("closing").focus());
  }
  if (f.opening) {
    add(root,"h4","The balances already differed at the start");
    note("The calculated bank balance was " + money(f.opening < 0n ? -f.opening : f.opening) +
      (f.opening < 0n ? " lower" : " higher") + " than Firefly. Check the previous statement’s closing balance and confirm the CSV covers the full period.");
    if (f.overlap) {
      note("These entries on the opening balance date add up to the gap. Check whether the opening balance already included them.");
      for (const e of f.overlap.slice(0,5)) show(root,e,"Opening day");
      if (f.overlap.length > 5) note("Showing five of " + f.overlap.length + " entries.");
    }
  } else if (f.first) {
    note("The first daily difference in the transaction data is on " + f.first + ". Posting dates can shift between days.");
  }
  if (f.possible) note("Review possible matches before deciding which entries are missing.");
  if (f.missing.length) note("Check " + f.missing.length + " unmatched bank rows against Firefly before preparing an import.");
  if (f.boundary) note("A match crosses the balance cutoff. Align the statement and Firefly dates before attributing the difference.");
  if (f.extra.length) {
    add(root,"h4","Review entries found only in Firefly");
    note("Check the statement for each entry before changing Firefly. Equal amounts can be separate transactions.");
  }
  for (const {entry,related} of f.extra.slice(0,10)) {
    const box = add(root,"details","");
    box.open = f.extra.length <= 2;
    add(box,"summary",(related.length ? "Possible duplicate" : "No bank match") + " · " +
      entry.date + " · " + money(units(entry.amount)));
    show(box,entry,"Unmatched");
    for (const {entry:e,line} of related) show(box,e,"Matched to CSV line " + line);
    if (related.length) {
      add(box,"p","Compare the accounts and references. If only one payment posted, check which entry represents it. Rocketfly cannot determine which to keep.");
      button(box,"These are separate transactions",() => {
        box.querySelector("summary").textContent = "Separate entries · bank match still needed";
        add(box,"p","Check the CSV dates and account for the other entry. This review applies only until you compare again.");
        box.querySelector("button").remove();
      });
    } else if (units(entry.amount) > 0n) {
      add(box,"p","If this was a temporary credit, check for a later reversal and confirm both posting dates.");
    }
    if (entry.date > options.balanceDate) add(box,"p","This entry is after the balance cutoff and is excluded from the calculation.");
  }
  if (f.extra.length > 10) note("Showing ten entries. Expand In Firefly only below for the full list.");
  if (f.residual != null) {
    add(root,"h4","How the difference adds up through " + options.balanceDate);
    const list = add(root,"ul","");
    for (const [label,n] of [["Opening difference",f.opening],["Bank entries missing from Firefly",f.missingNet],
      ["Effect of excluding unmatched Firefly entries",f.adjustments],["Still unexplained",f.residual]]) {
      add(list,"li",label + " · " + money(n));
    }
    if (f.residual === 0n) note("These amounts account for the gap. They do not prove that any entry is incorrect.");
    else note("Check statement coverage and compare shorter periods to isolate the remaining difference.");
    note("If all suggested differences are confirmed, the projected Firefly balance is " +
      money(units(check.ledgerClose) + f.opening + f.missingNet + f.adjustments) + ".");
  }
  note("Rocketfly has made no changes to Firefly. After checking the records, run a fresh comparison.");
  button(root,"Verify again",() => document.getElementById("compare").requestSubmit());
}
