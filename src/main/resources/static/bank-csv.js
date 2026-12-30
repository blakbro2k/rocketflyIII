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

function dateReader(format) {
  const presets = {YMD:"YYYY-MM-DD", MDY:"M/D/YYYY", DMY:"D/M/YYYY"};
  const pattern = presets[format] || String(format || "").trim().toUpperCase();
  const tokens = pattern.match(/YYYY|MM?|DD?|[-/. ]/g) || [];
  const fields = tokens.filter(t => /^[YMD]/.test(t));
  if (tokens.join("") !== pattern || fields.length !== 3 ||
      new Set(fields.map(t => t[0])).size !== 3 || pattern.length > 12 ||
      (tokens.length === 3 && fields.some(t => t.length === 1))) {
    throw Error("Use a numeric date pattern such as DD.MM.YYYY or YYYYMMDD.");
  }
  const expression = new RegExp("^" + tokens.map(t => {
    if (t === "YYYY") return "([0-9]{4})";
    if (/^[MD]/.test(t)) return t.length === 2 ? "([0-9]{2})" : "([0-9]{1,2})";
    return t === "." ? "[.]" : t;
  }).join("") + "$");
  return value => {
    const parts = expression.exec(value);
    if (!parts) throw Error("Date does not match the selected format");
    const [y,m,d] = ["Y","M","D"].map(initial => parts[1 + fields.findIndex(t=>t[0] === initial)]);
  const iso = [y,m.padStart(2,"0"),d.padStart(2,"0")].join("-");
  const parsed = new Date(iso + "T00:00:00Z");
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0,10) !== iso) throw Error("Invalid calendar date");
  return iso;
  };
}

const unit = 100000000n;
export function amount(raw) {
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
  const readDate = dateReader(audit.format);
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
      try { row[key] = readDate(get(key)); }
      catch { row.problems.push(key === "date" ? "Invalid transaction date" : "Invalid posting date"); }
    }
    // A mapped posting date determines which statement period includes this movement.
    if (row.posted) {
      row.transactionDate = row.date;
      row.date = row.posted;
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
    if (currency && audit.currency && currency !== audit.currency) {
      row.foreignCurrency = currency;
      if (!/^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(currency)) row.problems.push("Invalid currency");
    }
    if (currency && !audit.currency) row.problems.push("Unknown account currency");
    const number = get("account").replace(/[ -]/g,"");
    const expected = (audit.number || "").replace(/[ -]/g,"");
    if (/^\d+$/.test(number) && /^\d+$/.test(expected) && number.length === expected.length && number !== expected)
      row.problems.push("Account mismatch");
    if (row.problems.length || row.outside) continue;
    if (!row.foreignCurrency) {
      eligible++;
      if (row.amount > 0n) incoming += row.amount; else outgoing -= row.amount;
    }
    const key = JSON.stringify([row.date,row.transactionDate,row.description,row.foreignCurrency,String(row.amount)]);
    const prior = seen.get(key);
    if (prior) {
      prior.repeat = row.repeat = true;
      prior.repeatGroup = row.repeatGroup = prior.line;
    } else seen.set(key,row);
  }
  return {rows, incoming, outgoing, eligible, inRange};
}

export const errorExplanations = {
  "Column mismatch": "The number of fields differs from the CSV header.",
  "Missing description": "The mapped description field is empty.",
  "Invalid currency": "Check the currency code in this row.",
  "Unknown account currency": "The selected account has no currency available for comparison.",
  "Account mismatch": "The statement account number differs from the selected account number.",
  "Invalid transaction date": "The transaction date must match the selected format and be a valid calendar date.",
  "Invalid posting date": "The posting date must match the selected format and be a valid calendar date.",
  "Invalid amount": "The amount must be numeric. Use a decimal point for fractional amounts.",
  "Invalid debit and credit": "Provide a debit or a credit. Use nonnegative values and leave the other field blank or zero."
};

// Only trust a running balance when the dates and every signed movement agree.
export function closingCandidate(records, rows, column) {
  if (column == null) return null;
  try {
    const points = rows.map((row, i) => ({...row, balance:records[i+1].fields[column]}))
      .filter(row => !row.outside).map(row => ({...row, balance:amount(row.balance.trim())}));
    if (points.length < 2 || points.some(row => row.foreignCurrency || row.problems.length)) return null;
    const consistent = list => list.every((row,i) => !i ||
      (row.date >= list[i-1].date && list[i-1].balance + row.amount === row.balance));
    const reverse = [...points].reverse();
    const forwardOk = consistent(points), reverseOk = consistent(reverse);
    if (!forwardOk && !reverseOk) return null;
    if (forwardOk && reverseOk && points[0].balance !== points.at(-1).balance) return null;
    const last = (forwardOk ? points : reverse).at(-1);
    return {date:last.date, value:displayMoney(last.balance)};
  } catch { return null; }
}

// Compare the same complete set of rows so a date cannot win by excluding activity.
export function recommendDate(records,map,audit) {
  if (records.length < 2) return null;
  const priority = ["posting date","posted date","post date","transaction date","date","effective date","authorization date"];
  const reserved = new Set(Object.entries(map).filter(([role]) => !["posted","date"].includes(role)).map(([,i]) => i));
  const dates = records[0].fields.map((header,index) => {
    const name = header.trim().toLowerCase().replace(/[_-]+/g," ");
    const rank = priority.indexOf(name);
    return {index,header:header.trim(),rank:rank < 0 ? priority.length : rank,known:rank >= 0};
  }).filter(d => !reserved.has(d.index) && (d.known || d.index === map.date || d.index === map.posted ||
    /\bdate\b/i.test(d.header))).sort((a,b) => a.rank-b.rank);
  if (!dates.length || dates.length > 12) return null;
  if (map.balance == null || !audit.format || records.length < 3 ||
      map.description == null || (map.amount == null && (map.debit == null || map.credit == null))) {
    return dates[0].known && dates[0].index !== map.date ? {...dates[0],verified:false} : null;
  }
  const valid = [];
  for (const candidate of dates) {
    try {
      const {rows} = preview(records,{...map,date:candidate.index,posted:undefined},
        {...audit,start:"0001-01-01",end:"9999-12-31"});
      if (closingCandidate(records,rows,map.balance)) valid.push(candidate);
    } catch {
      // The normal preview handles invalid formats and incomplete mappings.
    }
  }
  const best = valid.find(d => d.index === (map.posted ?? map.date)) || valid[0];
  return best ? {...best,verified:true} : null;
}
