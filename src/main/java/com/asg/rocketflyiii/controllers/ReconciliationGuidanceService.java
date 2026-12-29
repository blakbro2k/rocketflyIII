package com.asg.rocketflyiii.controllers;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

/** Explains a verified snapshot. Advice never changes completion or import eligibility. */
final class ReconciliationGuidanceService {
    private ReconciliationGuidanceService() {}

    record Guidance(String severity, String outcome, List<String> actions, String expectedResolution) {}

    private static String money(String currency, BigDecimal value) {
        var amount = value.abs().stripTrailingZeros();
        return currency + " " + amount.setScale(Math.max(2, amount.scale())).toPlainString();
    }

    static Guidance explain(BalanceCheck check, String currency, int extras, BigDecimal extraNet,
            BigDecimal missingNet, int repeats) {
        if (check.outcome().equals("Reconciled"))
            return new Guidance("success", "Transactions and balances match.", List.of(),
                    "Reconciliation recorded through the balance date.");

        var gap = BalanceCheck.difference(check.bankClose(), check.ledgerClose());
        var opening = BalanceCheck.difference(check.bankOpen(), check.ledgerOpen());
        boolean available = gap != null && opening != null;
        boolean uncertain = check.possible() > 0 || check.boundary();
        boolean same = gap != null && gap.signum() == 0;
        boolean aligned = opening != null && opening.signum() == 0;
        boolean unexplained = available && !uncertain &&
                gap.subtract(opening).subtract(missingNet).add(extraNet).signum() != 0;
        boolean transactionsMatch = extras == 0 && check.missing() == 0 && !uncertain;
        var actions = new ArrayList<String>();
        String outcome;
        if (!available) {
            outcome = "Firefly III could not verify both dated balances.";
            actions.add("Check the account, currency and balance date.");
        } else if (same && !transactionsMatch) {
            outcome = "Closing balances match, but transactions still need review.";
        } else if (uncertain) {
            outcome = "Transaction matches need confirmation.";
        } else if (extras > 0 && aligned && check.missing() == 0 && !unexplained) {
            outcome = (extras == 1 ? "One Firefly transaction has" : extras + " Firefly transactions have")
                    + " no CSV match and " + (extras == 1 ? "explains" : "explain")
                    + " the " + money(currency, gap) + " difference.";
        } else if (transactionsMatch) {
            outcome = "Transactions match, but balances differ.";
        } else if (check.missing() > 0 && extras == 0 && aligned && !unexplained) {
            outcome = "Firefly III is missing " + check.missing()
                    + (check.missing() == 1 ? " transaction." : " transactions.");
        } else {
            outcome = same ? "Closing balances match. Check the opening balance."
                    : "Closing balances differ by " + money(currency, gap) + ".";
        }
        if (check.boundary()) actions.add("Check posting dates across the balance cutoff.");
        if (check.possible() > 0) actions.add("Review possible matches before importing to avoid duplicates.");
        if (extras > 0) actions.add("Check unmatched Firefly entries against your bank statement.");
        if (opening != null && !aligned)
            actions.add("Check the previous statement. Firefly III starts " + money(currency, opening)
                    + (opening.signum() > 0 ? " below" : " above") + " the calculated opening balance.");
        if (repeats > 0) actions.add("Verify each repeat against your statement. Import confirmed repeats only once.");
        if (unexplained) actions.add("Check the closing balance and try a shorter period to isolate the remaining difference.");
        if (check.missing() > repeats) actions.add("Import only verified missing transactions.");

        String resolution = "Compare again to confirm transactions and balances match.";
        if (extras > 0) resolution = "Correct Firefly III or update the CSV as needed, then compare again.";
        else if (check.missing() > 0 && available && aligned && !uncertain && !unexplained)
            resolution = "Importing all missing entries should align the balances. Compare again to confirm.";
        else if (transactionsMatch && !aligned && available)
            resolution = "Correct the balance or statement if needed, then compare again.";
        return new Guidance(unexplained ? "error" : "warning", outcome, List.copyOf(actions), resolution);
    }
}
