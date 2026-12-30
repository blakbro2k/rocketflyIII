// Match exact identities first. Reserve competing candidates for manual review.
function decimal(text) {
  return text.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "").replace(/^-0$/, "0");
}
function identity(row) {
  return JSON.stringify([row.currency, decimal(row.amount), row.date, row.description.trim().replace(/\s+/g, " ").toLowerCase()]);
}
function groups(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const key = identity(row);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return grouped;
}
const dayNumber = date => Date.parse(date + "T00:00:00Z") / 86400000;
export function reconcile(bank, ledger, start, end, tolerance) {
  const result = matchCurrencies(bank,ledger,start,end,tolerance);
  // An importer may have retained the reference but posted in another currency.
  // Hold such rows for review without treating equal numbers as an exchange rate.
  const references = new Map();
  function key(row) {
    const id = (row.description || "").match(/ID:\s*([a-z0-9-]{8,64})\s*$/i);
    return id && JSON.stringify([id[1].toUpperCase(),row.date,row.amount.startsWith("-")]);
  }
  for (const entry of ledger) {
    const ref = key(entry);
    if (!ref) continue;
    if (!references.has(ref)) references.set(ref,[]);
    references.get(ref).push(entry);
  }
  const held = new Set();
  for (const row of bank) {
    if (result.results.get(row.line) !== "No Firefly match found") continue;
    const candidates = references.get(key(row))?.filter(e=>e.currency !== row.currency);
    if (!candidates?.length) continue;
    result.possibleLines.add(row.line);
    candidates.forEach(e=>held.add(e.journal));
    const examples = candidates.slice(0,5).map(e=>"Firefly #" + e.journal + " (" + e.currency + " " + e.amount + ")");
    result.results.set(row.line,"Possible match · Same transaction ID, different currency · " + examples.join(", ") +
      ". Check the posted amount before importing again.");
  }
  result.unmatched = result.unmatched.filter(e=>!held.has(e.journal));
  return result;
}
function matchCurrencies(bank, ledger, start, end, tolerance) {
  // A Firefly journal can describe both sides of one currency exchange.
  const codes = new Set(bank.map(row => row.currency));
  const alternates = ledger.filter(e => e.alternateAmount && codes.has(e.alternateCurrency))
    .map(e => ({...e,currency:e.alternateCurrency,amount:e.alternateAmount}));
  if (alternates.length) {
    const primary = matchRows(bank,ledger,start,end,tolerance);
    const secondary = matchRows(bank,alternates,start,end,tolerance);
    const claimed = new Set(primary.journals.values());
    const reserved = new Set();
    for (const row of bank) {
      const line = row.line;
      if (primary.journals.has(line) || primary.possibleLines.has(line)) continue;
      const journal = secondary.journals.get(line);
      if (journal && claimed.has(journal)) {
        primary.results.set(line,"Possible match · Firefly #" + journal);
        primary.possibleLines.add(line);
      } else if (journal || secondary.possibleLines.has(line)) {
        primary.results.set(line,secondary.results.get(line));
        if (journal) primary.journals.set(line,journal);
        else primary.possibleLines.add(line);
      }
    }
    const available = new Set(secondary.unmatched.map(e=>e.journal));
    for (const e of alternates) if (!available.has(e.journal)) reserved.add(e.journal);
    primary.unmatched = primary.unmatched.filter(e=>!reserved.has(e.journal));
    return primary;
  }
  return matchRows(bank,ledger,start,end,tolerance);
}
function matchRows(bank,ledger,start,end,tolerance) {
  const ledgerGroups = groups(ledger);
  // Some importers remove line breaks inside quoted CSV descriptions.
  // Prefer the ordinary match and keep the original row for export and verification.
  const bankGroups = groups(bank.map(row => {
    if (!/[\r\n]/.test(row.description) || ledgerGroups.has(identity(row))) return row;
    const joined = {...row, description:row.description.replace(/[\r\n]/g, "")};
    return ledgerGroups.has(identity(joined)) ? joined : row;
  }));
  const journals = new Map(), possibleLines = new Set();
  const results = new Map(), used = new Set(), pending = new Set();
  function pair(bankRows, entries) {
    const count = Math.min(bankRows.length, entries.length);
    for (let i = 0; i < count; i++) {
      results.set(bankRows[i].line, "Matched · Firefly #" + entries[i].journal);
      used.add(entries[i].journal);
      journals.set(bankRows[i].line, entries[i].journal);
    }
    bankRows.splice(0,count);
    entries.splice(0,count);
  }
  for (const [key, rows] of bankGroups) {
    if (ledgerGroups.has(key)) pair(rows, ledgerGroups.get(key));
  }
  const buckets = new Map();
  const bucket = (row, day) => JSON.stringify([row.currency, decimal(row.amount), day]);
  for (const entries of ledgerGroups.values()) {
    if (!entries.length) continue;
    const key = bucket(entries[0],dayNumber(entries[0].date));
    if (!buckets.has(key)) buckets.set(key,{groups:[], count:0, examples:[], demand:0});
    const bucketEntry = buckets.get(key);
    bucketEntry.groups.push(entries);
    bucketEntry.count += entries.length;
    bucketEntry.examples.push(...entries.slice(0,5 - bucketEntry.examples.length).map(e => e.journal));
  }
  const matches = new Map();
  for (const rows of bankGroups.values()) {
    if (!rows.length) continue;
    const row = rows[0], candidates = [];
    for (let offset = -tolerance; offset <= tolerance; offset++) {
      const item = buckets.get(bucket(row,dayNumber(row.date) + offset));
      if (item) {
        candidates.push(item);
        item.demand++;
      }
    }
    matches.set(rows,candidates);
  }
  for (const [rows,candidates] of matches) {
    const only = candidates.length === 1 && candidates[0];
    const entries = only && only.demand === 1 && only.groups.length === 1 && only.groups[0];
    if (entries && identity({...rows[0],date:entries[0].date}) === identity(entries[0])) {
      pair(rows,entries);
      for (const row of rows) results.set(row.line,"No Firefly match found");
    } else if (candidates.length) {
      const count = candidates.reduce((total,item) => total + item.count,0);
      const examples = candidates.flatMap(item => item.examples).slice(0,5);
      const summary = "Possible match · Firefly #" + examples.join(", #") + (count > 5 ? "…" : "");
      for (const item of candidates) pending.add(item);
      for (const row of rows) {
        possibleLines.add(row.line);
        results.set(row.line,summary);
      }
    } else {
      for (const row of rows) results.set(row.line,"No Firefly match found");
    }
  }
  const unmatched = ledger.filter(e=>e.date >= start && e.date <= end && !used.has(e.journal) && !pending.has(buckets.get(bucket(e,dayNumber(e.date)))));
  return {results,unmatched,journals,possibleLines};
}
