import { displayMoney } from "./bank-csv.js";
import { isLiability } from "./opposing-accounts.js";

const columns = [
  ["Source line", "_ignore"], ["Date", "date_transaction"], ["Description", "description"],
  ["Signed amount", "amount"], ["Currency", "currency-code"], ["Account", "account-name"],
  ["Opposing account", "opposing-name"]
];

export function exportSelection(rows, results) {
  const eligible = [];
  let held = 0;
  for (const row of rows) {
    if (row.outside || row.problems.length || results.get(row.line) !== "No Firefly match found") continue;
    if (row.repeat) held++;
    else eligible.push(row);
  }
  return {eligible, held};
}

function csvLine(values) {
  return values.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(",");
}

export function repeatGroups(rows, results) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.repeat || row.outside || row.problems.length) continue;
    if (!groups.has(row.repeatGroup)) groups.set(row.repeatGroup, {rows:[], missing:[]});
    const group = groups.get(row.repeatGroup);
    group.rows.push(row);
    if (results.get(row.line) === "No Firefly match found") group.missing.push(row);
  }
  return [...groups.values()].filter(group => group.missing.length);
}

// Only a new ledger comparison can advance the stage. Downloading or
// deselecting rows provides no evidence that Firefly recorded them.
export function importStage(rows, results) {
  const {eligible, held} = exportSelection(rows, results);
  const groups = held && !eligible.length ? repeatGroups(rows, results) : [];
  return {eligible, held, groups};
}

export function defaultOpposing(account, outgoing) {
  const suffix = (outgoing ? " Expenses" : " Revenue") + " (#" + account.id + ")";
  return Array.from(account.name.trim()).slice(0, 255 - suffix.length).join("") + suffix;
}

export function importFiles(rows, account, verified = false, tag = "", mapped = true) {
  if (rows.some(row => Boolean(row.repeat) !== verified || row.outside || row.problems.length))
    throw Error("Keep standard and verified repeat files separate.");
  const id = Number(account.id);
  if (!rows.length || !Number.isSafeInteger(id) || id <= 0) throw Error("Select missing rows and a valid account.");
  // Importer 2.3.8 treats asset -> liability as withdrawal and liability -> asset
  // as deposit. A positive amount on the latter can discard the mapped source ID.
  // For these pairs, export the actual source first, with an outgoing amount.
  const crossLiability = opposing => (isLiability(account.type) && opposing?.type?.toLowerCase() === "asset")
    || ((account.type || "asset").toLowerCase() === "asset" && isLiability(opposing?.type));
  const sourceIds = mapped && rows.some(row => crossLiability(row.opposing));
  const fields = columns.map(field => sourceIds && field[1] === "account-name"
    ? ["Account ID", "account-id"] : field);
  if (tag) fields.push(["Audit tag", "tags-comma"]);
  const opposingColumn = fields.findIndex(([,role])=>role === "opposing-name");
  const mappings = new Map();
  const lines = [csvLine(fields.map(([name]) => name))];
  for (const row of rows) {
    const opposing = mapped ? row.opposing : {name:defaultOpposing(account, row.amount < 0n)};
    if (!opposing?.name?.trim()) throw Error("Resolve the opposing account for line " + row.line + ".");
    let target = opposing.id == null ? null : Number(opposing.id);
    if (target != null && (!Number.isSafeInteger(target) || target <= 0 || target === id))
      throw Error("Invalid opposing account ID.");
    let source = sourceIds ? id : account.name;
    let opposingName = opposing.name, amount = row.amount;
    if (sourceIds && crossLiability(opposing)) {
      if (target == null) throw Error("Choose an existing account for the liability transfer.");
      if (amount > 0n) {
        source = target;
        opposingName = account.name;
        target = id;
        amount = -amount;
      }
    }
    if (mappings.has(opposingName) && mappings.get(opposingName) !== target)
      throw Error("Conflicting account IDs for the same name.");
    mappings.set(opposingName,target);
    lines.push(csvLine([row.line, row.date, row.description, displayMoney(amount),
      account.currency, source, opposingName, ...(tag ? [tag] : [])]));
  }
  const existing = [...mappings].filter(([,id])=>id != null);
  const config = {
    version:3, flow:"file", content_type:"csv", conversion:false, date:"Y-m-d",
    default_account:id, delimiter:"comma", headers:true, rules:true, webhooks:false,
    skip_form:false, add_import_tag:true, roles:fields.map(([,role]) => role),
    do_mapping:fields.map((_,i) => i === opposingColumn && existing.length > 0),
    mapping:existing.length ? {[opposingColumn]:Object.fromEntries(existing)} : [],
    duplicate_detection_method:verified ? "none" : "classic",
    ignore_duplicate_lines:!verified, ignore_duplicate_transactions:!verified,
    unique_column_index:0, unique_column_type:""
  };
  return {csv:lines.join("\r\n") + "\r\n", json:JSON.stringify(config, null, 2) + "\n"};
}

// One in-memory receipt per active CSV preview. A different stage invalidates it.
// Include unselected outstanding lines too, so a partial import always forces review.
export function batchScope(stage, results, account, params, tag) {
  const standard = stage.eligible.length > 0;
  if (!standard && !stage.groups.length) return null;
  const outstanding = standard ? stage.eligible.map(row => row.line) :
    stage.groups.map(group => group.rows.map(row => [row.line, results.get(row.line)]));
  return JSON.stringify([account.id, account.name, account.currency, params.toString(), tag, standard, outstanding]);
}

export function resumeBatch(receipt, scope, rows, account, verified, tag, mapped = true) {
  if (!receipt || !scope || receipt.scope !== scope) return null;
  const selected = rows.filter(row => receipt.lines.has(row.line));
  if (!selected.length || selected.length !== receipt.lines.size) return null;
  if (mapped && selected.some(row=>!row.opposing)) return null;
  const files = importFiles(selected, account, verified, tag, mapped);
  return files.csv === receipt.csv && files.json === receipt.json ? receipt : null;
}

export function recordDownload(previous, scope, rows, files, ext) {
  const unchanged = previous && previous.scope === scope && previous.csv === files.csv && previous.json === files.json;
  const downloaded = new Set(unchanged ? previous.downloaded : []);
  downloaded.add(ext);
  return {scope, verified:Boolean(rows[0].repeat), lines:new Set(rows.map(row => row.line)), ...files, downloaded};
}
