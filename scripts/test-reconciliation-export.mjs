import test from "node:test";
import assert from "node:assert/strict";
import {parseCsv} from "../src/main/resources/static/bank-csv.js";
import {batchScope, resumeBatch, recordDownload, importStage, exportSelection, importFiles, repeatGroups} from "../src/main/resources/static/reconciliation-export.js";

test("Standard export pairs the selected bank rows with importer v3 roles", () => {
  const base = {problems:[],opposing:{name:"Store"}, date:"2025-01-03", description:'Store, "Main"\nBranch', amount:-123456789n};
  const rows = Array.from({length:6}, (_,i) => ({...base, line:i+2}));
  rows[2].repeat = true;
  rows[3].outside = true;
  rows[4].problems = ["Invalid date"];
  const results = new Map(rows.map(r => [r.line,"No Firefly match found"]));
  results.set(3, "Matched · Firefly #1");
  results.set(7, "Possible match · Firefly #2");
  const selection = exportSelection(rows, results);
  assert.deepEqual(selection, {eligible:[rows[0]], held:1});
  const pair = importFiles(selection.eligible, {id:"12", name:"Checking", currency:"USD"});
  const [header, data] = parseCsv(pair.csv);
  const config = JSON.parse(pair.json);
  assert.equal(header.fields.length, config.roles.length);
  assert.deepEqual(data.fields, ["2", base.date, base.description, "-1.23456789", "USD", "Checking", "Store"]);
  assert.equal(config.default_account, 12);
  assert.equal(config.ignore_duplicate_transactions, true);
});

import {reconcile} from "../src/main/resources/static/reconcile-ledger.js";

const account = {id:"9", name:"Checking", currency:"USD"};
const bank = [2,3].map(line => ({line, date:"2025-03-18", amount:"-15.00", currency:"USD", description:"Store"}));
const repeated = bank.map(row => ({...row, repeat:true, repeatGroup:2, problems:[],opposing:{name:"Store"}, amount:-1500000000n}));
for (const count of [0,1,2]) {
  test("Verified repeats with " + count + " existing matches", () => {
    const ledger = bank.slice(0,count).map(row => ({...row, journal:row.line}));
    const {results} = reconcile(bank,ledger,"2025-03-01","2025-03-31",2);
    assert.deepEqual(exportSelection(repeated,results), {eligible:[],held:2-count});
    const groups = repeatGroups(repeated,results);
    const missing = groups.flatMap(group => group.missing);
    assert.deepEqual(missing,repeated.slice(count));
    if (count === 2) return assert.deepEqual(groups,[]);
    assert.deepEqual(groups[0].rows,repeated);
    const files = importFiles(missing,account,true);
    assert.deepEqual(parseCsv(files.csv).slice(1).map(r=>r.fields[0]), missing.map(r=>String(r.line)));
    const config = JSON.parse(files.json);
    assert.equal(config.duplicate_detection_method,"none");
    assert.equal(config.ignore_duplicate_lines,false);
    assert.equal(config.ignore_duplicate_transactions,false);
    assert.throws(()=>importFiles(missing,account));
  });
}

test("Possible matches and ordinary rows cannot enter the verified batch", () => {
  const {results} = reconcile(bank,[{...bank[0],description:"Other",journal:10}],"2025-03-01","2025-03-31",2);
  assert.deepEqual(repeatGroups(repeated,results),[]);
  assert.throws(()=>importFiles([{...repeated[0],repeat:false}],account,true));
});

test("Repeat verification requires a fresh comparison with no outstanding standard rows", () => {
  const rows = [1,2,3,4].map(line => ({line,problems:[],opposing:{name:"Store"},repeat:line>2,repeatGroup:"pair"}));
  const results = new Map(rows.map(row=>[row.line,"No Firefly match found"]));
  const first = importStage(rows,results);
  assert.equal(first.held,2);
  assert.deepEqual(first.groups,[]);
  const selected = new Set(first.eligible);
  selected.clear();
  assert.deepEqual(importStage(rows,results).groups,[]);
  results.set(1,"Matched · Firefly #1");
  assert.deepEqual(importStage(rows,results).groups,[]);
  results.set(2,"Matched · Firefly #2");
  assert.deepEqual(importStage(rows,results).groups[0].missing,rows.slice(2));
  assert.equal(importStage(rows.slice(2),results).groups.length,1);
  results.set(2,"No Firefly match found");
  assert.deepEqual(importStage(rows,results).groups,[]);
});

