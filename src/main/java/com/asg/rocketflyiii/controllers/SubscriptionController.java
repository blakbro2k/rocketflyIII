package com.asg.rocketflyiii.controllers;

import com.asg.rocketflyiii.access.WebAccess.Scope;
import com.asg.rocketflyiii.firefly.api.FireflyClient;
import com.asg.rocketflyiii.firefly.dto.FireflyPage;
import java.math.BigDecimal;
import java.math.MathContext;
import java.time.YearMonth;
import java.util.*;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

@RestController
public class SubscriptionController {
    private final FireflyClient client;

    public SubscriptionController(FireflyClient client) {
        this.client = client;
    }

    @GetMapping("/api/subscriptions")
    public List<?> getSubscriptions(
            @RequestAttribute Scope scope,
            @RequestParam(required = false) @DateTimeFormat(pattern = "uuuu-MM") YearMonth month) {
        if (!hasAccountAccess(scope)) return List.of();
        var bills = month != null
                ? FireflyPage.collect(page -> client.getSubscriptionsPage(month, page))
                : FireflyPage.collect(client::getSubscriptionsPage);
        if (scope.admin()) return bills;
        List<Map<String, Object>> result = new ArrayList<>();
        for (var bill : bills) {
            long id = bill.path("id").asLong(0);
            if (id <= 0) continue;
            var payments = payments(id, scope);
            if (!payments.isEmpty()) {
                result.add(Map.of("id", Long.toString(id), "attributes",
                        scopedBill(bill.path("attributes"), payments, month)));
            }
        }
        return result;
    }

    @GetMapping("/api/subscriptions/{id}")
    public Object getSubscription(
            @RequestAttribute Scope scope,
            @PathVariable long id,
            @RequestParam @DateTimeFormat(pattern = "uuuu-MM") YearMonth month) {
        if (scope.admin()) return client.getSubscription(id, month);
        var payments = authorizedPayments(id, scope);
        return scopedBill(client.getSubscription(id, month), payments, month);
    }

    public record Summary(
            Object bill,
            BigDecimal annualAverage,
            BigDecimal overallAverage,
            List<String> rules) {}

    @GetMapping("/api/subscriptions/{id}/summary")
    public Summary summary(
            @RequestAttribute Scope scope,
            @PathVariable long id,
            @RequestParam @DateTimeFormat(pattern = "uuuu-MM") YearMonth month) {
        // Establish access before reading bill details or rules for a restricted profile.
        var restrictedPayments = scope.admin() ? null : authorizedPayments(id, scope);
        var bill = client.getSubscription(id, month);
        var linkedPayments = scope.admin() ? payments(id, scope) : restrictedPayments;
        var currency = bill.path("currency_code").asString("");
        var year = month.getYear() + "-";
        BigDecimal annual = BigDecimal.ZERO;
        BigDecimal overall = BigDecimal.ZERO;
        int annualCount = 0;
        int count = 0;
        for (var split : linkedPayments) {
            var value = paymentAmount(split, currency);
            if (value == null) continue;
            var amount = value.negate();
            overall = overall.add(amount);
            count++;
            if (split.path("date").asString("").startsWith(year)) {
                annual = annual.add(amount);
                annualCount++;
            }
        }
        var rules =
                scope.admin() ? FireflyPage.collect(page -> client.getSubscriptionRules(id, page)).stream()
                        .map(rule -> rule.path("attributes").path("title").asString(""))
                        .filter(title -> !title.isBlank())
                        .toList() : List.<String>of();
        return new Summary(scope.admin() ? bill : scopedBill(bill, linkedPayments, month),
                average(annual, annualCount), average(overall, count), rules);
    }

    private static boolean hasAccountAccess(Scope scope) {
        return scope.admin() || scope.grants().stream().anyMatch(grant -> grant.kind().equals("account"));
    }

    private List<JsonNode> authorizedPayments(long id, Scope scope) {
        if (!hasAccountAccess(scope)) throw denied();
        var payments = payments(id, scope);
        if (payments.isEmpty()) throw denied();
        return payments;
    }

    private List<JsonNode> payments(long id, Scope scope) {
        List<JsonNode> result = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (var group : FireflyPage.collect(page -> client.getSubscriptionTransactions(id, page))) {
            for (var split : group.path("attributes").path("transactions")) {
                if (!Long.toString(id).equals(split.path("bill_id").asText(""))) continue;
                String source = split.path("source_id").asText("");
                if (!scope.admin() && (source.isBlank() || !scope.allows("account", source))) continue;
                String journal = split.path("transaction_journal_id").asText("");
                if (!journal.isBlank() && !seen.add(journal)) continue;
                result.add(split);
            }
        }
        return result;
    }

    private static BigDecimal paymentAmount(JsonNode split, String currency) {
        if (currency.isBlank()) return null;
        String field;
        if (currency.equals(split.path("currency_code").asText(""))) field = "amount";
        else if (currency.equals(split.path("foreign_currency_code").asText(""))) field = "foreign_amount";
        else return null;
        if (split.path(field).isMissingNode() || split.path(field).isNull()) return null;
        return new BigDecimal(split.path(field).asText("")).abs();
    }

    private record PaidDate(String date, BigDecimal amount, String currency_code) {}

    private Map<String, Object> scopedBill(JsonNode bill, List<JsonNode> payments, YearMonth month) {
        Map<String, Object> result = new LinkedHashMap<>();
        // Allowlist definition metadata; never forward unscoped paid dates, totals, forecasts or rules.
        for (String key : List.of("name", "active", "currency_code", "repeat_freq", "skip")) {
            if (bill.has(key)) result.put(key, bill.get(key));
        }
        result.put("scoped", true);
        String currency = bill.path("currency_code").asText("");
        List<BigDecimal> amounts = payments.stream().map(split -> paymentAmount(split, currency))
                .filter(Objects::nonNull).toList();
        result.put("amount_min", amounts.stream().min(BigDecimal::compareTo).orElse(null));
        result.put("amount_max", amounts.stream().max(BigDecimal::compareTo).orElse(null));
        result.put("amount_avg", average(amounts.stream().reduce(BigDecimal.ZERO, BigDecimal::add), amounts.size()));
        List<PaidDate> dates = new ArrayList<>();
        for (var split : payments) {
            String date = split.path("date").asText("");
            if (month != null && !date.startsWith(month + "-")) continue;
            String paymentCurrency = split.path("currency_code").asText("");
            var amount = paymentAmount(split, paymentCurrency);
            if (amount != null && !date.isBlank()) dates.add(new PaidDate(date, amount, paymentCurrency));
        }
        result.put("paid_dates", dates);
        return result;
    }

    private static ResponseStatusException denied() {
        return new ResponseStatusException(HttpStatus.FORBIDDEN, "Subscription access denied");
    }

    private BigDecimal average(BigDecimal total, int count) {
        return count == 0 ? null : total.divide(BigDecimal.valueOf(count), MathContext.DECIMAL64);
    }
}
