package com.asg.rocketflyiii.firefly.services;

import com.asg.rocketflyiii.access.WebAccess.Scope;
import com.asg.rocketflyiii.firefly.api.FireflyClient;
import com.asg.rocketflyiii.firefly.dto.AccountActivity;
import com.asg.rocketflyiii.firefly.dto.FireflyPage;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.time.YearMonth;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

@Service
public class FireflyAccountService {

    private final FireflyClient client;

    public FireflyAccountService(FireflyClient client) {
        this.client = client;
    }

    /**
     * Retrieves all account pages from Firefly III.
     *
     * @return accounts collected from every page
     */
    public List<JsonNode> getAllAccounts() {
        return FireflyPage.collect(client::getAccountsPage);
    }

    public List<JsonNode> getAssetAccounts() {
        return getAccounts("asset");
    }

    public List<JsonNode> getAccounts(String type) {
        return FireflyPage.collect(page -> client.getAccountsPage(type, page));
    }

    public static boolean isLiabilityType(String type) {
        return Set.of("liability", "liabilities", "debt", "loan", "mortgage")
                .contains(type.toLowerCase(Locale.ROOT));
    }

    public static boolean isReconciliationType(String type) {
        return "asset".equalsIgnoreCase(type) || isLiabilityType(type);
    }

    public void requireReconciliationAccount(long id) {
        String accountId = Long.toString(id);
        for (String type : List.of("asset", "liability")) {
            if (getAccounts(type).stream().anyMatch(item -> accountId.equals(item.path("id").asText("")))) return;
        }
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select an asset or liability account");
    }

    public String openingDate(long id, LocalDate date) {
        return auditableAccount(id, date).path("opening_balance_date").asText("");
    }

    private JsonNode auditableAccount(long id, LocalDate date) {
        var account = client.getDatedAccount(id, date);
        var type = account.path("type").asString("");
        if (!isReconciliationType(type)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select an asset or liability account");
        }
        return account;
    }

    public record LedgerEntry(String journal, String date, String description, String currency, String amount,
            String counterpartyId, String groupId, String type, String counterpartyName, String counterpartyType,
            String alternateCurrency, String alternateAmount) {
        public LedgerEntry(String journal, String date, String description, String currency, String amount,
                String counterpartyId, String groupId, String type, String counterpartyName, String counterpartyType) {
            this(journal, date, description, currency, amount, counterpartyId, groupId, type, counterpartyName, counterpartyType, null, null);
        }
    }

    public List<LedgerEntry> ledger(long id, LocalDate start, LocalDate end, Scope scope) {
        return auditLedger(id, start, end, 0, scope).entries();
    }

    public record AuditLedger(List<LedgerEntry> entries, BigDecimal initial) {}

    public AuditLedger auditLedger(long id, LocalDate firstDay, LocalDate lastDay, int tolerance, Scope scope) {
        var start = firstDay.minusDays(tolerance);
        var end = lastDay.plusDays(tolerance);
        String owner = Long.toString(id);
        var account = auditableAccount(id, end);
        String currency = account.path("currency_code").asText("");
        if (currency.isBlank()) throw incomplete();
        var entries = new ArrayList<LedgerEntry>();
        var groups = new HashSet<String>();
        var journals = new HashSet<String>();
        var page = client.getAccountTransactions(id, start, end, 1);
        var first = page.meta().pagination();
        for (int number = 1; number <= first.total_pages(); number++) {
            if (number > 1) page = client.getAccountTransactions(id, start, end, number);
            var pagination = page.meta().pagination();
            if (pagination.current_page() != number || pagination.total() != first.total()
                    || pagination.total_pages() != first.total_pages()
                    || pagination.count() != page.data().size()) throw incomplete();
            for (var group : page.data()) {
                String groupId = group.path("id").asText("");
                var splits = group.path("attributes").path("transactions");
                if (groupId.isBlank() || !groups.add(groupId) || !splits.isArray() || splits.isEmpty()) throw incomplete();
                for (var split : splits) {
                    boolean outgoing = owner.equals(split.path("source_id").asText(""));
                    boolean incoming = owner.equals(split.path("destination_id").asText(""));
                    if (!incoming && !outgoing) continue;
                    String journal = split.path("transaction_journal_id").asText("");
                    if (journal.isBlank() || !journals.add(journal)) throw incomplete();
                    String field = "amount";
                    if (!currency.equals(split.path("currency_code").asText(""))) {
                        if (!currency.equals(split.path("foreign_currency_code").asText(""))) throw incomplete();
                        field = "foreign_amount";
                    }
                    try {
                        var date = LocalDate.parse(split.path("date").asText("").split("T", 2)[0]);
                        var amount = new BigDecimal(split.path(field).asText(""));
                        if (outgoing) amount = incoming ? BigDecimal.ZERO : amount.negate();
                        if (!date.isBefore(start) && !date.isAfter(end)) {
                            String other = split.path(outgoing ? "destination_id" : "source_id").asText("");
                            boolean visible = scope.allows("account", other);
                            String side = outgoing ? "destination_" : "source_";
                            String prefix = field.equals("amount") ? "foreign_" : "";
                            String alternateCurrency = split.path(prefix + "currency_code").asText("");
                            String alternateAmount = null;
                            if (!alternateCurrency.isBlank() && !currency.equals(alternateCurrency)
                                    && split.path(prefix + "amount").asText("").matches("-?[0-9]+(\\.[0-9]+)?")) {
                                var otherAmount = new BigDecimal(split.path(prefix + "amount").asText());
                                alternateAmount = (outgoing ? incoming ? BigDecimal.ZERO : otherAmount.negate() : otherAmount).toPlainString();
                            }
                            entries.add(new LedgerEntry(journal, date.toString(), split.path("description").asText(""),
                                    currency, amount.toPlainString(), visible ? other : null,
                                    scope.admin() ? groupId : null, split.path("type").asText(""),
                                    visible ? split.path(side + "name").asText("") : null,
                                    visible ? split.path(side + "type").asText("") : null, alternateCurrency, alternateAmount));
                        }
                    } catch (NumberFormatException | java.time.DateTimeException ex) {
                        throw incomplete();
                    }
                }
            }
        }
        if (groups.size() != first.total()) throw incomplete();
        // Only an unambiguous first-day seed belongs in the opening snapshot.
        // Keep ordinary same-day activity and ambiguous entries available for review.
        String date = firstDay.toString();
        if (date.equals(account.path("opening_balance_date").asText("").split("T", 2)[0])) {
            var seeds = entries.stream().filter(e -> date.equals(e.date())
                    && e.type().matches("(?i)opening[ _-]?balance")).toList();
            if (seeds.size() == 1) {
                var seed = seeds.getFirst();
                entries.remove(seed);
                return new AuditLedger(entries, new BigDecimal(seed.amount()));
            }
        }
        return new AuditLedger(entries, null);
    }

    private static ResponseStatusException incomplete() {
        return new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Incomplete Firefly account history");
    }

    public AccountActivity activity(long id, YearMonth month, Scope scope) {
        var account = client.getDatedAccount(id, month.atEndOfMonth());
        return AccountActivity.from(
                scope,
                id,
                month,
                account,
                FireflyPage.collect(page -> client.getAccountTransactions(id, month, page)));
    }
}
