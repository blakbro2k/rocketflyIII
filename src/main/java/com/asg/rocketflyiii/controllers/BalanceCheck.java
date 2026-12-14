package com.asg.rocketflyiii.controllers;

import java.math.BigDecimal;

record BalanceCheck(BigDecimal bankOpen, BigDecimal ledgerOpen, BigDecimal bankClose,
        BigDecimal ledgerClose, int missing, int possible, int additional, boolean boundary) {
    static BigDecimal difference(BigDecimal bank, BigDecimal ledger) {
        return bank == null || ledger == null ? null : bank.subtract(ledger);
    }

    String outcome() {
        var opening = difference(bankOpen, ledgerOpen);
        var closing = difference(bankClose, ledgerClose);
        if ((opening != null && opening.signum() != 0) || (closing != null && closing.signum() != 0)
                || missing > 0 || additional > 0) return "Unreconciled";
        if (opening == null || closing == null || possible > 0 || boundary) return "Needs review";
        return "Reconciled";
    }
}
