import { currentMonth } from "./budget-chart.js";

const drawer = document.querySelector("#settings");
export const monthPicker = drawer.querySelector("input");
const url = new URL(location.href);
let saved;
try { saved = sessionStorage.getItem("budget-month"); } catch {}
const month = url.searchParams.get("month") || saved;
monthPicker.value = month || currentMonth();
if (!monthPicker.value) monthPicker.value = currentMonth();
document.querySelector("#open-settings").onclick = () => drawer.showModal();
drawer.querySelector("button").onclick = () => drawer.close();
monthPicker.addEventListener("change", () => {
  if (!monthPicker.value) monthPicker.value = currentMonth();
  try { sessionStorage.setItem("budget-month", monthPicker.value); } catch {}
  url.searchParams.set("month", monthPicker.value);
  location.replace(url);
});

import { api } from "./access-ui.js";
import { display } from "./currency.js";

const label = document.createElement("label");
const toggle = document.createElement("input");
toggle.type = "checkbox";
toggle.checked = display?.symbols ?? false;
toggle.disabled = !display;
label.append(toggle, " Display currency symbols");
drawer.append(label);
const status = document.createElement("p");
status.setAttribute("role", "status");
drawer.append(status);
if (!display) status.textContent = "Currency settings could not be loaded.";
toggle.onchange = async () => {
  toggle.disabled = true;
  try {
    await api("/api/me/currency-display", "PUT", { symbols: toggle.checked });
    location.reload();
  } catch (error) {
    toggle.checked = display.symbols;
    toggle.disabled = false;
    status.textContent = error.message;
  }
};

function addOverrideEditor() {
  const editor = document.createElement("details");
  editor.innerHTML = `<summary>Currency symbol overrides</summary>
    <form><p>Overrides apply to all profiles using symbols. Leave the symbol blank to restore the locale default.</p>
    <label>Currency code <input name="code" required maxlength="3" pattern="[A-Za-z]{3}" placeholder="USD"></label>
    <label>Symbol <input name="symbol" maxlength="16" placeholder="$"></label>
    <button>Save override</button></form>`;
  const form = editor.querySelector("form");
  const { code, symbol } = form.elements;
  code.oninput = () => { symbol.value = display.overrides[code.value.toUpperCase()] ?? ""; };
  form.onsubmit = async event => {
    event.preventDefault();
    try {
      await api("/api/admin/currency-symbols/" + code.value.toUpperCase(), "PUT", { symbol: symbol.value });
      location.reload();
    } catch (error) { status.textContent = error.message; }
  };
  drawer.append(editor);
}

const links = document.createElement("nav");
const profiles = document.createElement("a");
profiles.href = "/profiles.html";
profiles.textContent = "Profiles";
links.append(profiles);
drawer.append(links);
api("/api/me").then(me => {
  if (me.roleId === 1) {
    if (display) addOverrideEditor();
    const roles = document.createElement("a");
    roles.href = "/roles.html";
    roles.textContent = "Roles";
    links.append(roles);
  }
  const logout = document.createElement("a");
  logout.href = "/logout";
  logout.textContent = "Sign out";
  links.append(logout);
}).catch(() => {});
