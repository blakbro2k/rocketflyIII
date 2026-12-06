package com.asg.rocketflyiii.firefly.services;

import com.asg.rocketflyiii.access.WebAccess.Scope;
import com.asg.rocketflyiii.firefly.api.FireflyClient;
import com.asg.rocketflyiii.firefly.dto.FireflyPage;
import com.fasterxml.jackson.annotation.JsonFormat;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

@Service
public class TransferDetectionService {
    private static final int WINDOW = 2;
    private static final int MAX_SUGGESTIONS = 5000;
    private final FireflyClient client;
    private final FireflyAccountService accounts;

    public TransferDetectionService(FireflyClient client, FireflyAccountService accounts) {
        this.client = client;
        this.accounts = accounts;
    }

    public record AccountRef(String id, String name, String type) {}

    public record Leg(String journalId, String groupId, String account, String accountId, LocalDate date,
                      String description, @JsonFormat(shape = JsonFormat.Shape.STRING) BigDecimal amount,
                      String currency, AccountRef originalSource, AccountRef originalDestination) {}

    public record Suggestion(Leg withdrawal, Leg deposit, long daysApart, boolean competing,
                             boolean recordedTransferOverlap) {}

    private record Entry(Leg leg, String source, String destination, String type) {}

    private record Key(BigDecimal amount, String currency, LocalDate date) {
        static Key of(Leg leg, LocalDate date) {
            return new Key(leg.amount().stripTrailingZeros(), leg.currency(), date);
        }
    }

    private record Pair(Entry withdrawal, Entry deposit) {}

    public List<Suggestion> detect(Scope scope, LocalDate start, LocalDate end) {
        if (start.isAfter(end) || ChronoUnit.DAYS.between(start, end) > 365)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a valid range of up to 366 days");
        Map<String, AccountRef> visible = new LinkedHashMap<>();
        for (String type : List.of("asset", "liability")) {
            for (var account : scope.visible("account", accounts.getAccounts(type))) {
                String id = account.path("id").asText("");
                if (!id.isBlank()) visible.put(id, new AccountRef(id, account.path("attributes").path("name").asText(""), type));
            }
        }
        if (visible.size() < 2) return List.of();
        Map<String, Entry> entries = new LinkedHashMap<>();
        for (String id : visible.keySet()) {
            var groups = FireflyPage.collect(page -> client.getAccountTransactions(Long.parseLong(id), start, end, page));
            for (var group : groups) {
                var splits = group.path("attributes").path("transactions");
                if (!splits.isArray()) throw invalid();
                for (var split : splits) {
                    var entry = entry(id, group, split, visible, scope, start, end);
                    if (entry != null) entries.putIfAbsent(entry.leg().journalId(), entry);
                }
            }
        }
        return match(entries.values());
    }

    private static Entry entry(String owner, JsonNode group, JsonNode split, Map<String, AccountRef> visible, Scope scope,
                               LocalDate start, LocalDate end) {
        String type = split.path("type").asText("");
        String source = split.path("source_id").asText("");
        String destination = split.path("destination_id").asText("");
        // Only the authorized asset/liability side of a withdrawal or deposit is exposed.
        if (type.equals("withdrawal") && !owner.equals(source)) return null;
        if (type.equals("deposit") && !owner.equals(destination)) return null;
        if (type.equals("transfer") && (!owner.equals(source) || !visible.containsKey(destination))) return null;
        if (!Set.of("withdrawal", "deposit", "transfer").contains(type)) return null;
        try {
            LocalDate date = LocalDate.parse(split.path("date").asText("").split("T", 2)[0]);
            if (date.isBefore(start) || date.isAfter(end)) return null;
            BigDecimal amount = new BigDecimal(split.path("amount").asText("")).abs();
            String currency = split.path("currency_code").asText("");
            String journal = split.path("transaction_journal_id").asText("");
            String groupId = group.path("id").asText("");
            if (amount.signum() == 0) return null;
            if (currency.isBlank() || journal.isBlank() || groupId.isBlank()) throw invalid();
            return new Entry(new Leg(journal, groupId, visible.get(owner).name(), owner, date,
                    split.path("description").asText(""), amount, currency,
                    accountRef(split, "source", source, visible, scope),
                    accountRef(split, "destination", destination, visible, scope)), source, destination, type);
        } catch (java.time.DateTimeException | NumberFormatException ex) {
            throw invalid();
        }
    }

    private static AccountRef accountRef(JsonNode split, String side, String id,
                                         Map<String, AccountRef> visible, Scope scope) {
        if (visible.containsKey(id)) return visible.get(id);
        if (!scope.allows("account", id)) return new AccountRef(null, null, null);
        return new AccountRef(id, split.path(side + "_name").asText(""),
                split.path(side + "_type").asText(""));
    }

    private static List<Suggestion> match(Collection<Entry> entries) {
        Map<Key, List<Entry>> deposits = new HashMap<>();
        Map<Key, List<Entry>> transfers = new HashMap<>();
        for (Entry entry : entries) {
            var index = entry.type().equals("deposit") ? deposits : entry.type().equals("transfer") ? transfers : null;
            if (index != null) index.computeIfAbsent(Key.of(entry.leg(), entry.leg().date()), ignored -> new ArrayList<>()).add(entry);
        }
        List<Pair> pairs = new ArrayList<>();
        Map<String, Integer> counts = new HashMap<>();
        for (Entry withdrawal : entries) {
            if (!withdrawal.type().equals("withdrawal")) continue;
            for (int offset = -WINDOW; offset <= WINDOW; offset++) {
                for (Entry deposit : deposits.getOrDefault(Key.of(withdrawal.leg(), withdrawal.leg().date().plusDays(offset)), List.of())) {
                    if (withdrawal.source().equals(deposit.destination()) || withdrawal.leg().groupId().equals(deposit.leg().groupId())) continue;
                    if (pairs.size() == MAX_SUGGESTIONS)
                        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Too many possible matches; choose a shorter range");
                    pairs.add(new Pair(withdrawal, deposit));
                    counts.merge(withdrawal.leg().journalId(), 1, Integer::sum);
                    counts.merge(deposit.leg().journalId(), 1, Integer::sum);
                }
            }
        }
        return pairs.stream().map(pair -> {
            Leg withdrawal = pair.withdrawal().leg();
            Leg deposit = pair.deposit().leg();
            boolean overlap = false;
            for (int offset = -WINDOW; offset <= WINDOW; offset++) {
                for (Entry transfer : transfers.getOrDefault(Key.of(withdrawal, withdrawal.date().plusDays(offset)), List.of())) {
                    if (transfer.source().equals(pair.withdrawal().source())
                            && transfer.destination().equals(pair.deposit().destination())
                            && Math.abs(ChronoUnit.DAYS.between(transfer.leg().date(), deposit.date())) <= WINDOW) overlap = true;
                }
            }
            return new Suggestion(withdrawal, deposit, Math.abs(ChronoUnit.DAYS.between(withdrawal.date(), deposit.date())),
                    counts.get(withdrawal.journalId()) > 1 || counts.get(deposit.journalId()) > 1, overlap);
        }).sorted(Comparator.comparing((Suggestion suggestion) -> suggestion.withdrawal().date())
                .thenComparing(suggestion -> suggestion.withdrawal().journalId())
                .thenComparing(suggestion -> suggestion.deposit().journalId())).toList();
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Unexpected Firefly III transaction data");
    }
}
