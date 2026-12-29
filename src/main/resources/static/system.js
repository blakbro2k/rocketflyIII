import { managePassword } from "./profile-password.js";
import { api } from "./access-ui.js";

const status = document.querySelector("#system-status");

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
