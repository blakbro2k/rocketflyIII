import test from "node:test";
import assert from "node:assert/strict";
import {parseCsv} from "../src/main/resources/static/bank-csv.js";
import {exportSelection, importFiles} from "../src/main/resources/static/reconciliation-export.js";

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