test("Resume only the same selection, account, date range, tag and exact file pair", () => {
  const owner = {id:"12",name:"Checking",currency:"USD"};
  const rows = [3,4].map(line=>({line, date:"2025-01-03",description:"Bill",amount:-500000000n,problems:[],opposing:{name:"Store"}}));
  const results = new Map(rows.map(row=>[row.line,"No Firefly match found"]));
  const scope = (account=owner,period="start=2025-01-01&end=2025-01-31",tag="A") =>
    batchScope(importStage(rows,results),results,account,period,tag);
  const selected = [rows[1]];
  const pair = importFiles(selected,owner,false,"A");
  const csv = recordDownload(null,scope(),selected,pair,"csv");
  const resume = (saved,key=scope(),data=rows) => resumeBatch(saved,key,data,owner,false,"A");
  assert.deepEqual([...resume(csv).downloaded],["csv"]);
  const both = recordDownload(csv,scope(),selected,pair,"json");
  assert.deepEqual([...resume(both).lines],[4]);
  assert.equal(resume(both).downloaded.size,2);
  assert.equal(resume(null),null);
  assert.equal(resume(both,scope({...owner,id:"99"})),null);
  assert.equal(resume(both,scope(owner,"end=2025-01-04")),null);
  assert.equal(resume(both,scope(owner,undefined,"B")),null);
  assert.equal(resume(both,scope(),[rows[0],{...rows[1],description:"Changed"}]),null);
  assert.equal(resume({...both,json:"different"}),null);
  const changed = recordDownload(both,scope(),rows,importFiles(rows,owner,false,"A"),"json");
  assert.deepEqual([...changed.downloaded],["json"]);
  results.set(3,"Matched · Firefly #10");
  assert.equal(resume(both),null,"even a partial import outside the selection requires review");
  results.set(4,"Matched · Firefly #11");
  assert.equal(scope(),null,"complete imports need no files");
});

test("Verified repeats cannot reuse standard requests or changed group confirmations", () => {
  const owner = {id:"12",name:"Checking",currency:"USD"};
  const rows = [2,3,4].map(line=>({line, date:"2025-01-03",description:"Bill",amount:-500000000n,
    problems:[],opposing:{name:"Store"},repeat:line!==2,repeatGroup:3}));
  const results = new Map(rows.map(row=>[row.line,"No Firefly match found"]));
  const scope = () => batchScope(importStage(rows,results),results,owner,"period","A");
  const standard = recordDownload(null,scope(),[rows[0]],importFiles([rows[0]],owner,false,"A"),"csv");
  results.set(2,"Matched · Firefly #10");
  assert.equal(resumeBatch(standard,scope(),rows,owner,true,"A"),null);
  const repeats = rows.slice(1);
  const pair = importFiles(repeats,owner,true,"A");
  const receipt = recordDownload(standard,scope(),repeats,pair,"json");
  assert.deepEqual([...resumeBatch(receipt,scope(),rows,owner,true,"A").downloaded],["json"]);
  results.set(3,"Matched · Firefly #11");
  assert.equal(resumeBatch(receipt,scope(),rows,owner,true,"A"),null);
});

test("Both passes preserve raw descriptions, map approved IDs and leave new names unmapped", () => {
  for (const repeat of [false,true]) {
    const rows = [{name:"Shop",id:"44"},{name:"New store"}].map((opposing,line)=>({
      opposing,repeat,line,date:"2025-02-01",description:"ATM / STORE #1",amount:-300000000n,problems:[]
    }));
    const files = importFiles(rows,account,repeat,"Audit-test");
    const config = JSON.parse(files.json);
    const col = config.roles.indexOf("opposing-name");
    assert.equal(config.do_mapping[col],true);
    assert.deepEqual(config.mapping,{[col]:{Shop:44}});
    assert.deepEqual(parseCsv(files.csv).slice(1).map(r=>[r.fields[2],r.fields[col]]),
      [["ATM / STORE #1","Shop"],["ATM / STORE #1","New store"]]);
    const receipt = recordDownload(null,"same",rows,files,"csv");
    rows[0].opposing.id = "55";
    assert.equal(resumeBatch(receipt,"same",rows,account,repeat,"Audit-test"),null);
    rows[0].opposing = null;
    assert.equal(resumeBatch(receipt,"same",rows,account,repeat,"Audit-test"),null);
    assert.throws(()=>importFiles(rows,account,repeat),/Resolve/);
  }
});

