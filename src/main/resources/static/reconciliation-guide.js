// The CSV target is independent of the Firefly ledger. Never infer it from
// Firefly's opening balance, since that could hide an opening discrepancy.
export function targetBalance(candidate, value, date) {
  const raw = value.trim();
  if (!raw && candidate && date === candidate.date)
    return {closing:candidate.value,balanceDate:date};
  const valid = /^[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:[.][0-9]{1,8})?$/.test(raw);
  const normalized = raw.replaceAll(",", "").replace(/^[+]/, "");
  const closing = valid && /^-?[0-9]{1,34}(?:[.][0-9]{1,8})?$/.test(normalized) ? normalized : null;
  return {closing,balanceDate:date};
}

export function openingRange(start, end, openingDate) {
  const opening = openingDate?.slice(0,10);
  if (!opening || start >= opening) return null;
  if (end <= opening) return {opening, suggested:null};
  const next = new Date(opening + "T00:00:00Z");
  next.setUTCDate(next.getUTCDate() + 1);
  return {opening, suggested:next.toISOString().slice(0,10)};
}

export function validCutoff(date, latest, end, start) {
  const earliest = latest ?? start;
  return Boolean(earliest && date && date >= earliest && date <= end);
}

export function guideSteps(standard, repeats, completed=false) {
  const steps = [];
  if (standard || completed) steps.push("Review missing transactions","Import standard files","Verify standard import");
  if (repeats) steps.push("Confirm repeated transactions","Import verified repeats","Verify repeated transactions");
  return steps;
}

export function guideStatus(check, findings) {
  if (check.outcome === "Reconciled" || check.outcome === "Matched through CSV") return "verified";
  if (findings.residual) return "discrepancy";
  return "pending";
}

// Downloads only advance the instructions. Only a fresh comparison can
// confirm an import or make the verified repeat batch available.
export function setupGuide({standard,held,completed,selection,downloaded=[]}) {
  const el = id => document.getElementById(id);
  const steps = guideSteps(standard,held,completed);
  const offset = completed ? 3 : 0;
  const files = new Set(downloaded);
  let current = files.size;
  function downloadStatus() {
    el("export-status").textContent = files.size === 2
      ? "Both downloads requested. Import this pair once in Firefly III Data Importer."
      : "Now download the matching " + (files.has("csv") ? "JSON" : "CSV") + " file.";
  }
  if (files.size) downloadStatus();
  function render() {
    const list = el("guide-steps");
    list.replaceChildren();
    steps.forEach((text,i) => {
      const item = document.createElement("li");
      item.textContent = (i < offset+current ? "✓ " : "") + text;
      if (i === offset+current) item.setAttribute("aria-current","step");
      list.append(item);
    });
    el("import-heading").textContent = "Step " + (offset+current+1) + " · " + steps[offset+current];
    el("standard-review").hidden = current !== 0 || !standard;
    el("verified-panel").hidden = current !== 0 || standard;
    el("guide-continue").hidden = current !== 0;
    el("mapping-section").hidden = current !== 0 || !selection.count;
    el("guide-continue").disabled = !selection.count || !!selection.unresolved;
    el("guide-continue").textContent = selection.newAccounts ? "Confirm new accounts and continue" : "Continue with " + selection.count + (selection.count === 1 ? " transaction" : " transactions");
    el("guide-back").hidden = current === 0;
    el("guide-back").textContent = current === 2 ? "Back to downloads" : "Change selection";
    el("guide-files").hidden = current !== 1;
    el("guide-verify").hidden = current !== 2;
    el("guide-next").hidden = current !== 1 || files.size !== 2;
    el("guide-later").hidden = current !== 0;
    el("guide-later").textContent = standard && held
      ? "After the standard import is verified, review " + held + " missing repeated transactions." : "";
  }
  function go(step) {
    current = step;
    render();
    el("import-heading").focus();
  }
  el("guide-continue").onclick = () => { if (selection.count && !selection.unresolved) go(1); };
  el("guide-back").onclick = () => go(current-1);
  el("guide-next").onclick = () => { if (files.size === 2) go(2); };
  render();
  return {
    reset() { files.clear(); current=0; render(); },
    downloaded(ext) {
      files.add(ext);
      render();
      downloadStatus();
    }
  };
}
