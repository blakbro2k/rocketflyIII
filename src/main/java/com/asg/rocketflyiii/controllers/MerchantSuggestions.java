package com.asg.rocketflyiii.controllers;

import com.asg.rocketflyiii.controllers.AccountController.MappingAccount;
import com.asg.rocketflyiii.firefly.services.FireflyAccountService;
import java.text.Normalizer;
import java.util.*;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

final class MerchantSuggestions {
    record Item(int line, String description, boolean outgoing) {}
    record Prior(String description, String id) {}
    record Request(List<Item> rows, List<Prior> history) {}
    record Suggestion(int line, String name, List<String> ids, boolean automatic) {}
    record Result(List<MappingAccount> accounts, List<Suggestion> suggestions) {}

    private static final Pattern PAYMENT = Pattern.compile(
            "(?i)^(?:PreApproved Payment Bill User Payment|Mass Pay Payment|General Payment|Subscription Payment|Express Checkout Payment):\\s*");
    private static final Pattern TRAILER = Pattern.compile(
            "(?i)PayPal Balance\\s|ID:\\s*[a-z0-9-]{8,64}\\s*$|\\d+\\.\\d{2}\\s+[a-z]{3}\\s+X\\s+\\d");

    static String merchant(String raw) {
        String text = raw.strip();
        var prefix = PAYMENT.matcher(text);
        if (!prefix.find()) return text;
        String rest = text.substring(prefix.end());
        var trailer = TRAILER.matcher(rest);
        if (trailer.find()) rest = rest.substring(0, trailer.start());
        return rest.strip().replaceAll("\\s+", " ");
    }

    static String key(String name) {
        return Normalizer.normalize(name, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{N}]+", " ").strip()
                .replaceFirst(" (?:llc|inc|ltd|corp|limited|incorporated)$", "");
    }

    static Result resolve(List<MappingAccount> accounts, Request request) {
        if (request.rows() == null || request.rows().size() > 10000 || request.history() == null
                || request.history().size() > 20000) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        Map<String, MappingAccount> allowed = new HashMap<>();
        Map<String, Set<String>> exact = new HashMap<>(), prefixes = new HashMap<>();
        for (var a : accounts) {
            if (!Set.of("expense", "revenue").contains(a.type().toLowerCase(Locale.ROOT))
                    && !FireflyAccountService.isReconciliationType(a.type())) continue;
            allowed.put(a.id(), a);
            String k = key(a.name());
            exact.computeIfAbsent(k, x -> new LinkedHashSet<>()).add(a.id());
            int space = k.indexOf(' ');
            if (space >= 3) prefixes.computeIfAbsent(k.substring(0, space), x -> new LinkedHashSet<>()).add(a.id());
        }
        for (var prior : request.history()) {
            if (prior == null || prior.description() == null || !allowed.containsKey(prior.id())) continue;
            exact.computeIfAbsent(key(merchant(prior.description())), x -> new LinkedHashSet<>()).add(prior.id());
        }
        var results = new ArrayList<Suggestion>();
        for (var row : request.rows()) {
            if (row == null || row.description() == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            String name = merchant(row.description());
            String k = key(name);
            var ids = k.isEmpty() ? Set.<String>of() : exact.getOrDefault(k, Set.of());
            // Opposite-direction accounts cannot receive this assignment. Keep
            // transfers as competing candidates and never auto-select a prefix.
            String expected = row.outgoing() ? "expense" : "revenue";
            var compatible = ids.stream().filter(id -> {
                String type = allowed.get(id).type();
                return type.equalsIgnoreCase(expected) || FireflyAccountService.isReconciliationType(type);
            }).limit(61).toList();
            boolean auto = compatible.size() == 1 && allowed.get(compatible.get(0)).type().equalsIgnoreCase(expected);
            if (!compatible.isEmpty()) ids = new LinkedHashSet<>(compatible);
            if (ids.isEmpty()) ids = prefixes.getOrDefault(k, Set.of());
            results.add(new Suggestion(row.line(), name, ids.stream().limit(60).toList(), auto));
        }
        return new Result(accounts, results);
    }
}
