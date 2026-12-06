package com.asg.rocketflyiii.firefly;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.asg.rocketflyiii.access.AccessStore;
import com.asg.rocketflyiii.access.WebAccess.Scope;
import com.asg.rocketflyiii.firefly.api.FireflyClient;
import com.asg.rocketflyiii.firefly.dto.*;
import com.asg.rocketflyiii.firefly.services.*;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class TransferDetectionServiceTest {
    private final FireflyClient client = mock(FireflyClient.class);
    private final FireflyAccountService accounts = new FireflyAccountService(client);
    private final TransferDetectionService service = new TransferDetectionService(client, accounts);
    private final ObjectMapper json = new ObjectMapper();
    private final LocalDate start = LocalDate.of(2026, 11, 1);
    private final LocalDate end = start.plusDays(29);
    private final Scope admin = new Scope(true, Set.of());

    @BeforeEach
    void setup() {
        when(client.getAccountsPage("asset", 1)).thenReturn(page(account(1), account(2), account(3)));
        when(client.getAccountsPage("liability", 1)).thenReturn(page());
        for (long id = 1; id <= 3; id++) activity(id);
    }

    @Test
    void matchesZeroTransferHistoryAndPostingDelayButNotWrongCurrencyAmountDateOrSameAccount() {
        activity(1, transaction(11, "withdrawal", 1, 99, "2026-11-10", "100.00", "USD"),
                transaction(12, "deposit", 98, 1, "2026-11-10", "100", "USD"));
        activity(2, transaction(21, "deposit", 99, 2, "2026-11-12", "100", "USD"),
                transaction(22, "deposit", 99, 2, "2026-11-10", "99", "USD"),
                transaction(23, "deposit", 99, 2, "2026-11-10", "100", "EUR"),
                transaction(24, "deposit", 99, 2, "2026-11-13", "100", "USD"));
        var pairs = service.detect(admin, start, end);
        assertEquals(1, pairs.size());
        var pair = pairs.getFirst();
        assertEquals("11", pair.withdrawal().journalId());
        assertEquals("21", pair.deposit().journalId());
        assertEquals("1", pair.withdrawal().accountId());
        assertEquals("2", pair.deposit().accountId());
        assertEquals("asset", pair.withdrawal().originalSource().type());
        assertEquals("Expense account", pair.withdrawal().originalDestination().type());
        assertEquals("Revenue account", pair.deposit().originalSource().type());
        assertEquals("asset", pair.deposit().originalDestination().type());
        assertEquals("Expense 99", pair.withdrawal().originalDestination().name());
        assertEquals("Revenue 99", pair.deposit().originalSource().name());
        assertEquals(2, pair.daysApart());
        assertFalse(pair.competing());
        assertFalse(pair.recordedTransferOverlap());
    }

    @Test
    void flagsAllCompetingMatchesAndRecordedTransfersThenRefreshesAfterCorrection() {
        var outgoing = transaction(11, "withdrawal", 1, 99, "2026-11-10", "100", "USD");
        var incoming = transaction(21, "deposit", 99, 2, "2026-11-09", "100", "USD");
        var transfer = transaction(31, "transfer", 1, 2, "2026-11-10", "100", "USD");
        activity(1, outgoing, transfer);
        activity(2, incoming, transfer);
        activity(3, transaction(32, "deposit", 99, 3, "2026-11-10", "100", "USD"));
        var pairs = service.detect(admin, start, end);
        assertEquals(2, pairs.size());
        assertTrue(pairs.stream().allMatch(TransferDetectionService.Suggestion::competing));
        assertEquals(1, pairs.stream().filter(TransferDetectionService.Suggestion::recordedTransferOverlap).count());
        activity(1, transfer);
        activity(2, transfer);
        assertTrue(service.detect(admin, start, end).isEmpty());
    }

    @Test
    void restrictedAccountsAreNeitherFetchedNorUsedForOverlapOrCompetition() {
        activity(1, transaction(11, "withdrawal", 1, 99, "2026-11-10", "100", "USD"),
                transaction(31, "transfer", 1, 3, "2026-11-10", "100", "USD"));
        activity(2, transaction(21, "deposit", 99, 2, "2026-11-10", "100", "USD"));
        activity(3, transaction(32, "deposit", 99, 3, "2026-11-10", "100", "USD"));
        var scope = new Scope(false, Set.of(new AccessStore.Grant("account", "1"), new AccessStore.Grant("account", "2")));
        var pairs = service.detect(scope, start, end);
        assertEquals(1, pairs.size());
        assertFalse(pairs.getFirst().competing());
        assertFalse(pairs.getFirst().recordedTransferOverlap());
        assertNull(pairs.getFirst().withdrawal().originalDestination().name());
        assertNull(pairs.getFirst().withdrawal().originalDestination().id());
        assertNull(pairs.getFirst().deposit().originalSource().type());
        assertEquals("Account 1", pairs.getFirst().withdrawal().originalSource().name());
        verify(client, never()).getAccountTransactions(eq(3L), any(LocalDate.class), any(LocalDate.class), anyInt());
    }

    @Test
    void validatesRangeBeforeCallingFirefly() {
        assertThrows(ResponseStatusException.class, () -> service.detect(admin, end, start));
        assertThrows(ResponseStatusException.class, () -> service.detect(admin, start, start.plusDays(366)));
        verifyNoInteractions(client);
    }

    private void activity(long id, JsonNode... groups) {
        when(client.getAccountTransactions(id, start, end, 1)).thenReturn(page(groups));
    }

    private FireflyPage page(JsonNode... data) {
        return new FireflyPage(List.of(data), new FireflyMeta(new FireflyPagination(data.length, data.length, 50, 1, 1)));
    }

    private JsonNode account(int id) {
        return json.readTree("""
                {"id":"%d","attributes":{"name":"Account %d"}}
                """.formatted(id, id));
    }

    private JsonNode transaction(int id, String type, int source, int destination, String date, String amount, String currency) {
        return json.readTree("""
                {"id":"%d","attributes":{"transactions":[{"transaction_journal_id":"%d","type":"%s",
                "source_id":"%d","destination_id":"%d","date":"%sT12:00:00+00:00",
                "amount":"%s","currency_code":"%s","description":"Fixture",
                "source_name":"Revenue %d","source_type":"Revenue account",
                "destination_name":"Expense %d","destination_type":"Expense account"}]}}
                """.formatted(id, id, type, source, destination, date, amount, currency, source, destination));
    }
}
