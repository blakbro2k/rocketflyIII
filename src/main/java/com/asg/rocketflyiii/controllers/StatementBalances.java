package com.asg.rocketflyiii.controllers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Stateless statement arithmetic. A projection never certifies a match. */
final class StatementBalances {
    private StatementBalances() {}

    record Movement(LocalDate date, String amount) {}
    record Selection(LocalDate cutoff, String bankClose, String ledgerClose, List<Movement> rows) {}
    record Projection(String net, String close, String gap) {}
    record Statement(BigDecimal impliedOpening, List<String> running) {}

    static Statement calculate(List<ReconciliationHistory.Row> rows, BigDecimal opening, BigDecimal target) {
        // Stable chronological order, returned by input index for reverse-ordered statements.
        var order = new ArrayList<Integer>();
        for (int i = 0; i < rows.size(); i++) order.add(i);
        order.sort(Comparator.comparing(i -> rows.get(i).date()));
        var running = new String[rows.size()];
        var net = BigDecimal.ZERO;
        for (int index : order) {
            net = net.add(BalanceCheck.exactAmount(rows.get(index).amount()));
            if (opening != null) running[index] = opening.add(net).toPlainString();
        }
        return new Statement(target.subtract(net), opening == null ? List.of() : List.of(running));
    }

    static Projection project(Selection input) {
        if (input.cutoff() == null || input.rows() == null || input.rows().size() > 10000)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var net = BigDecimal.ZERO;
        try {
            for (var row : input.rows()) {
                if (row == null || row.date() == null) throw new IllegalArgumentException();
                var amount = BalanceCheck.exactAmount(row.amount());
                if (!row.date().isAfter(input.cutoff())) net = net.add(amount);
            }
            if (input.ledgerClose() == null) return new Projection(net.toPlainString(), null, null);
            var close = BalanceCheck.exactAmount(input.ledgerClose()).add(net);
            var gap = BalanceCheck.exactAmount(input.bankClose()).subtract(close);
            return new Projection(net.toPlainString(), close.toPlainString(), gap.toPlainString());
        } catch (IllegalArgumentException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid projection input");
        }
    }
}