test("1,000 unmapped rows retain distinct descriptions and share one expense account", () => {
  const rows = Array.from({length:1000},(_,i)=>({line:i+2,date:"2025-01-02",description:"Shop ID "+i,
    amount:-100000000n,problems:[],opposing:{name:"Unused"}}));
  const files = importFiles(rows,{id:"1",name:"Checking",currency:"USD"},false,"Test",false);
  const data = parseCsv(files.csv);
  assert.equal(data.length,1001);
  assert.equal(data.at(-1).fields[2],"Shop ID 999");
  assert.ok(!files.csv.includes("Unused"));
  assert.equal(JSON.parse(files.json).roles.at(-1),"tags-comma");
  assert.ok(JSON.parse(files.json).roles.includes("opposing-name"));
  assert.ok(data.slice(1).every(r=>r.fields[6]==="Checking Expenses (#1)"));
  const credit = importFiles([{...rows[0],amount:100000000n}],{id:1,name:"Checking",currency:"USD"},false,"",false);
  assert.equal(parseCsv(credit.csv)[1].fields[6],"Checking Revenue (#1)");
});

test("Liability payment and reversal preserve the actual source, destination and amount", () => {
  const mortgage = {id:"404", name:"Mortgage", type:"liability", currency:"USD"};
  const checking = {id:"101", name:"Checking", type:"asset", currency:"USD"};
  const rows = [
    {line:2,date:"2025-01-15",description:"Payment",amount:10000000000n,opposing:checking,problems:[]},
    {line:3,date:"2025-01-16",description:"Reversal",amount:-2000000000n,opposing:checking,problems:[]}
  ];
  for (const [owner, data] of [[mortgage, rows], [checking, rows.map(row=>({...row,amount:-row.amount,opposing:mortgage}))]]) {
    const files = importFiles(data,owner);
    const config = JSON.parse(files.json);
    const [header,...exported] = parseCsv(files.csv);
    assert.equal(header.fields[5],"Account ID");
    assert.equal(config.roles[5],"account-id");
    assert.equal(config.roles[6],"opposing-name");
    assert.equal(config.default_account,Number(owner.id));
    assert.deepEqual(exported.map(r=>r.fields.slice(2)),[
      ["Payment","-100.00","USD","101","Mortgage"],
      ["Reversal","-20.00","USD","404","Checking"]
    ]);
    assert.deepEqual(config.mapping[6],{Mortgage:404,Checking:101});
    assert.equal(data[0].amount,owner === mortgage ? 10000000000n : -10000000000n);
  }
});

test("Matched liability payments stay excluded; ambiguous and repeated payment rows still require review", () => {
  const bank = [
    {line:2,date:"2025-01-05",description:"Payment",amount:"100",currency:"USD"},
    {line:3,date:"2025-01-09",description:"Other payment",amount:"50",currency:"USD"},
    {line:4,date:"2025-01-14",description:"Reversal",amount:"-25",currency:"USD"},
    {line:5,date:"2025-01-14",description:"Reversal",amount:"-25",currency:"USD"}
  ];
  const ledger = [
    {...bank[0],journal:"1",type:"withdrawal"},
    {...bank[1],journal:"2",description:"Uncertain"},
    {...bank[2],journal:"3",type:"deposit"}
  ];
  const result = reconcile(bank,ledger,"2025-01-01","2025-01-31",2);
  const rows = bank.map(r=>({...r,amount:BigInt(r.amount)*100000000n,problems:[],repeat:r.line>=4,repeatGroup:4}));
  assert.deepEqual(exportSelection(rows,result.results),{eligible:[],held:1});
  assert.equal(result.journals.get(2),"1");
  assert.ok(result.possibleLines.has(3));
  assert.equal(repeatGroups(rows,result.results)[0].missing[0].line,5);
});
