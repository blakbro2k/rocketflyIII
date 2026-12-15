package com.asg.rocketflyiii.controllers;

import java.math.BigDecimal;

record BalanceCheck(BigDecimal bankOpen, BigDecimal ledgerOpen, BigDecimal bankClose,
        BigDecimal ledgerClose, int missing, int possible, int additional, boolean boundary) {
    // Firefly can serialize money with twelve places. Never round away a real difference.
    static BigDecimal exactAmount(String value) {
        if (value == null || !value.matches("-?[0-9]{1,34}([.][0-9]{1,8}0{0,24})?"))
            throw new IllegalArgumentException("Unsupported amount");
        var amount = new BigDecimal(value);
        return amount.scale() > 8 ? amount.setScale(8) : amount;
    }

    static BigDecimal difference(BigDecimal bank, BigDecimal ledger) {
        return bank == null || ledger == null ? null : bank.subtract(ledger);
    }

    String outcome(boolean fullPeriod) {
        String result = outcome();
        return !fullPeriod && result.equals("Reconciled") ? "Matched through CSV" : result;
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
