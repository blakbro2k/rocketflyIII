package com.asg.rocketflyiii.controllers;

import static org.junit.jupiter.api.Assertions.*;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class ReconciliationGuidanceServiceTest {
    private static BigDecimal n(String amount) {
        return new BigDecimal(amount);
    }

    private static final BigDecimal ZERO = BigDecimal.ZERO;
    private static final BigDecimal START = n("1000");

    @Test
    void extraDebitsExplainTheGapOnlyWithTheRightSign() {
        var check = new BalanceCheck(START, START, n("975"), n("885"), 0, 0, 2, false);
        var advice = ReconciliationGuidanceService.explain(check, "USD", 2, n("-90"), ZERO, 0);
        assertTrue(advice.outcome().contains("2 Firefly transactions"));
        assertTrue(advice.outcome().contains("USD 90.00"));
        assertTrue(advice.actions().getFirst().contains("statement"));
        assertTrue(advice.expectedResolution().contains("update the CSV"));
        var residual = ReconciliationGuidanceService.explain(check, "USD", 2, n("90"), ZERO, 0);
        assertEquals("error", residual.severity());
        assertTrue(residual.actions().getLast().contains("shorter period"));
    }

    @Test
    void repeatsAndOpeningDifferenceRequireSeparateActions() {
        var check = new BalanceCheck(n("940.75"), START, n("925"), START, 3, 0, 0, false);
        var advice = ReconciliationGuidanceService.explain(check, "USD", 0, ZERO, n("-15.75"), 3);
        assertTrue(advice.outcome().contains("75.00"));
        assertTrue(advice.actions().getFirst().contains("59.25"));
        assertTrue(advice.actions().get(1).contains("repeated"));
        assertFalse(advice.expectedResolution().contains("should align"));
    }

    @Test
    void onlyVerifiedResultsClaimCompletion() {
        var match = new BalanceCheck(START, START, START, START, 0, 0, 0, false);
        assertEquals("success", ReconciliationGuidanceService.explain(match, "USD", 0, ZERO, ZERO, 0).severity());
        var offset = new BalanceCheck(START, START, START, START, 0, 0, 2, false);
        assertTrue(ReconciliationGuidanceService.explain(offset, "USD", 2, ZERO, ZERO, 0)
                .outcome().contains("still need review"));
        var uncertain = new BalanceCheck(START, START, START, START, 0, 1, 0, true);
        var advice = ReconciliationGuidanceService.explain(uncertain, "USD", 1, n("-3"), ZERO, 0);
        assertEquals("warning", advice.severity());
        assertTrue(advice.actions().stream().anyMatch(a -> a.contains("possible matches")));
        assertTrue(advice.actions().stream().anyMatch(a -> a.contains("cutoff")));
    }

    @Test
    void exactImportAndUnavailableBalanceAreDistinct() {
        var missing = new BalanceCheck(START, START, n("999.99999999"), START, 1, 0, 0, false);
        var advice = ReconciliationGuidanceService.explain(missing, "BTC", 0, ZERO, n("-0.00000001"), 0);
        assertTrue(advice.expectedResolution().contains("should align"));
        var unknown = new BalanceCheck(START, null, START, null, 0, 0, 0, false);
        assertTrue(ReconciliationGuidanceService.explain(unknown, "USD", 0, ZERO, ZERO, 0)
                .outcome().contains("could not verify"));
    }
}
