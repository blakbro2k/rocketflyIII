import { formatAmount } from "./currency.js";
import { monthPicker } from "./settings.js";
import { currentMonth, money } from "./budget-chart.js";

const id = new URLSearchParams(location.search).get("id");
const month = monthPicker.value;
const toggle = document.querySelector("#transfers");
const preference = "account-transfer-income:" + id;
const colors = ["#306682", "#437958", "#99533c", "#72609b", "#a77933", "#307b77"];
document.querySelector("main a").href = "/?month=" + month;
document.querySelector("#period").textContent = new Date(month + "-01T12:00:00")
  .toLocaleDateString(undefined, { month: "long", year: "numeric" });

function drawBalance(account) {
  const figure = document.querySelector("#balance");
  const caption = document.createElement("figcaption");
  caption.textContent = "Month-end balance · " + money(account.closingBalance, account.currency);
  const values = account.dailyBalances.map(Number);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const padding = (high - low) * .08 || 1;
  const min = low - padding;
  const max = high + padding;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  let labelWidth = 0;
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Daily balance for " + month + ", " + caption.textContent);
  const x = day => 105 + (day - 1) * 630 / (values.length - 1);
  const y = value => 173 - 150 * (value - min) / (max - min);
  function mark(tag, attributes, label) {
    const node = document.createElementNS(svg.namespaceURI, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (label != null) node.textContent = label;
    svg.append(node);
    return node;
  }
  for (let i = 0; i <= 4; i++) {
    const value = min + i * (max - min) / 4;
    const axisLabel = formatAmount(value, account.currency, {numberOnly:true});
    labelWidth = Math.max(labelWidth, axisLabel.length * 9);
    mark("line", { x1: 104, x2: 735, y1: y(value), y2: y(value), stroke: "#d7dfd8" });
    mark("text", { x: 98, y: y(value) + 4, "text-anchor": "end" },
      axisLabel);
  }
  const extra = Math.max(0, labelWidth - 98);
  svg.setAttribute("viewBox", `${-extra} 0 ${760 + extra} 206`);
  mark("polyline", { points: values.map((value, i) => x(i + 1) + "," + y(value)).join(" "),
    fill: "none", stroke: colors[0], "stroke-width": 2.5 });
  for (const day of [1, 7, 14, 21, values.length]) {
    mark("text", { x: x(day), y: 196, "text-anchor": "middle" }, day);
  }
  if (month === currentMonth()) {
    const pos = x(new Date().getDate());
    mark("line", { x1: pos, x2: pos, y1: 19, y2: 174, stroke: "#99533c", "stroke-dasharray": "4 3" });
    mark("text", { x: pos, y: 14, "text-anchor": "middle" }, "Today");
  }
  figure.append(caption, svg);
}

function breakdown(selector, rows, key, currency) {
  const target = document.querySelector(selector);
  target.replaceChildren();
  const sums = new Map();
  for (const row of rows) {
    const label = row[key] || (key === "budget" ? "No budget" : "Uncategorized");
    sums.set(label, (sums.get(label) || 0) + Math.abs(row.amount));
  }
  const entries = [...sums].filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1]);
  if (!entries.length) {
    target.textContent = "No activity this month.";
    return;
  }
  renderPie(target, entries, currency);
}

function renderPie(target, entries, currency, groupIncoming = false) {
  target.replaceChildren();
  const total = entries.reduce((sum, [, amount]) => sum + amount, 0);
  const legend = document.createElement("ul");
  const slices = [];
  let start = 0;
  entries.forEach(([label, amount], index) => {
    const color = colors[index] || "hsl(" + (index * 137.5 % 360) + " 42% 43%)";
    const end = total ? start + amount / total * 100 : 0;
    const sliceColor = groupIncoming && label === "Transfer (in)" ? colors[1] : color;
    slices.push(sliceColor + " " + start + "% " + end + "%");
    start = end;
    const item = document.createElement("li");
    item.style.setProperty("--slice", sliceColor);
    item.textContent = label + " · " + money(amount, currency);
    if (groupIncoming && label === "Transfer (in)") item.append(" (shown with Earned)");
    legend.append(item);
  });
  const pie = document.createElement("div");
  pie.className = "account-pie";
  pie.setAttribute("aria-hidden", "true");
  pie.style.background = total ? "conic-gradient(" + slices.join(",") + ")" : "#d7dfd8";
  target.append(pie, legend);
}

async function showAccount() {
  const status = document.querySelector("#status");
  try {
    if (!/^\d+$/.test(id)) throw new Error();
    const response = await fetch("/api/accounts/" + id + "/activity?month=" + month, { cache: "no-store" });
    if (!response.ok) throw new Error();
    const account = await response.json();
    document.querySelector("h1").textContent = account.name;
    document.title = account.name + " · Rocketfly III";
    drawBalance(account);
    const expenses = account.transactions.filter(row => row.type === "withdrawal" && row.amount < 0);
    breakdown("#expenses", expenses, "category", account.currency);
    breakdown("#budgets", expenses, "budget", account.currency);
    const deposits = account.transactions.filter(row => row.type === "deposit" && row.amount > 0);
    const transfers = account.transactions.filter(row => row.type === "transfer");
    const incoming = transfers.filter(row => row.amount > 0);
    const outgoing = transfers.filter(row => row.amount < 0);
    const total = rows => rows.reduce((sum, row) => sum + Number(row.amount), 0);
    const received = total(incoming);

    const activityTotals = [
      ["Spent", Math.abs(total(expenses))],
      ["Earned", total(deposits)],
      ["Transfer (in)", received],
      ["Transfer (out)", Math.abs(total(outgoing))]
    ];
    try { toggle.checked = sessionStorage.getItem(preference) === "true"; } catch {}
    function drawActivity() {
      renderPie(document.querySelector("#activity-pie"), activityTotals, account.currency, toggle.checked);
    }
    drawActivity();
    toggle.onchange = () => {
      try { sessionStorage.setItem(preference, String(toggle.checked)); } catch {}
      drawActivity();
    };
    const table = document.querySelector("#transactions");
    let previousDate;
    for (const row of account.transactions) {
      const tr = table.tBodies[0].insertRow();
      tr.classList.toggle("new-day", previousDate !== row.date);
      previousDate = row.date;
      const field = (name, value) => {
        const cell = tr.insertCell();
        cell.className = name;
        cell.textContent = value || "—";
        return cell;
      };
      field("activity-date",row.date);
      field("activity-description",row.description);
      field("activity-amount",money(row.amount, account.currency));
      const balance = field("activity-balance",money(row.balance, account.currency));
      if (row.balance != null && row.balance !== "") {
        const label = document.createElement("span");
        label.textContent = "Running balance ";
        balance.prepend(label);
      } else balance.classList.add("empty");
      if (!row.category) field("activity-category",null).classList.add("empty");
      else field("activity-category",row.category);
    }
    table.hidden = !account.transactions.length;
    if (table.hidden) document.querySelector("#transaction-status").textContent = "No transactions this month.";
    document.querySelector("#report").hidden = false;
    status.hidden = true;
  } catch {
    status.textContent = "Couldn’t load this account. Check the account link or refresh to try again.";
  }
}
showAccount();
