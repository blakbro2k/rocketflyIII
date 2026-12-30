import { api } from "./access-ui.js";

const token = location.hash.slice(1);
const feedback = document.querySelector("#feedback");
const requestForm = document.querySelector("#request");
// Pasting the email link into the request tab changes only the fragment.
// Run the same initialization and fragment cleanup as a newly opened link.
if (requestForm) window.addEventListener("hashchange", () => {
  if (location.hash) location.reload();
});

function unavailable() {
  requestForm.hidden = true;
  feedback.textContent = "Please contact your administrator.";
}

if (token && document.querySelector("#reset")) {
  history.replaceState(null, "", location.pathname);
  document.querySelector("h1").textContent = "Reset password";
  document.querySelector("#request").hidden = true;
  document.querySelector("#reset").hidden = false;
} else if (requestForm) {
  try {
    if (await api("/api/recovery/available")) requestForm.hidden = false;
    else unavailable();
  } catch {
    unavailable();
  }
}

for (const form of document.forms) {
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    const values = Object.fromEntries(new FormData(form));
    button.disabled = true;
    try {
      if (form.id === "request") {
        try {
          await api("/api/recovery/request", "POST", {username:values.username});
        } catch {
          unavailable();
          return;
        }
        feedback.textContent = "If recovery is configured for this profile, check your email for a link valid for 15 minutes. If it does not arrive, please contact your administrator.";
        form.reset();
        return;
      }
      if (values.password !== values.confirm) throw Error("Passwords must match.");
      if (new TextEncoder().encode(values.password).length > 72) throw Error("Use at most 72 UTF-8 bytes.");
      if (form.id === "reset") {
        await api("/api/recovery/finish", "POST", {token, password:values.password});
      } else {
        await api("/api/me/password", "POST", {current:values.current, password:values.password});
      }
      form.reset();
      location.replace("/login");
    } catch (error) {
      feedback.textContent = form.id === "reset" && error.message.startsWith("Check the values")
        ? "The link is invalid or expired. Request another link." : error.message;
    } finally {
      button.disabled = false;
    }
  };
}
