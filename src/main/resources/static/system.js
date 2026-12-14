import { managePassword } from "./profile-password.js";
import { api } from "./access-ui.js";
import { display } from "./currency.js";

const panel = document.querySelector("#currency-settings");
const status = document.createElement("p");
status.setAttribute("role", "status");
panel.append(status);
if (!display) status.textContent = "Currency settings could not be loaded.";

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

if (display) addOverrideEditor();


async function loadAccounts() {
  const me = await api("/api/me");
  if (me.roleId !== 1) return;
  const accounts = document.querySelector("#system-accounts");
  const picker = document.querySelector("#reset-account");
  const editor = document.querySelector("#reset-editor");
  const profiles = await api("/api/admin/profiles");
  for (const user of profiles) {
    const reason = user.username === me.username ? "use Accounts → Password"
      : user.rootAdmin ? "protected administrator" : !user.active ? "inactive" : "";
    const choice = new Option(user.username + (reason ? " · " + reason : ""), user.username);
    choice.disabled = Boolean(reason);
    picker.add(choice);
  }
  picker.value = "";
  picker.onchange = () => {
    editor.replaceChildren();
    if (picker.value && !picker.selectedOptions[0].disabled) {
      editor.append(managePassword(picker.value, { resetOnly: true }));
    }
  };
  accounts.ontoggle = () => {
    if (!accounts.open) {
      picker.value = "";
      editor.replaceChildren();
    }
  };
  accounts.hidden = false;
}

loadAccounts().catch(() => { status.textContent = "Could not load profiles. Reload to try again."; });
