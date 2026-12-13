// Preserve the bank text for display and export. Only comparison keys are normalized.
function merchantKey(text) {
  return text.normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function add(index, key, account) {
  if (!key) return;
  if (!index.has(key)) index.set(key, new Map());
  index.get(key).set(account.id, account);
}

export function mappingSuggestions(bank, ledger, accounts) {
  const byId = new Map(accounts.map(account => [account.id, account]));
  const names = new Map(), history = new Map();
  for (const account of accounts) add(names, merchantKey(account.name), account);
  for (const entry of ledger) {
    const account = byId.get(entry.counterpartyId);
    if (account) add(history, merchantKey(entry.description), account);
  }

  const suggestions = new Map();
  for (const row of bank) {
    const key = merchantKey(row.description);
    const candidates = [...new Map([...(history.get(key) || []), ...(names.get(key) || [])]).values()];
    const preferred = account => ["expense", "revenue"].includes(account.type.toLowerCase());
    candidates.sort((a, b) => Number(preferred(b)) - Number(preferred(a)) || a.name.localeCompare(b.name));
    let label;
    if (!candidates.length) label = "Choose an account or enter a new name";
    else if (candidates.length > 1) label = "Review possible accounts";
    else {
      const type = candidates[0].type.toLowerCase();
      const outgoing = row.amount.startsWith("-");
      if (type === "expense") label = outgoing ? "Suggested expense account" : "Possible refund to expense account";
      else if (type === "revenue") label = outgoing ? "Review possible revenue reversal" : "Suggested revenue account";
      else label = "Possible transfer · review account";
    }
    suggestions.set(row.line, {label, candidates});
  }
  return suggestions;
}
