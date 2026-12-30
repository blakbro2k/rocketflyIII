import {writeFileSync} from "node:fs";
import {parseCsv, preview} from "../src/main/resources/static/bank-csv.js";
import {importFiles} from "../src/main/resources/static/reconciliation-export.js";

const statement = [
  "Date,Description,Amount",
  "2025-01-02,Shop,-10.00",
  "2025-01-03,Cafe,-2.50",
  "2025-01-03,Cafe,-2.50"
].join("\n");
const {rows} = preview(parseCsv(statement), {date:0,description:1,amount:2},
  {start:"2025-01-01",end:"2025-01-31",format:"YMD",currency:"USD"});
for (const row of rows) row.opposing = {name:row.description};
const account = {id:process.argv[2], name:"Checking", currency:"USD"};
for (const [batch, verified] of [["standard",false],["verified",true]]) {
  const files = importFiles(rows.filter(row => Boolean(row.repeat) === verified), account, verified, "Audit-Test");
  for (const ext of ["csv","json"]) writeFileSync("fixture/" + batch + "." + ext, files[ext]);
}
