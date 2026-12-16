import test from "node:test";
import assert from "node:assert/strict";
import {targetBalance,guideSteps,guideStatus,setupGuide} from "../src/main/resources/static/reconciliation-guide.js";
import {projectImport,investigate} from "../src/main/resources/static/reconciliation-findings.js";

test("A CSV target keeps its own date unless a posted amount and date override it", () => {
  const csv = {value:"450.70",date:"2025-02-17"};
  const end = "2025-02-22";
  assert.deepEqual(targetBalance(csv,"",end,end),{closing:"450.70",balanceDate:csv.date});
  assert.deepEqual(targetBalance(csv,"0","2025-02-20",end),{closing:"0",balanceDate:"2025-02-20"});
  assert.deepEqual(targetBalance(null,"",end,end),{closing:null,balanceDate:end});
});

test("Only applicable steps are numbered, including a repeat-only comparison", () => {
  assert.deepEqual(guideSteps(true,0),["Review missing transactions","Import standard files","Verify standard import"]);
  assert.deepEqual(guideSteps(false,0),[]);
  assert.deepEqual(guideSteps(false,2),guideSteps(true,2).slice(3));
  assert.deepEqual(guideSteps(false,2,true),guideSteps(true,2));
});

test("A fully explained shortfall is pending until a new verified comparison", () => {
  const check = {outcome:"Unreconciled",bankOpen:"100",ledgerOpen:"100",bankClose:"75",ledgerClose:"100",difference:"-25",ledger:[]};
  const f = investigate([{date:"2025-02-01",amount:"-25",line:2,currency:"USD",description:"Test"}],check,
    {start:"2025-02-01",end:"2025-02-10",balanceDate:"2025-02-01",tolerance:2});
  assert.equal(projectImport(check,{net:-2500000000n}).gap,0n);
  assert.equal(guideStatus(check,f),"pending");
  assert.equal(guideStatus(check,{...f,residual:1n}),"discrepancy");
  assert.equal(guideStatus({outcome:"Matched through CSV"},{}),"verified");
});

test("Both files must be requested for the same selection before the verification prompt", t => {
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id,{focus(){},replaceChildren(){},append(){},setAttribute(){}});
    return nodes.get(id);
  };
  globalThis.document = {getElementById:el,createElement:()=>el(Symbol())};
  t.after(()=>delete globalThis.document);
  const selection = {count:2};
  const guide = setupGuide({standard:true,held:3,selection,completed:false});
  assert.equal(el("verified-panel").hidden,true);
  el("guide-continue").onclick();
  guide.downloaded("csv");
  guide.downloaded("csv");
  assert.equal(el("guide-next").hidden,true);
  guide.downloaded("json");
  assert.equal(el("guide-next").hidden,false);
  el("guide-next").onclick();
  assert.equal(el("guide-verify").hidden,false);
  assert.equal(el("verified-panel").hidden,true);
  selection.count=0;
  guide.reset();
  assert.equal(el("guide-continue").disabled,true);
  assert.equal(el("guide-files").hidden,true);
  setupGuide({standard:false,held:3,selection,completed:true});
  assert.equal(el("verified-panel").hidden,false);
  assert.match(el("import-heading").textContent,/Step 4/);
});
