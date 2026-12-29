package com.asg.rocketflyiii.firefly.services;

import com.asg.rocketflyiii.firefly.api.FireflyClient;
import java.time.Clock;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public final class CurrencyCatalog {
    public record Definition(String symbol, int decimals) {}

    private final FireflyClient client;
    private final Clock clock;
    private long expires;
    private Map<String, Definition> cached = Map.of();

    @Autowired
    public CurrencyCatalog(FireflyClient client) {
        this(client, Clock.systemUTC());
    }

    CurrencyCatalog(FireflyClient client, Clock clock) {
        this.client = client;
        this.clock = clock;
    }

    // Only instance-wide metadata is shared. Never cache a user's preferences or a partial refresh.
    public synchronized Map<String, Definition> definitions() {
        if (clock.millis() < expires) return cached;
        var next = new HashMap<String, Definition>();
        try {
            int pages = 1;
            for (int page = 1; page <= pages; page++) {
                var response = client.getCurrenciesPage(page);
                var meta = response.meta().pagination();
                if (page == 1) pages = meta.total_pages();
                if (pages < 1 || pages > 100 || meta.total_pages() != pages || meta.current_page() != page)
                    throw new IllegalStateException("Inconsistent currency pagination");
                for (var item : response.data()) {
                    var fields = item.path("attributes");
                    var code = fields.path("code").asText("").strip().toUpperCase(Locale.ROOT);
                    var symbol = fields.path("symbol").asText("").strip();
                    var digits = fields.path("decimal_places").asText("");
                    if (code.isBlank() || code.length() > 32 || !digits.matches("[0-9]|1[0-2]")) continue;
                    if (next.put(code, new Definition(symbol, Integer.parseInt(digits))) != null)
                        throw new IllegalStateException("Duplicate currency code");
                }
            }
            cached = Map.copyOf(next);
            expires = clock.millis() + 300_000;
        } catch (RuntimeException unavailable) {
            cached = Map.of();
            expires = clock.millis() + 15_000;
        }
        return cached;
    }
}
