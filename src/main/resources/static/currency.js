import { api } from "./access-ui.js";

export let display;
let pending;
const formats = new Map();

// Fetch on page load and explicit data refresh. Concurrent panels share the same request.
export function refreshCurrencies() {
  if (!pending) pending = api("/api/me/currency-display").catch(() => null).then(result => {
    display = result;
    pending = null;
    globalThis.document?.getElementById?.("currency-warning")?.remove();
    if (!result?.currencies || !Object.keys(result.currencies).length) warn();
  });
  return pending;
}

function warn() {
  if (!globalThis.document?.body || document.getElementById("currency-warning")) return;
  const message = document.createElement("p");
  message.id = "currency-warning";
  message.setAttribute("role", "status");
  message.textContent = "Some Firefly currency settings are unavailable. Affected amounts use codes and available precision. Refresh to retry.";
  document.body.insertBefore(message, document.querySelector("body > main") || null);
}

await refreshCurrencies();

function definition(code) {
  const item = display?.currencies?.[code];
  if (!Number.isInteger(item?.decimals) || item.decimals < 0 || item.decimals > 12) {
    warn();
    return null;
  }
  if (display.symbols && !item.symbol) warn();
  return item;
}

export function currencyLabel(currency) {
  const code = currency.toUpperCase();
  const item = definition(code);
  return (display?.symbols && item?.symbol) || code;
}

export function formatAmount(value, currency, {numberOnly = false} = {}) {
  if (value == null || value === "") return "—";
  const code = currency.toUpperCase();
  const item = definition(code);
  if (!item) return (numberOnly ? "" : code + " ") + String(value);
  const symbol = display.symbols && item.symbol;
  const key = item.decimals + (symbol && !numberOnly ? "symbol" : "number");
  if (!formats.has(key)) {
    // XXX supplies only the locale's symbol position. Custom codes never enter Intl's ISO validator.
    formats.set(key, new Intl.NumberFormat(undefined, {
      ...(symbol && !numberOnly ? {style:"currency", currency:"XXX"} : {}),
      minimumFractionDigits:item.decimals, maximumFractionDigits:item.decimals
    }));
  }
  const formatter = formats.get(key);
  // Intl accepts decimal strings directly. Do not coerce statement amounts to binary floats.
  if (numberOnly) return formatter.format(value);
  if (!symbol) return code + " " + formatter.format(value);
  return formatter.formatToParts(value).map(part => part.type === "currency" ? symbol : part.value).join("");
}
