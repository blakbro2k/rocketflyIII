export const isLiability = type => ["liability","liabilities","debt","loan","mortgage"].includes(type?.toLowerCase());
const transferAccount = type => type?.toLowerCase() === "asset" || isLiability(type);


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

export function permittedAccounts(accounts, owner) {
  return accounts.filter(a => /^[1-9]\d*$/.test(a.id) && Number.isSafeInteger(Number(a.id)) &&
    String(a.id) !== String(owner) && a.name.trim() && (["expense","revenue"].includes(a.type.toLowerCase()) || transferAccount(a.type)))
    .sort((a,b) => a.name.localeCompare(b.name));
}

export function compatible(row, account) {
  const type = account.type.toLowerCase();
  return transferAccount(type) || type === (row.amount < 0n ? "expense" : "revenue");
}

export function directory(accounts) {
  const ids = new Map(accounts.map(a => [a.id,a]));
  const names = new Set(accounts.map(a => merchantKey(a.name)));
  return {ids,names};
}

export function validMapping(row, index) {
  const a = row.opposing;
  if (!a?.name?.trim()) return false;
  if (a.id == null) return a.name.length <= 255 && !index.names.has(merchantKey(a.name));
  const current = index.ids.get(a.id);
  return current?.name === a.name && current.type === a.type && compatible(row,current);
}

export function prepareMappings(rows, suggestions, index) {
  for (const row of rows) {
    if (row.opposing !== undefined) {
      if (!validMapping(row,index)) row.opposing = null;
      continue;
    }
    const {candidates} = suggestions.get(row.line);
    const first = candidates[0];
    row.opposing = candidates.length === 1 && !transferAccount(first.type) &&
      compatible(row,first) ? first : null;
  }
}

// One importer column maps a given name to only one Firefly ID.
export function mappingProblems(rows, index) {
  const issues = new Map(), names = new Map();
  for (const row of rows) {
    if (!validMapping(row,index)) {
      issues.set(row.line,"Choose a compatible account or enter a distinct new name.");
      continue;
    }
    const {name,id} = row.opposing;
    const prior = names.get(name);
    if (prior && prior.opposing.id !== id) {
      const message = "This name maps to different IDs. Use one ID or export these rows separately.";
      issues.set(row.line,message);
      issues.set(prior.line,message);
    } else names.set(name,row);
  }
  return issues;
}

export function groupedReview(root, rows, {accounts,suggestions}, changed, money) {
  const index = directory(accounts), choices = new Map();
  for (const s of suggestions) {
    const candidates = s.ids.map(id=>index.ids.get(id)).filter(Boolean);
    choices.set(s.line,{...s,candidates,label:s.automatic ? "Matched existing account" :
      candidates.length ? "Review possible accounts" : "Confirm new account"});
  }
  for (const row of rows) {
    const s = choices.get(row.line);
    if (!s) throw Error("Incomplete account suggestions.");
    if (validMapping(row,index)) continue;
    row.opposing = s.automatic && s.candidates.length === 1 && compatible(row,s.candidates[0])
      ? s.candidates[0] : !s.ids.length ? {name:s.name} : null;
  }
  let groups = [];
  const refresh = keep => {
    for (const group of groups) for (const row of group) row.opposing = group[0].opposing;
    changed(keep);
  };
  const render = mappingReview(root,accounts,index,choices,refresh,money);
  return (selected,keep,custom) => {
    if (!keep) {
      const byName = new Map();
      for (const row of selected) {
        const s = choices.get(row.line);
        if (!custom && s.automatic && row.opposing?.id === s.candidates[0]?.id) continue;
        const key = custom ? row.line : JSON.stringify([row.amount < 0n, merchantKey(s.name),row.opposing?.id,row.opposing?.name,s.ids]);
        if (!byName.has(key)) byName.set(key,[]);
        byName.get(key).push(row);
      }
      groups = [...byName.values()];
      for (const group of groups) choices.get(group[0].line).count = group.length;
    }
    render(groups.map(g=>g[0]),keep);
    return mappingProblems(selected,index).size;
  };
}

