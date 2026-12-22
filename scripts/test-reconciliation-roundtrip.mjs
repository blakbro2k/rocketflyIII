import test from "node:test";
import assert from "node:assert/strict";
import {parseCsv, preview, displayMoney} from "../src/main/resources/static/bank-csv.js";
import {reconcile} from "../src/main/resources/static/reconcile-ledger.js";
import {importStage, importFiles} from "../src/main/resources/static/reconciliation-export.js";
import {directory, mappingSuggestions, prepareMappings} from "../src/main/resources/static/opposing-accounts.js";

test("Synthetic statement through partial standard import and verified repeats", () => {
  const owner = {id:"101",name:"Checking",currency:"USD"};
  const tag = "Audit-Demo-2025-01-31 @ 12-45-03";
  const audit = {start:"2025-01-01",end:"2025-01-31",format:"YMD",currency:"USD"};
  const csv = [
    "Date,Description,Amount",
    "2025-01-02,Pay,100.00",
    "2025-01-03,Shop,-20.00",
    "2025-01-04,Cafe,-5.00",
    "2025-01-04,Cafe,-5.00"
  ].join("\n");
  const {rows} = preview(parseCsv(csv),{date:0,description:1,amount:2},audit);
  const bank = rows.map(row=>({...row,amount:displayMoney(row.amount),currency:"USD"}));
  const accounts = ["Pay","Shop","Cafe"].map((name,i)=>({name,id:String(i+1),type:i?"expense":"revenue"}));
  prepareMappings(rows,mappingSuggestions(bank,[],accounts),directory(accounts));
  const ledger = [];
  function compare() {
    const {results} = reconcile(bank,ledger,audit.start,audit.end,0);
    return {results,...importStage(rows,results)};
  }
  function apply(batch,verified,limit) {
    const files = importFiles(batch,owner,verified,tag);
    const config = JSON.parse(files.json);
    const [header,...data] = parseCsv(files.csv);
    assert.equal(header.fields.length,config.roles.length);
    assert.equal(config.default_account,101);
    assert.equal(config.duplicate_detection_method,verified?"none":"classic");
    assert.equal(config.ignore_duplicate_transactions,!verified);
    for (const {fields} of data.slice(0,limit)) {
      const get = role=>fields[config.roles.indexOf(role)];
      const col = config.roles.indexOf("opposing-name");
      assert.equal(config.mapping[col][fields[col]],Number(accounts.find(a=>a.name===fields[col]).id));
      assert.equal(get("tags-comma"),tag);
      ledger.push({journal:String(ledger.length+1),description:get("description"),
        date:get("date_transaction"),amount:get("amount"),currency:get("currency-code")});
    }
  }
  const first = compare();
  assert.deepEqual(first.eligible.map(r=>r.line),[2,3]);
  assert.equal(first.held,2);
  assert.deepEqual(first.groups,[]);
  apply(first.eligible,false,1);
  const partial = compare();
  assert.deepEqual(partial.eligible.map(r=>r.line),[3]);
  assert.deepEqual(partial.groups,[]);
  apply(partial.eligible,false,1);
  const review = compare();
  assert.equal(review.eligible.length,0);
  assert.equal(review.groups[0].missing.length,2);
  assert.equal(ledger.length,2);
  apply(review.groups[0].missing,true,1);
  const remainder = compare();
  assert.match(remainder.results.get(4),/Matched/);
  assert.match(remainder.results.get(5),/No Firefly match/);
  assert.equal(remainder.held,1);
  apply(remainder.groups[0].missing,true,1);
  const final = compare();
  assert.equal(final.held,0);
  assert.equal(final.eligible.length,0);
  assert.ok([...final.results.values()].every(v=>v.startsWith("Matched")));
});
