package com.asg.rocketflyiii.controllers;

import static org.junit.jupiter.api.Assertions.*;

import com.asg.rocketflyiii.access.AccessStore.Grant;
import com.asg.rocketflyiii.access.WebAccess.Scope;
import java.time.LocalDate;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:matched-period;DB_CLOSE_DELAY=-1")
@Transactional
class MatchedPeriodTest {
    @Autowired ReconciliationHistory history;
    @Autowired JdbcClient db;

    @Test
    void returnsOnlyLastSuccessfulPeriodForAuthorizedAccounts() {
        insert(1, "Reconciled", 1, 2);
        insert(1, "Matched through CSV", 1, 3);
        insert(1, "Unreconciled", 1, 4);
        insert(1, "Reconciled", 0, 5);
        insert(2, "Reconciled", 1, 31);
        insert(3, "Reconciled", 1, 6);
        var account = new Grant("account", "1");
        assertTrue(history.matches(new Scope(false, Set.of(account))).isEmpty());
        assertTrue(history.matches(new Scope(false, Set.of(Grant.RECONCILIATION))).isEmpty());
        var allowed = history.matches(new Scope(false, Set.of(account, Grant.RECONCILIATION)));
        assertEquals(1, allowed.size());
        assertEquals("1", allowed.getFirst().accountId());
        assertEquals(LocalDate.of(2026, 1, 3), allowed.getFirst().through());
        assertEquals(2, history.matches(new Scope(true, Set.of())).size());
    }

    private void insert(int id, String outcome, int matched, int day) {
        db.sql("""
                INSERT INTO rf_reconciliation (account_id, username, checked_at, period_start, period_end,
                    balance_date, currency, tolerance, bank_rows, matched, possible, additional,
                    bank_close, ledger_close, bank_open, ledger_open, outcome)
                VALUES (?, 'test', 1, DATE '2026-01-01', DATE '2026-01-31', ?, 'USD', 0, 1, ?, 0, 0, 0, 0, 10, 10, ?)
                """).params(id, LocalDate.of(2026, 1, day), matched, outcome).update();
    }
}
