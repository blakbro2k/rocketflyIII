package com.asg.rocketflyiii.access;

import java.util.Map;
import java.util.TreeMap;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
public class CurrencyDisplayController {
    private final JdbcTemplate db;

    public CurrencyDisplayController(JdbcTemplate db) {
        this.db = db;
    }

    public record Display(boolean symbols, Map<String, String> overrides) {}
    public record Preference(Boolean symbols) {}
    public record OverrideValue(String symbol) {}

    @GetMapping("/api/me/currency-display")
    public Display display(@RequestAttribute AccessStore.Profile profile) {
        var overrides = new TreeMap<String, String>();
        db.query("SELECT code, symbol FROM rf_currency_symbol",
                (org.springframework.jdbc.core.RowCallbackHandler) row -> {
                    overrides.put(row.getString(1), row.getString(2));
                });
        return new Display(Boolean.TRUE.equals(db.queryForObject(
                "SELECT currency_symbols FROM rf_profile WHERE username = ?",
                Boolean.class, profile.username())), overrides);
    }

    @PutMapping("/api/me/currency-display")
    public void preference(@RequestAttribute AccessStore.Profile profile, @RequestBody Preference value) {
        if (value.symbols() == null) throw AccessStore.bad("Choose a currency display.");
        db.update("UPDATE rf_profile SET currency_symbols = ? WHERE username = ?",
                value.symbols(), profile.username());
    }

    @PutMapping("/api/admin/currency-symbols/{code}")
    public void override(@PathVariable String code, @RequestBody OverrideValue value) {
        if (!code.matches("[A-Z]{3}") || value.symbol() == null)
            throw AccessStore.bad("Enter a currency code and symbol.");
        String symbol = value.symbol().strip();
        if (symbol.length() > 16 || symbol.chars().anyMatch(Character::isISOControl))
            throw AccessStore.bad("Choose a short printable symbol.");
        if (symbol.isEmpty()) db.update("DELETE FROM rf_currency_symbol WHERE code = ?", code);
        else db.update("MERGE INTO rf_currency_symbol (code, symbol) KEY(code) VALUES (?, ?)", code, symbol);
    }
}
