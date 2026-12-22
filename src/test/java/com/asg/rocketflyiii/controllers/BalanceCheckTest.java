package com.asg.rocketflyiii.controllers;

import static org.junit.jupiter.api.Assertions.assertEquals;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class BalanceCheckTest {
    @Test
    void acceptsFireflyPaddingWithoutRounding() {
        assertEquals("-15.99000000", BalanceCheck.exactAmount("-15.990000000000").toPlainString());
        assertEquals("0.00000001", BalanceCheck.exactAmount("0.000000010000").toPlainString());
        org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class,
                () -> BalanceCheck.exactAmount("0.000000001000"));
    }

    private final BigDecimal zero = BigDecimal.ZERO;

    @Test
    void allBankRowsMatchedButLedgerHasAnExtraWithdrawal() {
        var check = new BalanceCheck(zero, zero, new BigDecimal("75.30"),
                new BigDecimal("-24.80"), 0, 0, 1, false);
        assertEquals(new BigDecimal("100.10"), BalanceCheck.difference(check.bankClose(), check.ledgerClose()));
        assertEquals("Unreconciled", check.outcome());
    }

    @Test
    void requireBothBalancesAndNoOutstandingEntries() {
        assertEquals("Unreconciled", new BalanceCheck(zero,zero,zero,BigDecimal.ONE,0,0,0,false).outcome());
        assertEquals("Unreconciled", new BalanceCheck(zero,BigDecimal.ONE,zero,zero,0,0,0,false).outcome());
        assertEquals("Unreconciled", new BalanceCheck(zero,zero,zero,zero,1,0,1,false).outcome());
        assertEquals("Needs review", new BalanceCheck(null,zero,null,zero,0,0,0,false).outcome());
        assertEquals("Needs review", new BalanceCheck(zero,zero,zero,zero,0,1,0,false).outcome());
        assertEquals("Needs review", new BalanceCheck(zero,zero,zero,zero,0,0,0,true).outcome());
        assertEquals("Unreconciled", new BalanceCheck(zero,zero,zero,zero,1,0,0,false).outcome());
        assertEquals("Needs review", new BalanceCheck(zero,zero,zero,null,0,0,0,false).outcome());
        assertEquals("Reconciled", new BalanceCheck(zero,zero,zero,zero,0,0,0,false).outcome());
        assertEquals("Matched through CSV", new BalanceCheck(zero,zero,zero,zero,0,0,0,false).outcome(false));
        assertEquals("Needs review", new BalanceCheck(zero,zero,zero,zero,0,0,0,true).outcome(false));
        assertEquals("Unreconciled", new BalanceCheck(zero,zero,zero,zero,0,0,1,false).outcome(false));
    }
}
