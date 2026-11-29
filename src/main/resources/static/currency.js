import { api } from "./access-ui.js";

export const display = await api("/api/me/currency-display").catch(() => null);

function parts(value, currency, options) {
  const code = currency.toUpperCase();
  const format = new Intl.NumberFormat(undefined, {
    style: "currency", currency: code, currencyDisplay: display?.symbols ? "symbol" : "code", ...options
  });
  return format.formatToParts(value).map(part =>
    part.type === "currency" && display?.symbols
      ? { ...part, value: display.overrides[code] ?? part.value }
      : part);
}

export function currencyLabel(currency) {
  return parts(0, currency).find(part => part.type === "currency").value;
}

export function formatAmount(value, currency, options) {
  return parts(value, currency, options).map(part => part.value).join("");
}