export function mappingReview(root, accounts, index, suggestions, changed, money) {
  const el = tag => document.createElement(tag);
  const status = el("p"), controls = el("div"), cards = el("div");
  status.setAttribute("role","status");
  const button = (text, action) => {
    const b = el("button");
    b.type = "button";
    b.textContent = text;
    b.onclick = action;
    return b;
  };
  let selected = [], issues = new Map(), page = 0;
  const size = 10;
  const previous = button("Previous",()=>{ page--; render(); });
  const next = button("Next",()=>{ page++; render(); });
  const pageLabel = el("span");
  const pending = button("Show first unresolved",()=>{
    page = Math.floor(selected.findIndex(r=>issues.has(r.line))/size);
    render();
    cards.querySelector(".mapping-error select")?.focus();
  });
  const useNames = button("Use descriptions for unknown accounts",()=>{
    for (const row of selected) {
      if (!row.opposing && !suggestions.get(row.line).candidates.length)
        row.opposing = {name:row.description.trim()};
    }
    changed();
  });
  controls.className = "pager";
  controls.append(pending,previous,pageLabel,next);
  root.replaceChildren(status,controls,cards);

  function render() {
    const pages = Math.ceil(selected.length / size);
    page = Math.max(0,Math.min(page,pages-1));
    previous.disabled = !page;
    next.disabled = page+1 >= pages;
    previous.hidden = next.hidden = pageLabel.hidden = pages <= 1;
    pageLabel.textContent = "Page " + (page+1) + " of " + pages;
    cards.replaceChildren();
    for (const row of selected.slice(page*size,(page+1)*size)) {
      const suggestion = suggestions.get(row.line);
      const card = el("div"), title = el("strong"), hint = el("p"), select = el("select");
      const search = el("input"), name = el("input"), error = el("small");
      const line = "Line " + row.line;
      title.textContent = line + " · " + row.date + " · " + money(row.amount) + " · " + row.description;
      if (suggestion.count) title.textContent = suggestion.name + " · " +
        (row.amount < 0n ? "Expense" : "Revenue") + " · " + suggestion.count +
        (suggestion.count === 1 ? " transaction" : " transactions") + " · " + line;
      hint.textContent = suggestion.label;
      const candidates = suggestion.candidates;
      if (candidates.some(a=>!compatible(row,a)))
        hint.textContent += row.amount < 0n ? ". Review this reversal and select an expense or transfer account." :
          ". For this credit, choose a revenue or transfer account. Check possible refunds before importing.";
      const recommended = new Set(candidates.map(a=>a.id));
      if (candidates.some(a=>transferAccount(a.type)))
        hint.textContent += " Check the other account for an existing transfer before choosing it.";
      search.type = "search";
      search.placeholder = "Find an existing account";
      search.setAttribute("aria-label",line + " search permitted accounts");
      select.setAttribute("aria-label",line + " opposing account");
      name.setAttribute("aria-label",line + " new opposing account name");
      name.maxLength = 255;
      const isNew = row.opposing && !row.opposing.id;
      name.hidden = !isNew;
      name.value = isNew ? row.opposing.name : "";
      function options() {
        const query = search.value.trim().toLowerCase();
        select.replaceChildren(new Option("Choose an account",""),
          new Option("New " + (row.amount < 0n ? "expense" : "revenue") + " name…","new"));
        const shown = new Set();
        function addOption(a) {
          if (!a || shown.has(a.id)) return;
          shown.add(a.id);
          const opt = new Option((recommended.has(a.id) ? "Suggested · " : "") +
            a.name + " · " + (transferAccount(a.type) ? "transfer" : a.type) + " #" + a.id,a.id);
          opt.disabled = !compatible(row,a);
          select.add(opt);
        }
        addOption(index.ids.get(row.opposing?.id));
        for (const a of candidates) if (!query || a.name.toLowerCase().includes(query)) addOption(a);
        for (const a of accounts) {
          if (shown.size >= 60) break;
          if (!query || a.name.toLowerCase().includes(query) || a.id === query) addOption(a);
        }
        select.value = row.opposing?.id || (row.opposing ? "new" : "");
      }
      options();
      search.oninput = options;
      select.onchange = () => {
        name.hidden = select.value !== "new";
        if (!name.hidden) name.value = suggestion.name || row.description.trim();
        row.opposing = name.hidden ? index.ids.get(select.value) || null : {name:name.value};
        changed(true);
        if (!name.hidden) { name.focus(); name.select(); }
      };
      name.oninput = () => { row.opposing = {name:name.value.trim()}; changed(true); };
      card.dataset.line = row.line;
      card.append(title,hint,search,select,name,error);
      cards.append(card);
    }
    mark();
  }
  function mark() {
    for (const card of cards.children) {
      const message = issues.get(Number(card.dataset.line));
      card.classList.toggle("mapping-error",!!message);
      card.lastChild.textContent = message || "";
    }
  }
  return (rows, keepFocus=false) => {
    selected = rows;
    issues = mappingProblems(rows,index);
    status.textContent = rows.length + " assignments · " + issues.size + " unresolved";
    pending.hidden = !issues.size;
    useNames.hidden = !rows.some(row=>!row.opposing && !suggestions.get(row.line).candidates.length);
    if (keepFocus) mark(); else render();
    return issues.size;
  };
}
