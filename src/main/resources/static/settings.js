import { currentMonth } from "./budget-chart.js";
import { navigationLink } from "./navigation.js";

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
const links = document.createElement("nav");
function link(title, path) {
  return navigationLink(title, path, "nav-link settings-link");
}
const signOut = document.createElement("form");
signOut.method = "post";
signOut.action = "/logout";
const submit = document.createElement("button");
submit.type = "submit";
submit.textContent = "Sign out";
const message = document.createElement("span");
message.setAttribute("role", "status");
signOut.append(submit, message);
signOut.onsubmit = async event => {
  event.preventDefault();
  submit.disabled = true;
  try {
    const csrf = await api("/api/csrf");
    const token = document.createElement("input");
    token.type = "hidden";
    token.name = csrf.parameter;
    token.value = csrf.token;
    signOut.append(token);
    signOut.submit();
  } catch (error) {
    submit.disabled = false;
    message.textContent = error.message;
  }
};
const accounts = document.createElement("details");
accounts.className = "personal-settings";
const summary = document.createElement("summary");
summary.className = "nav-link settings-link";
summary.textContent = "Accounts";
accounts.append(summary, link("Password", "/password.html"), link("Display", "/display.html"));
links.append(accounts, signOut);
drawer.append(links);
const version = document.createElement("footer");
version.className = "settings-version";
version.textContent = "Rocketfly III · Version unavailable";
drawer.append(version);
api("/version.json").then(build => {
  if (build?.version) version.textContent = `Rocketfly III v${build.version}`;
}).catch(() => {});
api("/api/me").then(me => {
  if (me.roleId === 1) signOut.before(
    link("Profiles", "/profiles.html"), link("Roles", "/roles.html"), link("System", "/system.html")
  );
}).catch(() => {});
