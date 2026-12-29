package com.asg.rocketflyiii.access;

import java.util.Map;
import com.asg.rocketflyiii.firefly.services.CurrencyCatalog;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
public class CurrencyDisplayController {
    private final JdbcTemplate db;

    private final CurrencyCatalog catalog;

    public CurrencyDisplayController(JdbcTemplate db, CurrencyCatalog catalog) {
        this.catalog = catalog;
        this.db = db;
    }

    public record Display(boolean symbols, Map<String, CurrencyCatalog.Definition> currencies) {}
    public record Preference(Boolean symbols) {}

    @GetMapping("/api/me/currency-display")
    public Display display(@RequestAttribute AccessStore.Profile profile) {
        return new Display(Boolean.TRUE.equals(db.queryForObject(
                "SELECT currency_symbols FROM rf_profile WHERE username = ?",
                Boolean.class, profile.username())), catalog.definitions());
    }

    @PutMapping("/api/me/currency-display")
    public void preference(@RequestAttribute AccessStore.Profile profile, @RequestBody Preference value) {
        if (value.symbols() == null) throw AccessStore.bad("Choose a currency display.");
        db.update("UPDATE rf_profile SET currency_symbols = ? WHERE username = ?",
                value.symbols(), profile.username());
    }
}
