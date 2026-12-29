import test from "node:test";
import assert from "node:assert/strict";
import {openingRange,validCutoff,targetBalance,guideSteps,guideStatus,setupGuide} from "../src/main/resources/static/reconciliation-guide.js";
import {projectImport,investigate} from "../src/main/resources/static/reconciliation-findings.js";

test("A CSV target keeps its own date unless a posted amount and date override it", () => {
  const csv = {value:"450.70",date:"2025-02-17"};
  const end = "2025-02-22";
  assert.deepEqual(targetBalance(csv,"",csv.date),{closing:"450.70",balanceDate:csv.date});
  assert.deepEqual(targetBalance(csv,"0","2025-02-20"),{closing:"0",balanceDate:"2025-02-20"});
  assert.deepEqual(targetBalance(null,"",end),{closing:null,balanceDate:end});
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

test("Posted balances preserve sign, grouping and exact decimals", () => {
  const date = "2025-01-30";
  for (const value of ["2066.25", "-2066.25", "0.00", "0", "-0.00000001", "2,066.25", "-2,066.25", "+1,000"]) {
    assert.equal(targetBalance(null,value,date).closing,value.replace(/[+,]/g,""));
  }
  for (const value of ["", "  ", "1,23", "2.066,25", "1,2345", "1e3", "--5", "1.123456789", "9".repeat(35)]) {
    assert.equal(targetBalance(null,value,date).closing,null);
  }
});

test("A changed cutoff needs new evidence and must cover all included activity", () => {
  const latest = "2025-01-30", end = "2025-01-31";
  assert.equal(targetBalance({date:latest,value:"0.00"},"",end).closing,null);
  for (const date of ["", "2025-01-29", "2025-02-01"]) assert.equal(validCutoff(date,latest,end),false);
  for (const date of [latest,end]) assert.equal(validCutoff(date,latest,end),true);
});

test("Warn only before the opening date and only suggest a day within the period", () => {
  const opening = "2024-12-31";
  assert.deepEqual(openingRange("2024-01-01","2026-12-31",opening+"T23:30:00-05:00"),
    {opening,suggested:"2025-01-01"});
  assert.equal(openingRange(opening,"2026-12-31",opening+"T23:30:00-05:00"),null);
  assert.equal(openingRange(opening,opening,opening),null);
  assert.equal(openingRange("2025-01-01","2026-12-31",opening),null);
  assert.equal(openingRange("2024-01-01","2026-12-31",null),null);
  for (const end of ["2024-12-30",opening])
    assert.deepEqual(openingRange("2024-01-01",end,opening),{opening,suggested:null});
  assert.equal(openingRange("2024-02-27","2024-02-29","2024-02-28").suggested,"2024-02-29");
});

test("An unchanged comparison resumes the missing file or verification without confirming import", t => {
  const nodes = new Map();
  const el = id => {
    if (!nodes.has(id)) nodes.set(id,{focus(){},replaceChildren(){},append(){},setAttribute(){}});
    return nodes.get(id);
  };
  globalThis.document = {getElementById:el,createElement:()=>el(Symbol())};
  t.after(()=>delete globalThis.document);
  const opts = {standard:true,held:2,completed:false,selection:{count:1}};
  for (const ext of ["csv","json"]) {
    setupGuide({...opts,downloaded:[ext]});
    assert.equal(el("guide-files").hidden,false);
    assert.match(el("export-status").textContent,ext === "csv" ? /JSON/ : /CSV/);
    assert.equal(el("guide-next").hidden,true);
  }
  const guide = setupGuide({...opts,downloaded:["csv","json"]});
  assert.equal(el("guide-verify").hidden,false);
  assert.equal(el("verified-panel").hidden,true);
  guide.reset();
  assert.equal(el("guide-verify").hidden,true);
  assert.equal(el("standard-review").hidden,false);
});

test("#112 a quiet period needs a posted balance within the selected dates", () => {
  const start = "2025-01-01", end = "2025-01-31";
  assert.equal(targetBalance(null, "", end).closing, null);
  assert.equal(targetBalance(null, "0", end).closing, "0");
  assert.equal(validCutoff(end, undefined, end, start), true);
  assert.equal(validCutoff(start, undefined, end, start), true);
  assert.equal(validCutoff("2024-12-31", undefined, end, start), false);
  assert.equal(validCutoff("2025-02-01", undefined, end, start), false);
  assert.equal(validCutoff("2025-01-14", "2025-01-15", end, start), false);
});
