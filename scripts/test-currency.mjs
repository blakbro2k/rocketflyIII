import test from "node:test";
import assert from "node:assert/strict";

test("currency display preserves precision and respects account preferences", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({
    symbols: true, overrides: { USD: "US$" }
  }));
  const ui = await import("../src/main/resources/static/currency.js?symbols");
  assert.equal(ui.currencyLabel("usd"), "US$");
  assert.equal(ui.formatAmount(-12.34, "USD"), new Intl.NumberFormat(undefined,
    {style:"currency", currency:"USD"}).format(-12.34).replace(uiSymbol(), "US$"));
  function uiSymbol() {
    return new Intl.NumberFormat(undefined, {style:"currency", currency:"USD"})
      .formatToParts(0).find(p => p.type === "currency").value;
  }
  fetch.mock.mockImplementation(async () => Response.error());
  const fallback = await import("../src/main/resources/static/currency.js?fallback");
  for (const [code, value, digits] of [["JPY", 10, 0], ["USD", 12.34, 2], ["KWD", 12.345, 3]]) {
    assert.equal(fallback.currencyLabel(code), code);
    assert.equal(fallback.formatAmount(value, code), new Intl.NumberFormat(undefined, {
      style:"currency", currency:code, currencyDisplay:"code",
      minimumFractionDigits:digits, maximumFractionDigits:digits
    }).format(value));
  }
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

test.todo("#69 use refreshed Firefly symbols and precision for custom and mixed currencies");
