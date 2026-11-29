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
const links = document.createElement("nav");
function link(title, path) {
  const anchor = document.createElement("a");
  anchor.textContent = title;
  anchor.href = path;
  return anchor;
}
const signOut = link("Sign out", "/logout");
links.append(link("Display", "/display.html"), signOut);
drawer.append(links);
api("/api/me").then(me => {
  if (me.roleId === 1) signOut.before(
    link("Profiles", "/profiles.html"), link("Roles", "/roles.html"), link("System", "/system.html")
  );
}).catch(() => {});
