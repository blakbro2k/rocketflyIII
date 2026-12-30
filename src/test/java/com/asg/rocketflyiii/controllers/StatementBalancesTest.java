package com.asg.rocketflyiii.controllers;

import static org.junit.jupiter.api.Assertions.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Collections;
import java.util.List;
import org.junit.jupiter.api.Test;

class StatementBalancesTest {
    private final LocalDate day = LocalDate.of(2025, 2, 3);

    private ReconciliationHistory.Row row(LocalDate date, String amount) {
        return new ReconciliationHistory.Row(date, amount, "", null, false, false);
    }

    @Test
    void reverseOrderRepeatsAndPartialStatementNeverReplaceTheOpening() {
        var rows = List.of(row(day.plusDays(1), "20"), row(day, "-5"), row(day, "-5"));
        var result = StatementBalances.calculate(rows, BigDecimal.ZERO, BigDecimal.valueOf(15));
        assertEquals(List.of("10", "-5", "-10"), result.running());
        assertEquals(BigDecimal.valueOf(5), result.impliedOpening());
        assertTrue(StatementBalances.calculate(rows, null, BigDecimal.ZERO).running().isEmpty());
        assertEquals(BigDecimal.TEN, StatementBalances.calculate(List.of(), BigDecimal.ZERO, BigDecimal.TEN).impliedOpening());
    }

    @Test
    void cutoffAndInheritedDifferenceUseOnlySelectedMovements() {
        var movement = new StatementBalances.Movement(day, "10");
        var later = new StatementBalances.Movement(day.plusDays(1), "30");
        var projection = StatementBalances.project(new StatementBalances.Selection(day,"80","40",List.of(movement,later)));
        assertEquals("50",projection.close());
        assertEquals("30",projection.gap());
        assertEquals("40",StatementBalances.project(new StatementBalances.Selection(day,"80","40",List.of())).gap());
        assertNull(StatementBalances.project(new StatementBalances.Selection(day,"80",null,List.of())).close());
        var debit = new StatementBalances.Movement(day,"-5");
        assertEquals("0",StatementBalances.project(new StatementBalances.Selection(day,"-10","-5",List.of(debit))).gap());
        assertEquals("0",StatementBalances.project(new StatementBalances.Selection(day,"10000","0",
                Collections.nCopies(1000,movement))).gap());
    }
}
