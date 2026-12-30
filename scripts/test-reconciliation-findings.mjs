import test from "node:test";
import assert from "node:assert/strict";
import {investigate,projectImport,renderFindings,renderReviewEntry} from "../src/main/resources/static/reconciliation-findings.js";

const options = {start:"2025-02-01",end:"2025-02-28",balanceDate:"2025-02-28",tolerance:2};
const row = {date:"2025-02-03",line:2,amount:"-30",currency:"USD",description:"Payment"};
const matched = {...row,journal:"1",amount:"-30.000000000000"};
const extra = {...matched,journal:"2",description:"Other reference"};
const check = {bankOpen:"100",ledgerOpen:"100",difference:"30",ledger:[matched,extra]};

test("One bank payment and two Firefly withdrawals explain the closing gap", () => {
  const f = investigate([row],check,options);
  assert.equal(f.extra[0].related[0].line,2);
  assert.equal(f.extra[0].entry.journal,"2");
  assert.equal(f.adjustments,3000000000n);
  assert.equal(f.first,row.date);
  assert.equal(f.residual,0n);
});

test("Opening day overlap and an extra credit contribute in opposite directions", () => {
  const prior = {date:"2025-01-31",currency:"USD",description:"Start",type:"opening balance"};
  const ledger = [matched,{...extra,amount:"5.04"},{...prior,journal:"3",amount:"100"},
    {...prior,journal:"4",type:"withdrawal",amount:"-40"},
    {...prior,journal:"5",type:"deposit",amount:"0.01"}];
  const f = investigate([row],{...check,ledger,openingDate:prior.date,ledgerOpen:"60.01",difference:"34.95"},options);
  assert.equal(f.overlap.length,2);
  assert.equal(f.opening,3999000000n);
  assert.equal(f.adjustments,-504000000n);
  assert.equal(f.extra[0].related.length,0);
  assert.equal(f.residual,0n);
});

test("Unknown balances retain evidence without projecting a correction", () => {
  const f = investigate([row],{...check,bankOpen:null,difference:null},options);
  assert.equal(f.extra.length,1);
  assert.equal(f.residual,undefined);
});

test("Two legitimate payments on both sides leave no extra", () => {
  const f = investigate([row,{...row,line:3}],{...check,difference:"0",ledger:[matched,{...matched,journal:"2"}]},options);
  assert.equal(f.extra.length,0);
  assert.equal(f.first,undefined);
});

test("Exclude later entries from an earlier closing balance and preserve residuals", () => {
  const f = investigate([row],{...check,difference:"1",ledger:[matched,{...extra,date:"2025-02-20"}]},
    {...options,balanceDate:"2025-02-10"});
  assert.equal(f.adjustments,0n);
  assert.equal(f.residual,100000000n);
});

test("Possible matches and boundary matches suppress projections", () => {
  assert.equal(investigate([row],{...check,ledger:[extra]},options).residual,undefined);
  assert.equal(investigate([row],{...check,boundary:true},options).residual,undefined);
});

const pair = [{...matched,type:"withdrawal",counterpartyType:"Expense account"},
  {...extra,type:"withdrawal",counterpartyType:"Loan"}];

test("Recognize loan and expense regardless of which description matches", () => {
  for (const entry of pair) {
    const bank = [{...row,description:entry.description}];
    const f = investigate(bank,{...check,ledger:pair},options);
    assert.deepEqual(f.extra[0].loan,{debt:"2",expense:"1"});
  }
  for (const change of [{counterpartyType:null},{type:"deposit"},{date:"2025-02-04"}]) {
    const f = investigate([row],{...check,ledger:[pair[0],{...pair[1],...change}]},options);
    assert.equal(f.extra[0].loan,null);
  }
});

test("Import projection includes only selected rows, never a hypothetical correction", () => {
  const balances = {bankClose:"80",ledgerClose:"40.000000000000"};
  assert.deepEqual(projectImport(balances,{net:0n}),{close:4000000000n,gap:4000000000n});
  assert.deepEqual(projectImport(balances,{net:1000000000n}),{close:5000000000n,gap:3000000000n});
  assert.equal(projectImport({...balances,bankClose:null},{net:0n}),null);
  assert.equal(projectImport({ledgerClose:"-5",bankClose:"-10"},{net:-500000000n}).gap,0n);
});

test("Guided findings explain the gap and update when an import row is deselected", t => {
  const nodes = [];
  const createElement = () => {
    const element = {append(){},replaceChildren(){},setAttribute(){}};
    nodes.push(element);
    return element;
  };
  const copy = createElement();
  globalThis.document = {createElement,getElementById:() => copy};
  t.after(() => delete globalThis.document);
  const bank = [row,{...row,line:3,description:"Refund",amount:"10"}];
  const selection = {count:1,net:1000000000n};
  const findings = renderFindings(createElement(),bank,{...check,fireflyUrl:"https://example.org",ledger:[{...pair[0],groupId:"42"},pair[1]],ledgerClose:"40",bankClose:"80",difference:"40"},
    {...options,currency:"USD"},selection,{journals:new Map([[2,"1"]]),possibleLines:new Set()});
  const projection = nodes.find(n=>n.textContent?.includes("30.00 below"));
  assert.ok(projection);
  assert.equal(findings.extra.length,1);
  assert.ok(!nodes.some(n=>n.textContent==="Not found"));
  renderReviewEntry(createElement(),findings.extra[0],{...options,currency:"USD"},{...check,fireflyUrl:"https://example.org"});
  assert.ok(nodes.some(n=>n.textContent?.includes("Only one matched your bank CSV")));
  assert.deepEqual(nodes.filter(n=>["Found","Not found"].includes(n.textContent)).map(n=>n.textContent),["Found","Not found"]);
  const link = nodes.find(n=>n.textContent?.startsWith("#1 ·"));
  assert.equal(link.href,"https://example.org/transactions/show/42");
  assert.equal(link.target,"_blank");
  assert.ok(nodes.some(n=>n.textContent?.includes("journal_id:2")));
  assert.ok(!nodes.some(n=>n.textContent==="Compare again"));
  assert.ok(!nodes.some(n=>/duplicate loan|entire difference|Show calculation|^One transaction$|^Two transactions$|How many/i.test(n.textContent)));
  selection.count=0;
  selection.net=0n;
  selection.notify();
  assert.match(projection.textContent,/40.00 below/);
});

test("A similar credit outside tolerance is evidence only and stays unmatched", () => {
  const credit = {...row,amount:"15",description:"Temporary credit"};
  const ledger = [{...credit,journal:"5"},{...credit,journal:"6",date:"2025-02-06"}];
  const result = investigate([credit],{...check,ledger},options);
  assert.equal(result.journals.get(2),"5");
  assert.equal(result.extra[0].entry.journal,"6");
  assert.equal(result.extra[0].related[0].entry.journal,"5");
  ledger[1].description="Different payment";
  assert.equal(investigate([credit],{...check,ledger},options).extra[0].related.length,0);
});
