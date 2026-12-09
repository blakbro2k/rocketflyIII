// Source line numbers refer to the original file, including quoted multiline fields.
export function parseCsv(text, delimiter = ",") {
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const records = [];
  let fields = [], field = "", quoted = false, closed = false, line = 1, first = 1;
  function finish() {
    if (fields.length || field.trim() || closed) records.push({line: first, fields: [...fields, field]});
    if (records.length > 10001) throw Error("Choose a file with 10,000 or fewer transaction rows.");
    fields = []; field = ""; closed = false;
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else { field += ch; if (ch === "\n") line++; }
    } else if (ch === delimiter) {
      fields.push(field); field = ""; closed = false;
    } else if (ch === "\n") {
      finish(); first = ++line;
    } else if (ch === '"' && !field && !closed) {
      quoted = true;
    } else if (closed || ch === '"') {
      throw Error("Unexpected quote or text on line " + line + ".");
    } else field += ch;
  }
  if (quoted) throw Error("Unclosed quote starting on source line " + first + ".");
  finish();
  if (!records.length || records[0].fields.length < 2) throw Error("Check the delimiter and column headers.");
  return records;
}

function date(value, format) {
  let parts = format === "YMD" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    : /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (!parts) throw Error("Date does not match the selected format");
  const [y,m,d] = format === "YMD" ? parts.slice(1) :
    [parts[3], parts[format === "MDY" ? 1 : 2], parts[format === "MDY" ? 2 : 1]];
  const iso = [y,m.padStart(2,"0"),d.padStart(2,"0")].join("-");
  const parsed = new Date(iso + "T00:00:00Z");
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0,10) !== iso) throw Error("Invalid calendar date");
  return iso;
}

const unit = 100000000n;
function amount(raw) {
  const match = /^([+-]?)(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,8}))?$/.exec(raw);
  if (!match || raw.length > 48) throw Error("Invalid amount (use a decimal point)");
  return (match[1] === "-" ? -1n : 1n) *
    (BigInt(match[2].replaceAll(",","")) * unit + BigInt((match[3] || "").padEnd(8,"0")));
}
export function displayMoney(value) {
  const abs = value < 0n ? -value : value;
  const decimals = (abs % unit).toString().padStart(8,"0").replace(/0+$/, "").padEnd(2,"0");
  return (value < 0n ? "-" : "") + String(abs / unit) + "." + decimals;
}

export function preview(records, map, audit) {
  const signed = map.amount != null;
  if (map.date == null) throw Error("Choose a column for Transaction date.");
  if (map.description == null) throw Error("Choose a column for Description.");
  if (signed ? map.debit != null || map.credit != null : map.debit == null || map.credit == null)
    throw Error("Map either Amount or both Debit and Credit.");
  const columns = Object.values(map).filter(v => v != null);
  if (new Set(columns).size !== columns.length) throw Error("Map each column only once.");
  const rows = [], seen = new Map();
  let incoming = 0n, outgoing = 0n, eligible = 0, inRange = 0;
  for (const record of records.slice(1)) {
    const get = key => (record.fields[map[key]] || "").trim();
    const row = {line:record.line, description:record.fields[map.description] || "", problems:[], outside:false};
    rows.push(row);
    if (record.fields.length !== records[0].fields.length) row.problems.push("Column mismatch");
    if (!row.description.trim()) row.problems.push("Missing description");
    for (const key of ["date","posted"]) {
      if (key === "posted" && !get(key)) continue;
      try { row[key] = date(get(key), audit.format); }
      catch { row.problems.push(key === "date" ? "Invalid transaction date" : "Invalid posting date"); }
    }
    if (row.date) {
      row.outside = row.date < audit.start || row.date > audit.end;
      if (!row.outside) inRange++;
    }
    try {
      if (signed) row.amount = amount(get("amount")) * (audit.reverse ? -1n : 1n);
      else {
        const debit = get("debit"), credit = get("credit");
        const out = debit ? amount(debit) : 0n, inc = credit ? amount(credit) : 0n;
        if ((!debit && !credit) || (inc && out) || inc < 0n || out < 0n) throw Error("Invalid debit and credit");
        row.amount = inc - out;
      }
    } catch (e) { row.problems.push(e.message === "Invalid debit and credit" ? e.message : "Invalid amount"); }
    const currency = get("currency").toUpperCase();
    if (currency && audit.currency && currency !== audit.currency) row.problems.push("Currency mismatch");
    if (currency && !audit.currency) row.problems.push("Unknown account currency");
    const number = get("account").replace(/[ -]/g,"");
    const expected = (audit.number || "").replace(/[ -]/g,"");
    if (/^\d+$/.test(number) && /^\d+$/.test(expected) && number.length === expected.length && number !== expected)
      row.problems.push("Account mismatch");
    if (row.problems.length || row.outside) continue;
    eligible++;
    if (row.amount > 0n) incoming += row.amount; else outgoing -= row.amount;
    const key = JSON.stringify([row.date,row.posted,row.description,String(row.amount)]);
    const prior = seen.get(key);
    if (prior) prior.repeat = row.repeat = true; else seen.set(key,row);
  }
  return {rows, incoming, outgoing, eligible, inRange};
}

export const errorExplanations = {
  "Column mismatch": "The number of fields differs from the CSV header.",
  "Missing description": "The mapped description field is empty.",
  "Currency mismatch": "The posted currency differs from the selected account’s currency.",
  "Unknown account currency": "The selected account has no currency available for comparison.",
  "Account mismatch": "The statement account number differs from the selected account number.",
  "Invalid transaction date": "The transaction date must match the selected format and be a valid calendar date.",
  "Invalid posting date": "The posting date must match the selected format and be a valid calendar date.",
  "Invalid amount": "The amount must be numeric. Use a decimal point for fractional amounts.",
  "Invalid debit and credit": "Provide a debit or a credit. Use nonnegative values and leave the other field blank or zero."
};
