import assert from "node:assert/strict";
import test from "node:test";
import { parseCsv, preview, displayMoney, closingCandidate, recommendDate } from "../src/main/resources/static/bank-csv.js";

const audit = {start:"2025-01-01",end:"2025-01-31",format:"MDY",number:"1234",currency:"USD"};
const map = {date:0,description:1,amount:2};
function run(lines, mapping = map, options = audit) {
  return preview(parseCsv(lines), mapping, options);
}
test("source lines survive quoted CRLF, escaped quotes and filtering", () => {
  const result = run('date,memo,amount\r\n12/31/2024,"Groceries, ""holiday""\r\ncredit",12.50\r\n1/4/2025,Bus,bad');
  assert.equal(result.rows[0].description,'Groceries, "holiday"\ncredit');
  assert.equal(result.rows[0].outside,true);
  assert.equal(result.rows[1].line,4);
  assert.deepEqual(result.rows[1].problems,["Invalid amount"]);
  assert.equal(result.eligible,0);
});
test("both boundary dates count and repeated occurrences retain exact amounts", () => {
  const result = run("date,memo,amount\n1/1/2025,A,-0.10\n1/1/2025,A,-0.10\n1/31/2025,B,0.30\n2/1/2025,C,400");
  assert.equal(result.inRange,3);
  assert.deepEqual(result.rows.map(r=>r.repeat),[true,true,undefined,undefined]);
  assert.equal(displayMoney(result.outgoing),"0.20");
  assert.equal(displayMoney(result.incoming),"0.30");
});
test("header only is valid while malformed rows carry explicit errors", () => {
  assert.deepEqual(run("date,memo,amount").rows,[]);
  assert.match(run("date,memo,amount\n2/30/2025,x,1").rows[0].problems.join(),/date/i);
  assert.throws(()=>parseCsv('a,b\n"oops'),/Unclosed/);
  assert.throws(()=>run("a,b,c",{posted:0,description:1,amount:2}),/Choose a column for Transaction date/);
  assert.throws(()=>run("a,b,c",{...map,debit:1}),/Map either Amount/);
});
test("separate columns, statement account and posted currency", () => {
  const result = run("date,memo,debit,credit,number,currency\n1/2/2025,Other bank,1,0,1234,USD\n1/2/2025,x,2,3,1234,USD\n1/2/2025,y,0,9,2345,CAD",
    {date:0,description:1,debit:2,credit:3,account:4,currency:5});
  assert.equal(result.eligible,1);
  assert.equal(displayMoney(result.outgoing),"1.00");
  assert.match(result.rows[1].problems.join(),/debit and credit/);
  assert.deepEqual(result.rows[2].problems,["Account mismatch"]);
  assert.equal(result.rows[2].foreignCurrency,"CAD");
});
test("custom numeric date formats preserve order and reject invalid dates", () => {
  for (const [format,raw] of [["DD.MM.YYYY","31.01.2025"],["YYYYMMDD","20250131"],["YYYY/M/D","2025/1/31"]]) {
    assert.equal(run("a,b,c\n"+raw+",x,2",map,{...audit,format}).rows[0].date,"2025-01-31");
  }
  assert.throws(()=>run("a,b,c",map,{...audit,format:"DD/DD/YYYY"}),/pattern/);
  assert.equal(run("a,b,c\n31.02.2025,x,2",map,{...audit,format:"DD.MM.YYYY"}).rows[0].problems.length,1);
});

test("Closing balance follows bank order in either direction including same-day rows", () => {
  const lines = ["12/31/2024,Prior,1,100","1/1/2025,Store,-10,90","1/1/2025,Fee,-5,85","1/4/2025,Pay,20,105"];
  for (const data of [lines,[...lines].reverse()]) {
    const records = parseCsv("Date,Description,Amount,Balance\n" + data.join("\n"));
    const {rows} = preview(records,map,audit);
    assert.deepEqual(closingCandidate(records,rows,3),{date:"2025-01-04",value:"105.00"});
    assert.equal(closingCandidate(records,rows,undefined),null);
  }
});

test("Inconsistent or unavailable running balances require manual input", () => {
  for (const value of ["99","", "bad"]) {
    const records = parseCsv("date,memo,amount,balance\n1/1/2025,Store,-10,90\n1/2/2025,Fee,-5," + value);
    assert.equal(closingCandidate(records,preview(records,map,audit).rows,3),null);
  }
});

test("Running balances favor a consistent date over the currently mapped column", () => {
  const records = parseCsv("Effective Date,Description,Amount,Posting Date,Balance\n1/3/2025,A,10,1/1/2025,10\n1/2/2025,B,5,1/2/2025,15\n1/4/2025,C,-1,1/3/2025,14");
  const choice = recommendDate(records,{...map,balance:4,posted:3},audit);
  assert.equal(choice.index,3);
  assert.equal(choice.verified,true);
  assert.equal(recommendDate(records,{...map,posted:3},audit).verified,false);
  records[2].fields[4]="999";
  assert.equal(recommendDate(records,{...map,balance:4},audit),null);
});

test("Do not replace a verified selection when multiple dates agree", () => {
  const records = parseCsv("Effective Date,Description,Amount,Posting Date,Balance\n1/1/2025,A,10,1/1/2025,10\n1/2/2025,B,5,1/2/2025,15");
  assert.equal(recommendDate(records,{...map,balance:4},audit).index,0);
});

test("Posting dates govern both period boundaries and a verified zero close", () => {
  const records = parseCsv("Date,Memo,Amount,Posted,Balance\n12/31/2024,A,5,1/1/2025,5\n1/30/2025,B,-5,1/31/2025,0\n1/31/2025,C,2,2/1/2025,2");
  const {rows} = preview(records,{...map,posted:3},audit);
  assert.deepEqual(rows.map(row=>row.outside),[false,false,true]);
  assert.equal(rows[0].date,"2025-01-01");
  assert.deepEqual(closingCandidate(records,rows,4),{date:"2025-01-31",value:"0.00"});
  assert.equal(closingCandidate(records,rows.slice(0,1),4),null);
});

test("#56 valid statement with no activity in the chosen period", () => {
  const report = run("date,memo,amount\n12/31/2024,Before,-12\n2/1/2025,After,14");
  assert.equal(report.inRange, 0);
  assert.equal(report.eligible, 0);
  assert.deepEqual(report.rows.map(row => [row.line, row.outside, row.problems]),
    [[2, true, []], [3, true, []]]);
});

test("currency matching uses Firefly's explicit alternate amount only once", async () => {
  const {reconcile} = await import("../src/main/resources/static/reconcile-ledger.js");
  const date = "2025-01-04";
  const entry = {journal:"27",date,description:"Shop",currency:"USD",amount:"-9.00"};
  const foreign = {line:2,date,description:"Shop",currency:"GBP",amount:"-7.00"};
  const compare = rows => reconcile(rows,[entry],date,date,0);
  assert.equal(compare([foreign]).journals.size,0);
  entry.alternateCurrency = "GBP";
  entry.alternateAmount = "-7.00";
  assert.equal(compare([foreign]).journals.get(2),"27");
  const both = compare([foreign,{...entry,line:3}]);
  assert.equal(both.journals.size,1);
  assert.equal(both.possibleLines.has(2),true);
});
