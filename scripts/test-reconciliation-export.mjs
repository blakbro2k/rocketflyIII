import test from "node:test";
import assert from "node:assert/strict";
import {parseCsv} from "../src/main/resources/static/bank-csv.js";
import {exportSelection, importFiles, repeatGroups} from "../src/main/resources/static/reconciliation-export.js";

test("Standard export pairs the selected bank rows with importer v3 roles", () => {
  const base = {problems:[], date:"2025-01-03", description:'Store, "Main"\nBranch', amount:-123456789n};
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
  assert.deepEqual(data.fields, ["2", base.date, base.description, "-1.23456789", "USD", "Checking", base.description]);
  assert.equal(config.default_account, 12);
  assert.equal(config.ignore_duplicate_transactions, true);
});

import {reconcile} from "../src/main/resources/static/reconcile-ledger.js";

const account = {id:"9", name:"Checking", currency:"USD"};
const bank = [2,3].map(line => ({line, date:"2025-03-18", amount:"-15.00", currency:"USD", description:"Store"}));
const repeated = bank.map(row => ({...row, repeat:true, repeatGroup:2, problems:[], amount:-1500000000n}));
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
