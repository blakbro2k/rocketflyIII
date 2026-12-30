package com.asg.rocketflyiii.controllers;

import com.asg.rocketflyiii.access.AccessStore.Profile;
import com.asg.rocketflyiii.access.WebAccess.Scope;
import com.asg.rocketflyiii.firefly.api.FireflyClient;
import com.asg.rocketflyiii.firefly.services.FireflyAccountService;
import com.asg.rocketflyiii.config.FireflyProperties;
import java.math.BigDecimal;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import org.springframework.dao.DuplicateKeyException;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class ReconciliationHistory {
    private static final String PATH = "/api/accounts/{id}/reconciliation/history";
    private final JdbcClient db;
    private final FireflyClient client;
    private final FireflyAccountService accounts;

    private final String fireflyUrl;

    static String webUrl(String raw) {
        if (raw == null) return null;
        try {
            var uri = URI.create(raw);
            if (uri.getHost() != null && ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))
                    && uri.getUserInfo() == null && uri.getQuery() == null && uri.getFragment() == null)
                return raw.replaceAll("/+$", "");
        } catch (IllegalArgumentException ignored) {
            // The journal search remains available without a browser URL.
        }
        return null;
    }

    public ReconciliationHistory(JdbcClient db, FireflyClient client, FireflyAccountService accounts,
            FireflyProperties properties) {
        this.fireflyUrl = webUrl(properties.baseUrl());
        this.db = db;
        this.client = client;
        this.accounts = accounts;
    }

    public record Row(LocalDate date, String amount, String description, String journal, boolean possible, Boolean repeat, String currency) {
        public Row(LocalDate date, String amount, String description, String journal, boolean possible, Boolean repeat) {
            this(date, amount, description, journal, possible, repeat, null);
        }
    }
    public record Audit(LocalDate start, LocalDate end, String currency, int tolerance, String closing, LocalDate balanceDate, List<Row> rows) {}
    public record Summary(long checkedAt, LocalDate start, LocalDate end, String currency, int tolerance,
            LocalDate balanceDate, int bankRows, int matched, int possible, int additional, String bankClose, String ledgerClose,
            String bankOpen, String ledgerOpen, String outcome) {}
    public record History(List<Summary> recent, Summary lastSuccess) {}

    // Historical comparisons remain intact. A legacy CSV match covers only its dated cutoff.
    private static final String COMPLETED = """
            outcome IN ('Reconciled', 'Matched through CSV')
            AND balance_date BETWEEN period_start AND period_end
            AND (balance_date = period_end OR outcome = 'Matched through CSV')
            AND matched = bank_rows AND possible = 0 AND additional = 0
            AND bank_close = ledger_close AND bank_open = ledger_open
            """;

    private List<Summary> summaries(long id) {
        return db.sql("SELECT * FROM rf_reconciliation WHERE account_id=? AND " + COMPLETED
                + " ORDER BY run_id DESC LIMIT 10").param(id)
                .query((rs, i) -> new Summary(rs.getLong("checked_at"), rs.getDate("period_start").toLocalDate(),
                    rs.getDate("balance_date").toLocalDate(), rs.getString("currency"), rs.getInt("tolerance"),
                    rs.getDate("balance_date").toLocalDate(), rs.getInt("bank_rows"), rs.getInt("matched"), rs.getInt("possible"), rs.getInt("additional"),
                    rs.getString("bank_close"), rs.getString("ledger_close"), rs.getString("bank_open"),
                    rs.getString("ledger_open"), rs.getString("outcome"))).list();
    }

    private void requireAsset(long id) {
        require(accounts.getAccounts("asset").stream().anyMatch(item -> Long.toString(id).equals(item.path("id").asText(""))));
    }

    @GetMapping("/api/accounts/{id}/reconciliation/audit-tag")
    public Map<String, String> auditTag(@PathVariable long id,
            @RequestParam String name, @RequestParam String stamp,
            @RequestParam(defaultValue = "") String retained) {
        requireAsset(id);
        require(name.matches("[A-Za-z0-9-]{1,20}") && stamp.matches("[0-9]{4}-[0-9]{2}-[0-9]{2} @ [0-9]{2}-[0-9]{2}"));
        try {
            java.time.LocalDateTime.parse(stamp, java.time.format.DateTimeFormatter.ofPattern("uuuu-MM-dd '@' HH-mm").withResolverStyle(java.time.format.ResolverStyle.STRICT));
        } catch (java.time.DateTimeException ex) {
            require(false);
        }
        String base = "Audit-" + name + "-" + stamp;
        require(retained.isEmpty() || retained.matches(java.util.regex.Pattern.quote(base) + "(-[0-9]{2,5})?"));
        Set<String> tags = new HashSet<>();
        int page = 1;
        while (true) {
            var result = client.getTagsPage(page);
            for (var item : result.data()) {
                String tag = item.path("attributes").path("tag").asText("");
                require(!tag.isBlank());
                tags.add(tag.toLowerCase(Locale.ROOT));
            }
            if (page >= result.meta().pagination().total_pages()) break;
            if (++page > 10000) throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Too many tag pages");
        }
        String candidate = retained.isEmpty() ? base : retained;
        if (retained.isEmpty()) {
            int suffix = 2;
            while (tags.contains(candidate.toLowerCase(Locale.ROOT))) {
                require(suffix <= 99999);
                candidate = base + "-" + String.format(Locale.ROOT, "%02d", suffix++);
            }
        }
        return Map.of("tag", candidate);
    }

    public record MatchedPeriod(String accountId, LocalDate start, LocalDate through, String currency) {}

    @GetMapping("/api/me/reconciliation/matches")
    public List<MatchedPeriod> matches(@RequestAttribute Scope scope) {
        if (!scope.canReconcile()) return List.of();
        return db.sql("""
                SELECT account_id, period_start, balance_date, currency FROM rf_reconciliation
                WHERE run_id IN (
                    SELECT MAX(run_id) FROM rf_reconciliation
                    WHERE %s
                    GROUP BY account_id
                )
                """.formatted(COMPLETED)).query((rs, i) -> new MatchedPeriod(rs.getString("account_id"),
                        rs.getDate("period_start").toLocalDate(), rs.getDate("balance_date").toLocalDate(),
                        rs.getString("currency"))).list().stream()
                .filter(period -> scope.allows("account", period.accountId())).toList();
    }

    @GetMapping(PATH)
    public History history(@PathVariable long id) {
        requireAsset(id);
        var recent = summaries(id);
        return new History(recent, recent.isEmpty() ? null : recent.getFirst());
    }

    private static void require(boolean valid) {
        if (!valid) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid or stale comparison");
    }

    private static BigDecimal money(String value) {
        try {
            return BalanceCheck.exactAmount(value);
        } catch (IllegalArgumentException ex) {
            throw new ResponseStatusException(HttpStatus.valueOf(422), "Unsupported amount precision");
        }
    }

    private BigDecimal balance(tools.jackson.databind.JsonNode account, LocalDate date, String currency) {
        if (!currency.equals(account.path("currency_code").asText(""))
                || !date.toString().equals(account.path("current_balance_date").asText("").split("T", 2)[0])) return null;
        String value = account.path("current_balance").asText("");
        return value.isBlank() ? null : money(value);
    }

    private static boolean descriptionMatches(Row row, String description, String date) {
        String stored = normalize(description);
        return stored.equals(normalize(row.description()))
                || (row.date().toString().equals(date)
                        && stored.equals(normalize(row.description().replace("\r", "").replace("\n", ""))));
    }

    private static String normalize(String text) {
        return text.strip().replaceAll("(?U)\\s+", " ").toLowerCase(Locale.ROOT);
    }

    public record Result(String outcome, String bankOpen, String ledgerOpen, String bankClose,
            String ledgerClose, String difference, boolean noOpening, boolean boundary, int additional,
            String openingDate, boolean initialIncluded, List<String> running, String fireflyUrl, List<FireflyAccountService.LedgerEntry> ledger,
            ReconciliationGuidanceService.Guidance guidance) {}

    private static String plain(BigDecimal amount) {
        return amount == null ? null : amount.toPlainString();
    }

    // Same account and utility authorization as verification, without any history writes.
    @PostMapping(value = PATH, params = "projection")
    public StatementBalances.Projection project(@RequestBody StatementBalances.Selection selection) {
        // This operation only evaluates the supplied snapshot. Never fetch all accounts per checkbox.
        return StatementBalances.project(selection);
    }

    @PostMapping(value = PATH, params = "!projection")
    public Result verify(@PathVariable long id, @RequestAttribute Scope scope, @RequestAttribute Profile profile,
            @RequestBody Audit audit) {
        requireAsset(id);
        var start = audit.start();
        var end = audit.end();
        require(start != null && end != null && !end.isBefore(start) && audit.tolerance() >= 0
                && audit.tolerance() <= 7 && audit.rows() != null && audit.rows().size() <= 10000
                && audit.currency() != null && !audit.currency().isBlank() && audit.currency().length() <= 32);
        var asOf = audit.balanceDate();
        require(end.equals(asOf) && audit.closing() != null);
        var close = money(audit.closing());
        var snapshot = accounts.auditLedger(id, start, end, audit.tolerance(), scope);
        var ledger = snapshot.entries();
        var remaining = new HashMap<String, FireflyAccountService.LedgerEntry>();
        for (var entry : ledger) {
            require(audit.currency().equals(entry.currency()));
            remaining.put(entry.journal(), entry);
        }
        boolean mixed = false;
        int matched = 0, possible = 0, repeats = 0;
        var missingNet = BigDecimal.ZERO;
        boolean boundary = false;
        for (var row : audit.rows()) {
            require(row != null && row.date() != null && !row.date().isBefore(start) && !row.date().isAfter(asOf)
                    && row.description() != null);
            var currency = row.currency() == null ? audit.currency() : row.currency();
            require(!currency.isBlank() && currency.length() <= 32);
            boolean foreign = !currency.equals(audit.currency());
            mixed |= foreign;
            var amount = money(row.amount());
            if (row.journal() == null) {
                if (row.possible()) possible++;
                else {
                    if (!foreign) missingNet = missingNet.add(amount);
                    if (Boolean.TRUE.equals(row.repeat())) repeats++;
                }
                continue;
            }
            var entry = remaining.remove(row.journal());
            if (!(entry != null && !row.possible() && (foreign
                    ? currency.equals(entry.alternateCurrency()) && entry.alternateAmount() != null && amount.compareTo(money(entry.alternateAmount())) == 0
                    : amount.compareTo(money(entry.amount())) == 0)
                    && descriptionMatches(row, entry.description(), entry.date())))
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Ledger match changed");
            var date = LocalDate.parse(entry.date());
            require(Math.abs(ChronoUnit.DAYS.between(row.date(), date)) <= audit.tolerance());
            boundary |= date.isBefore(start) || date.isAfter(asOf);
            matched++;
        }
        int additional = 0;
        var extraNet = BigDecimal.ZERO;
        for (var entry : remaining.values()) {
            var date = LocalDate.parse(entry.date());
            if (date.isBefore(start) || date.isAfter(end)) continue;
            additional++;
            extraNet = extraNet.add(money(entry.amount()));
        }
        var prior = start.minusDays(1);
        var ledgerOpen = balance(client.getDatedAccount(id, prior), prior, audit.currency());
        if (snapshot.initial() != null && ledgerOpen != null)
            ledgerOpen = ledgerOpen.add(money(snapshot.initial().toPlainString()));
        var statement = mixed ? null : StatementBalances.calculate(audit.rows(), ledgerOpen, close);
        var open = mixed ? null : statement.impliedOpening();
        var last = client.getDatedAccount(id, asOf);
        require(audit.currency().equals(last.path("currency_code").asText("")));
        var ledgerClose = balance(last, asOf, audit.currency());
        boolean noOpening = last.path("opening_balance_date").asText("").isBlank();
        int missing = audit.rows().size() - matched - possible;
        var check = new BalanceCheck(open, ledgerOpen, close, ledgerClose, missing, possible,
                possible == 0 ? additional : 0, boundary);
        String outcome = mixed ? "Mixed currencies" : check.outcome();
        if ("Reconciled".equals(outcome)) {
            recordCompletion(id, profile.username(), audit, open, close);
        }
        return new Result(outcome, plain(open), plain(ledgerOpen), plain(close), plain(ledgerClose),
                plain(BalanceCheck.difference(close, ledgerClose)), noOpening, boundary, additional,
                last.path("opening_balance_date").asText(""), snapshot.initial() != null, mixed ? List.of() : statement.running(), scope.admin() ? fireflyUrl : null, ledger,
                mixed ? new ReconciliationGuidanceService.Guidance("warning", "Mixed currencies detected.",
                        List.of("Check each amount and currency against your statement before importing."),
                        "Transactions are compared in their original currencies. The closing balance remains unverified.", null, null)
                        : ReconciliationGuidanceService.explain(check, additional, extraNet, missingNet, repeats));
    }

    // A repeat check must still read the ledger. Deduplicate only after verification.
    private void recordCompletion(long id, String user, Audit audit, BigDecimal open, BigDecimal close) {
        String key = completionKey(audit, open, close);
        int count = audit.rows().size();
        try {
            db.sql("""
                    INSERT INTO rf_reconciliation (account_id, username, checked_at, period_start, period_end,
                        balance_date, currency, tolerance, bank_rows, matched, possible, additional, bank_close,
                        ledger_close, bank_open, ledger_open, outcome, completion_key)
                    SELECT ?,?,?,?,?,?,?,?,?,?,0,0,?,?,?,?,'Reconciled',? WHERE NOT EXISTS (
                        SELECT 1 FROM rf_reconciliation WHERE account_id=? AND
                            (completion_key=? OR (completion_key IS NULL AND period_start=? AND balance_date=?
                            AND currency=? AND bank_rows=? AND bank_open=? AND bank_close=? AND %s))
                    )
                    """.formatted(COMPLETED))
                    .params(id, user, System.currentTimeMillis(), audit.start(), audit.end(), audit.balanceDate(),
                            audit.currency(), audit.tolerance(), count, count, close, close, open, open, key,
                            id, key, audit.start(), audit.balanceDate(), audit.currency(), count, open, close)
                    .update();
        } catch (DuplicateKeyException race) {
            // A concurrent verifier may have saved the identical completion first.
            if (db.sql("SELECT COUNT(*) FROM rf_reconciliation WHERE account_id=? AND completion_key=?")
                    .params(id, key).query(Long.class).single() == 0) throw race;
        }
    }

    private static String completionKey(Audit audit, BigDecimal open, BigDecimal close) {
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            var header = List.of(audit.start(), audit.end(), audit.currency(),
                    open.stripTrailingZeros(), close.stripTrailingZeros());
            digest.update(header.toString().getBytes(StandardCharsets.UTF_8));
            // Frame fields separately, sort by journal and retain no raw statement rows.
            audit.rows().stream().sorted(Comparator.comparing(Row::journal)).forEach(row -> {
                for (var field : List.of(row.journal(), row.date().toString(),
                        money(row.amount()).stripTrailingZeros().toPlainString(), normalize(row.description()))) {
                    byte[] bytes = field.getBytes(StandardCharsets.UTF_8);
                    digest.update(java.nio.ByteBuffer.allocate(4).putInt(bytes.length).array());
                    digest.update(bytes);
                }
            });
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
