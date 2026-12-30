import { renderReviewEntry } from "./reconciliation-findings.js";

// Only a navigation marker goes into history. Statement data stays in this tab.
export function initReview() {
  const byId = id => document.getElementById(id);
  const audit = byId("audit-view"), detail = byId("transaction-review");
  const link = byId("ledger-only"), entries = byId("review-entries");
  const more = byId("review-more"), originalTitle = document.title;
  const statusLink = byId("balance-review-link"), status = byId("balance-review");
  const statusHash = "#balance-review";
  const hash = "#transaction-review";
  let showNext, returnY = 0, generation = 0;

  function clearHash() {
    if (location.hash === hash || location.hash === statusHash) history.replaceState(null, "", location.pathname + location.search);
  }
  clearHash();

  function navigate() {
    const open = location.hash === hash && showNext && history.state?.review === generation;
    if (location.hash === statusHash && !statusLink.hidden && history.state?.review === generation) {
      audit.hidden = detail.hidden = true;
      status.hidden = false;
      document.title = "Reconciliation status · Rocketfly III";
      byId("balance-heading").focus({preventScroll:true});
      window.scrollTo(0,0);
      return;
    }
    if (!status.hidden) {
      status.hidden = true;
      audit.hidden = false;
      document.title = originalTitle;
      statusLink.focus({preventScroll:true});
      window.scrollTo(0,returnY);
    }
    if (!open) clearHash();
    if (!!open === !detail.hidden) return;
    audit.hidden = !!open;
    detail.hidden = !open;
    if (open) {
      if (!entries.childElementCount) showNext();
      document.title = "Transaction review · Rocketfly III";
      byId("review-title").focus({preventScroll:true});
      window.scrollTo(0, 0);
    } else {
      document.title = originalTitle;
      link.focus({preventScroll:true});
      window.scrollTo(0, returnY);
    }
  }

  statusLink.onclick = event => {
    event.preventDefault();
    returnY = window.scrollY;
    history.pushState({review:generation}, "", statusHash);
    navigate();
  };
  byId("balance-back").onclick = () => history.back();
  link.onclick = event => {
    event.preventDefault();
    if (!showNext) return;
    returnY = window.scrollY;
    history.pushState({review:generation}, "", hash);
    navigate();
  };
  byId("review-back").onclick = () => history.back();
  more.onclick = () => showNext?.();
  window.addEventListener("popstate", navigate);

  return {
    clear() {
      generation++;
      statusLink.hidden = true;
      byId("balance-rows").replaceChildren();
      for (const key of ["context","verdict","inferred","expected","discrepancy","counts"]) byId("balance-"+key).textContent = "";
      showNext = null;
      navigate();
      entries.replaceChildren();
      byId("review-context").textContent = "";
      link.hidden = true;
      link.textContent = "";
    },
    prepare(unmatched, options, check, findings = []) {
      if (!unmatched.length) return;
      const similar = new Map(findings.map(item => [item.entry.journal, item.related]));
      let index = 0;
      showNext = () => {
        const end = Math.min(index + 10, unmatched.length);
        for (; index < end; index++) {
          const entry = unmatched[index];
          const related = similar.get(entry.journal) || [];
          renderReviewEntry(entries, {entry, related}, options, check);
        }
        more.hidden = index === unmatched.length;
      };
      byId("review-context").textContent = byId("account").selectedOptions[0].text +
        " · " + options.start + " through " + options.requestedEnd;
      link.textContent = "Review unmatched transactions (" + unmatched.length + ")";
      link.hidden = false;
    }
  };
}
