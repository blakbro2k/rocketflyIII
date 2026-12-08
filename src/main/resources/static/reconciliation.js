import { api } from "./access-ui.js";
import { monthPicker } from "./settings.js";

const form = document.querySelector("#audit");
const account = document.querySelector("#account");
const start = document.querySelector("#start");
const end = document.querySelector("#end");
const next = document.querySelector("#continue");
const upload = document.querySelector("#upload");
const status = document.querySelector("#status");
const csv = document.querySelector("#csv");
const [year, month] = monthPicker.value.split("-").map(Number);
start.value = monthPicker.value + "-01";
end.value = monthPicker.value + "-" + new Date(year, month, 0).getDate();
end.min = start.value;

let revision = 0;
form.addEventListener("input", () => {
  revision++;
  end.min = start.value;
  upload.hidden = true;
  csv.value = "";
  status.textContent = "";
  next.disabled = !account.options.length;
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  const current = ++revision;
  next.disabled = true;
  upload.hidden = true;
  csv.value = "";
  status.textContent = "Checking account and dates…";
  try {
    const dates = new URLSearchParams({start: start.value, end: end.value});
    const audit = await api("/api/accounts/" + encodeURIComponent(account.value) + "/reconciliation?" + dates);
    if (current !== revision) return;
    status.textContent = account.selectedOptions[0].text + " · " + audit.start + " through " + audit.end;
    upload.hidden = false;
    document.querySelector("#upload-heading").focus();
  } catch (error) {
    if (current === revision) status.textContent = error.message;
  } finally {
    if (current === revision) next.disabled = false;
  }
});

try {
  if (!await api("/api/me/reconciliation")) throw new Error("Access denied.");
  const groups = await Promise.all(["asset", "liability"].map(type => api("/api/accounts?type=" + type)));
  for (const item of groups.flat()) account.add(new Option(item.attributes.name, item.id));
  next.disabled = !account.options.length;
  if (next.disabled) status.textContent = "No accessible asset or liability accounts.";
} catch (error) {
  status.textContent = error.message;
}
