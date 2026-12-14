import { api } from "./access-ui.js";

export function managePassword(username, { resetOnly = false } = {}) {
  const panel = document.createElement("details");
  panel.innerHTML = `
    <summary>Manage password and recovery</summary>
    <form>
      <label>Action<select name="actionType">
        <option value="temporary">Generate temporary password</option>
        <option value="password">Set new password</option>
        <option value="email">Set or remove recovery email</option>
      </select></label>
      <label>Your administrator password<input type="password" name="current" autocomplete="current-password" required></label>
      <label>New password<input type="password" name="password" minlength="12" autocomplete="new-password" required></label>
      <label>Confirm password<input type="password" name="confirm" autocomplete="new-password" required></label>
      <label>Verified recovery address<input type="email" name="email" maxlength="254" autocomplete="off">
        <small>Confirm ownership before saving. Leave blank to remove email recovery.</small></label>
      <small>Saving signs this user out on all devices.</small>
      <button>Apply</button>
      <output role="status"></output>
    </form>`;
  const form = panel.querySelector("form");
  const fields = form.elements;
  const output = panel.querySelector("output");
  const submit = panel.querySelector("button");
  if (resetOnly) {
    const toggle = panel.querySelector("summary");
    toggle.textContent = "Reset password";
    toggle.className = "reset-toggle";
    fields.actionType.replaceChildren(new Option("Save password", "password", true, true));
    fields.actionType.parentElement.hidden = true;
    fields.password.parentElement.firstChild.textContent = "New password (at least 12 characters)";
  }
  function update() {
    output.textContent = "";
    for (const name of ["password", "confirm", "email"]) {
      const input = fields.namedItem(name);
      input.value = "";
      input.disabled = fields.actionType.value !== (name === "email" ? "email" : "password");
      input.parentElement.hidden = input.disabled;
    }
    submit.textContent = fields.actionType.selectedOptions[0].text + " for " + username;
  }
  fields.actionType.onchange = update;
  panel.ontoggle = () => {
    if (!panel.open) {
      form.reset();
      update();
    }
  };
  update();
  form.onsubmit = async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    output.textContent = "";
    if (values.password !== values.confirm) {
      output.textContent = "Passwords must match.";
      return;
    }
    submit.disabled = true;
    fields.actionType.disabled = true;
    try {
      const path = "/api/admin/profiles/" + encodeURIComponent(username) + "/" + values.actionType;
      const result = await api(path, "POST", {current:values.current, password:values.password, email:values.email});
      form.reset();
      update();
      if (panel.open) output.textContent = result?.password
        ? "Temporary password (30 minutes, change required at sign-in): " + result.password
        : "Updated " + username + ".";
    } catch (error) {
      output.textContent = error.message;
    } finally {
      fields.current.value = "";
      submit.disabled = false;
      fields.actionType.disabled = false;
    }
  };
  return panel;
}
