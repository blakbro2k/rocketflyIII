import { api } from "./access-ui.js";
import { display } from "./currency.js";

const panel = document.querySelector("#currency-settings");
const label = document.createElement("label");
const toggle = document.createElement("input");
toggle.type = "checkbox";
toggle.checked = display?.symbols ?? false;
toggle.disabled = !display;
label.append(toggle, " Display currency symbols");
panel.append(label);
const status = document.createElement("p");
status.setAttribute("role", "status");
panel.append(status);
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
