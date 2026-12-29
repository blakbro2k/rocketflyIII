import test from "node:test";
import assert from "node:assert/strict";

const currencies = {
  JPY:{symbol:"¥", decimals:0}, USD:{symbol:"US$", decimals:2},
  KWD:{symbol:"KD", decimals:3}, TEST:{symbol:"T$", decimals:4},
  BTC:{symbol:"₿", decimals:8}, TOKEN12:{symbol:"🪙", decimals:12}
};

test("#69 Firefly controls precision for mixed currencies including non-ISO codes", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({symbols:false, currencies}));
  const ui = await import("../src/main/resources/static/currency.js?codes");
  for (const [code, value, expected] of [
    ["JPY","10.5","11"], ["USD","-12.345","-12.35"], ["KWD",0,"0.000"],
    ["TEST","-1.23456","-1.2346"], ["BTC","0.00000001","0.00000001"],
    ["TOKEN12","9007199254740993.000000000001","9,007,199,254,740,993.000000000001"]
  ]) {
    assert.equal(ui.formatAmount(value,code),code + " " + expected);
    assert.equal(ui.formatAmount(value,code,{numberOnly:true}),expected);
  }
  fetch.mock.mockImplementation(async () => Response.json({symbols:true, currencies}));
  await ui.refreshCurrencies();
  assert.equal(ui.currencyLabel("test"),"T$");
  assert.equal(ui.formatAmount("-2.22","TEST").replace(/\s/g,""),"-T$2.2200");
  assert.equal(ui.formatAmount("0","USD").replace(/\s/g,""),"US$0.00");
  assert.equal(ui.formatAmount("0.00000001","BTC").replace(/\s/g,""),"₿0.00000001");
  assert.equal(ui.formatAmount("0.00000001","UNLISTED"),"UNLISTED 0.00000001");
  fetch.mock.mockImplementation(async () => Response.error());
  await ui.refreshCurrencies();
  assert.equal(ui.formatAmount("3.4567","USD"),"USD 3.4567");
  assert.equal(ui.currencyLabel("TEST"),"TEST");
  fetch.mock.mockImplementation(async () => Response.json({symbols:true,currencies:{TEST:{symbol:"NEW",decimals:1}}}));
  await ui.refreshCurrencies();
  assert.equal(ui.formatAmount("1.234","TEST").replace(/\s/g,""),"NEW1.2");
});

test("budget and subscription displays share custom metadata", async t => {
  t.mock.method(globalThis,"fetch",async () => Response.json({symbols:false,currencies}));
  const {money} = await import("../src/main/resources/static/budget-chart.js");
  const {paymentStatus} = await import("../src/main/resources/static/subscription-format.js");
  assert.equal(money("2.34567","TEST"),"TEST 2.3457");
  assert.equal(paymentStatus({currency_code:"USD",paid_dates:[
    {date:"2025-01-01",amount:"2.5"}, {date:"2025-01-02",amount:"2.5",currency_code:"JPY"}
  ]},"2025-01"),"Paid · USD 2.50, JPY 3");
});

test("eight decimal places survive CSV preview and importer export", async () => {
  const {preview, parseCsv} = await import("../src/main/resources/static/bank-csv.js");
  const {importFiles} = await import("../src/main/resources/static/reconciliation-export.js");
  const {rows} = preview(parseCsv("Date,Description,Amount\n2025-01-01,Shop,-0.00000001"),
    {date:0,description:1,amount:2}, {start:"2025-01-01",end:"2025-01-31",format:"YMD",currency:"BTC"});
  rows[0].opposing = {name:"Shop"};
  const files = importFiles(rows, {id:"101",name:"Checking",currency:"BTC"});
  assert.deepEqual(parseCsv(files.csv)[1].fields.slice(3,5), ["-0.00000001","BTC"]);
});
