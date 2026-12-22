import {writeFileSync} from "node:fs";
import {parseCsv, preview} from "../src/main/resources/static/bank-csv.js";
import {importFiles} from "../src/main/resources/static/reconciliation-export.js";

const {rows} = preview(parseCsv("Date,Description,Amount\n2025-01-02,Shop,-10.00"),
  {date:0,description:1,amount:2},
  {start:"2025-01-01",end:"2025-01-31",format:"YMD",currency:"USD"});
rows[0].opposing = {name:"Shop"};
const files = importFiles(rows, {id:process.argv[2], name:"Checking", currency:"USD"}, false, "Audit-Test");
for (const ext of ["csv","json"]) writeFileSync("fixture/test." + ext, files[ext]);
