import { refreshCurrencies } from "./currency.js";
import { amount, dateLabel, paymentStatus, repeats } from "./subscription-format.js";
import { monthPicker } from "./settings.js";
import { navigationLink } from "./navigation.js";

const subscriptionTable = document.querySelector("#subscription-table");
const subscriptionStatus = document.querySelector("#subscription-status");
const subscriptionRefresh = document.querySelector("#subscription-refresh");

async function loadSubscriptions(event) {
  if (event) await refreshCurrencies();
  subscriptionRefresh.disabled = true;
  subscriptionTable.hidden = true;
  subscriptionTable.tBodies[0].replaceChildren();
  subscriptionStatus.textContent = "Loading subscriptions from Firefly III…";
  try {
    const response = await fetch("/api/subscriptions?month=" + monthPicker.value, { cache: "no-store" });
    if (response.status === 403) { subscriptionTable.closest("section").hidden = true; return; }
    if (!response.ok) throw new Error("Subscription request failed");
    const subscriptions = await response.json();
    if (!Array.isArray(subscriptions)) throw new Error("Invalid subscription list");

    const rows = document.createElement("tbody");
    for (const { id, attributes } of subscriptions) {
      if (typeof attributes.name !== "string") {
        throw new Error("Invalid subscription");
      }
      const row = rows.insertRow();
      row.className = "nav-table-row";
      const link = navigationLink(attributes.name, "subscription.html?" + new URLSearchParams({ id, month: monthPicker.value }), "nav-link nav-row-link");
      row.insertCell().append(link);
      const price = amount(attributes.amount_avg, attributes.currency_code);
      row.insertCell().textContent = price !== "—" && Number(attributes.amount_min) !== Number(attributes.amount_max) ? "≈ " + price : price;
      row.insertCell().textContent = paymentStatus(attributes, monthPicker.value);
      row.insertCell().textContent = dateLabel(attributes.next_expected_match);
      row.insertCell().textContent = repeats(attributes);
    }
    subscriptionTable.tBodies[0].replaceWith(rows);
    subscriptionTable.hidden = subscriptions.length === 0;
    subscriptionStatus.textContent = subscriptions.length
      ? subscriptions.length + (subscriptions.length === 1 ? " subscription" : " subscriptions")
        + (subscriptions.some(s => s.attributes.scoped) ? " from your authorized accounts. Amounts reflect linked payments." : " from Firefly III")
      : "No subscriptions available for this profile.";
  } catch {
    subscriptionStatus.textContent = "Couldn’t load subscriptions from Firefly III. Select Refresh to try again.";
  } finally {
    subscriptionRefresh.disabled = false;
  }
}

subscriptionRefresh.addEventListener("click", loadSubscriptions);
loadSubscriptions();
