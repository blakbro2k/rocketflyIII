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
  if (map.date == null || map.description == null ||
      (signed ? map.debit != null || map.credit != null : map.debit == null || map.credit == null))
    throw Error("Map date, description, and either signed amount or both debit and credit.");
  const columns = Object.values(map).filter(v => v != null);
  if (new Set(columns).size !== columns.length) throw Error("Map each column only once.");
  const rows = [], seen = new Map();
  let incoming = 0n, outgoing = 0n, eligible = 0, inRange = 0;
  for (const record of records.slice(1)) {
    const get = key => (record.fields[map[key]] || "").trim();
    const row = {line:record.line, description:record.fields[map.description] || "", problems:[], outside:false};
    rows.push(row);
    if (record.fields.length !== records[0].fields.length) row.problems.push("Column count differs from header");
    if (!row.description.trim()) row.problems.push("Description is empty");
    for (const key of ["date","posted"]) {
      if (key === "posted" && !get(key)) continue;
      try { row[key] = date(get(key), audit.format); }
      catch (e) { row.problems.push((key === "date" ? "Transaction date" : "Posting date") + ": " + e.message); }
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
        if ((!debit && !credit) || (inc && out) || inc < 0n || out < 0n) throw Error("Check debit and credit values");
        row.amount = inc - out;
      }
    } catch (e) { row.problems.push("Amount: " + e.message); }
    const currency = get("currency").toUpperCase();
    if (currency && audit.currency && currency !== audit.currency) row.problems.push("Posted currency differs from account");
    if (currency && !audit.currency) row.problems.push("Account currency unavailable for comparison");
    const number = get("account").replace(/[ -]/g,"");
    const expected = (audit.number || "").replace(/[ -]/g,"");
    if (/^\d+$/.test(number) && /^\d+$/.test(expected) && number.length === expected.length && number !== expected)
      row.problems.push("Statement account number differs");
    if (row.problems.length || row.outside) continue;
    eligible++;
    if (row.amount > 0n) incoming += row.amount; else outgoing -= row.amount;
    const key = JSON.stringify([row.date,row.posted,row.description,String(row.amount)]);
    const prior = seen.get(key);
    if (prior) prior.repeat = row.repeat = true; else seen.set(key,row);
  }
  return {rows, incoming, outgoing, eligible, inRange};
}
