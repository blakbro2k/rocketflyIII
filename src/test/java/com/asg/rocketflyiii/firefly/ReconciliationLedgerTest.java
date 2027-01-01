package com.asg.rocketflyiii.firefly;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.asg.rocketflyiii.access.WebAccess.Scope;
import java.util.Set;
import com.asg.rocketflyiii.firefly.api.FireflyClient;
import com.asg.rocketflyiii.firefly.dto.*;
import com.asg.rocketflyiii.firefly.services.FireflyAccountService;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

class ReconciliationLedgerTest {
    private final FireflyClient client = mock(FireflyClient.class);
    private final ObjectMapper json = new ObjectMapper();
    private final LocalDate date = LocalDate.of(2025, 1, 31);

    private FireflyPage page(int number, int total, int group) {
        var row = json.readTree("""
                {"id":"%d","attributes":{"transactions":[{"date":"2025-01-31","source_id":"1",
                "destination_id":"2","destination_name":"Private","destination_type":"Asset","transaction_journal_id":"%d","amount":"50","currency_code":"USD"}]}}
                """.formatted(group, group));
        return new FireflyPage(List.of(row), new FireflyMeta(new FireflyPagination(total, 1, 1, number, 2)));
    }

    @Test
    void readsAllPagesAndRejectsChangedOrRepeatedPages() {
        when(client.getDatedAccount(1, date)).thenReturn(json.readTree("{\"type\":\"asset\",\"currency_code\":\"USD\"}"));
        when(client.getAccountTransactions(1, date, date, 1)).thenReturn(page(1, 2, 11));
        when(client.getAccountTransactions(1, date, date, 2))
                .thenReturn(page(2, 2, 12), page(2, 3, 12), page(2, 2, 11));
        var service = new FireflyAccountService(client);
        var entries = service.ledger(1, date, date, new Scope(false, Set.of()));
        assertEquals(2, entries.size());
        assertNull(entries.getFirst().counterpartyId());
        assertNull(entries.getFirst().counterpartyName());
        assertNull(entries.getFirst().counterpartyType());
        assertNull(entries.getFirst().groupId());
        assertEquals("-50", entries.getFirst().amount());
        assertThrows(ResponseStatusException.class, () -> service.ledger(1, date, date, new Scope(false, Set.of())));
        assertThrows(ResponseStatusException.class, () -> service.ledger(1, date, date, new Scope(false, Set.of())));
    }

    @Test
    void separatesOnlyTheTypedSeedOnTheRecordedFirstDay() {
        when(client.getDatedAccount(1, date)).thenReturn(json.readTree("""
                {"type":"asset","currency_code":"USD","opening_balance_date":"2025-01-31"}
                """));
        var rows = json.readTree("""
                {"id":"1","attributes":{"transactions":[
                  {"date":"2025-01-31","source_id":"1","destination_id":"2","type":"opening balance",
                   "transaction_journal_id":"11","amount":"50","currency_code":"USD"},
                  {"date":"2025-01-31","source_id":"1","destination_id":"2","type":"withdrawal",
                   "description":"Initial balance","transaction_journal_id":"12","amount":"5","currency_code":"USD"}
                ]}}
                """);
        var page = new FireflyPage(List.of(rows), new FireflyMeta(new FireflyPagination(1, 1, 1, 1, 1)));
        when(client.getAccountTransactions(eq(1L), any(), eq(date), eq(1))).thenReturn(page);
        var service = new FireflyAccountService(client);
        var scope = new Scope(true, Set.of());
        var first = service.auditLedger(1, date, date, 0, scope);
        assertEquals("-50", first.initial().toPlainString());
        assertEquals(1, first.entries().size());
        assertEquals("12", first.entries().getFirst().journal());
        var earlier = service.auditLedger(1, date.minusDays(1), date, 0, scope);
        assertNull(earlier.initial());
        assertEquals(2, earlier.entries().size());
    }
    @Test
    void liabilityLedgerSignsFollowAccountSideNotTransactionType() {
        when(client.getDatedAccount(1, date)).thenReturn(json.readTree("""
                {"type":"liabilities","currency_code":"USD"}
                """));
        var rows = json.readTree("""
                {"id":"1","attributes":{"transactions":[
                  {"date":"2025-01-31","source_id":"2","destination_id":"1","type":"withdrawal",
                   "transaction_journal_id":"11","amount":"100","currency_code":"USD"},
                  {"date":"2025-01-31","source_id":"1","destination_id":"2","type":"deposit",
                   "transaction_journal_id":"12","amount":"20","currency_code":"USD"},
                  {"date":"2025-01-31","source_id":"2","destination_id":"1","type":"transfer",
                   "transaction_journal_id":"13","amount":"5","currency_code":"USD"}
                ]}}
                """);
        when(client.getAccountTransactions(1, date, date, 1)).thenReturn(
                new FireflyPage(List.of(rows), new FireflyMeta(new FireflyPagination(1, 1, 1, 1, 1))));
        var entries = new FireflyAccountService(client).ledger(1, date, date, new Scope(true, Set.of()));
        assertEquals(List.of("100", "-20", "5"), entries.stream().map(e -> e.amount()).toList());
        assertEquals(List.of("11", "12", "13"), entries.stream().map(e -> e.journal()).toList());
    }
}
