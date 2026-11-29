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
  panel.append(editor);
}

if (display) {
  try {
    const me = await api("/api/me");
    if (me.roleId === 1) addOverrideEditor();
  } catch (error) {
    status.textContent = error.message;
  }
}
