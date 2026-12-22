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
