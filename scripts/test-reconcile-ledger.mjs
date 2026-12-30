import assert from "node:assert/strict";
import test from "node:test";
import { reconcile } from "../src/main/resources/static/reconcile-ledger.js";

const day = "2025-01-31";
const base = {date:day,amount:"-50.00",currency:"USD",description:"Test purchase"};
const row = line => ({...base,line});
const entry = journal => ({...base,journal,amount:"-50.0000"});
for (const n of [0,1,2]) test("Two bank occurrences against " + n + " ledger entries", () => {
  const {results,unmatched} = reconcile([row(2),row(3)],Array.from({length:n},(_,i)=>entry(String(i+1))),day,day,2);
  assert.equal([...results.values()].filter(x=>x.startsWith("No Firefly match")).length,2-n);
  assert.equal(new Set([...results.values()].filter(x=>x.startsWith("Matched"))).size,n);
  assert.equal(unmatched.length,0);
});
test("Tolerance crosses month boundary and empty CSV audits the full period", () => {
  const outside = {...entry("1"),date:"2025-02-01"};
  assert.match(reconcile([row(2)],[outside],day,day,1).results.get(2),/Matched/);
  assert.match(reconcile([row(2)],[outside],day,day,0).results.get(2),/No Firefly match/);
  assert.deepEqual(reconcile([], [outside,entry("2")],day,day,2).unmatched,[entry("2")]);
});
test("Competing matches stay ambiguous; wrong direction and currency remain unmatched", () => {
  const other = {...row(3),description:"Other"};
  const candidates = [{...entry("1"),date:"2025-01-30"}, {...entry("2"),currency:"EUR"}, {...entry("3"),amount:"50"}];
  const result = reconcile([row(2),other],candidates,day,day,2);
  assert.match(result.results.get(2),/Possible match/);
  assert.match(result.results.get(3),/Possible match/);
  assert.deepEqual(result.unmatched.map(e=>e.journal),["2","3"]);
});

test("A complete bank match still exposes an additional Firefly withdrawal", () => {
  const bank = Array.from({length:697},(_,i)=>({...row(i+2), description:"Merchant " + i}));
  const ledger = bank.map((r,i)=>({...r, journal:String(i+1)}));
  ledger.push({...ledger[0],journal:"698",description:"Other payment"});
  const result = reconcile(bank,ledger,day,day,2);
  assert.equal(result.journals.size,697);
  assert.equal(result.possibleLines.size,0);
  assert.deepEqual(result.unmatched.map(e=>e.journal),["698"]);
});

test('#114 three identical purchases reserve two distinct journals in either ledger order', () => {
  const ledger = [entry('9'),entry('3')];
  for (const entries of [ledger,[...ledger].reverse()]) {
    const result = reconcile([row(2),row(3),row(4)],entries,day,day,2);
    assert.equal(result.journals.size,2);
    assert.deepEqual(new Set(result.journals.values()),new Set(['9','3']));
    assert.equal([...result.results.values()].filter(x=>x === 'No Firefly match found').length,1);
    assert.equal(result.possibleLines.size,0);
  }
});

test("a shared reference across currencies warrants review, never an automatic match", () => {
  const source = {...row(2),currency:"GBP",description:"Shop\nID: ABC12345678"};
  const posted = {...entry("42"),description:"Shop USDID: ABC12345678"};
  const check = reconcile([source],[posted],day,day,0);
  assert.ok(check.possibleLines.has(2));
  assert.equal(check.journals.size,0);
  assert.equal(check.unmatched.length,0);
  assert.match(check.results.get(2),/Possible match.*USD/);
  assert.equal(reconcile([source],[entry("43")],day,day,0).possibleLines.size,0);
});

test("imported multiline descriptions match once per ID without ignoring ordinary spaces", () => {
  const bank = [2,6].map(line=>({...row(line),description:"Payment:\r\nShop Name\nID: ABC12345"+line}));
  const ledger = bank.map(r=>({...entry(String(r.line)),description:r.description.replace(/[\r\n]/g,"")}));
  const result = reconcile(bank,ledger.reverse(),day,day,2);
  assert.equal(result.journals.get(2),"2");
  assert.equal(result.journals.get(6),"6");
  assert.equal(result.possibleLines.size,0);
  assert.match(bank[0].description,/\r\n/);
  ledger[0].description = ledger[0].description.replace("Shop Name","ShopName");
  assert.equal(reconcile(bank,ledger,day,day,2).journals.size,1);
});
