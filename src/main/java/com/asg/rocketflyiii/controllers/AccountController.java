package com.asg.rocketflyiii.controllers;

import com.asg.rocketflyiii.access.WebAccess.Scope;
import com.asg.rocketflyiii.firefly.dto.AccountActivity;
import com.asg.rocketflyiii.firefly.services.FireflyAccountService;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Set;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

@RestController
public class AccountController {

    private final FireflyAccountService accounts;

    public AccountController(FireflyAccountService accounts) {
        this.accounts = accounts;
    }

    @GetMapping("/api/accounts")
    public List<JsonNode> getAccounts(
            @RequestAttribute Scope scope, @RequestParam(defaultValue = "asset") String type) {
        if (!Set.of("asset", "liability").contains(type)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported account type");
        }
        return scope.visible("account", accounts.getAccounts(type));
    }

    private void requireAsset(long id) {
        if (accounts.getAccounts("asset").stream().noneMatch(item -> Long.toString(id).equals(item.path("id").asText("")))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Reconciliation requires an asset account");
        }
    }

    public record AuditSelection(long accountId, LocalDate start, LocalDate end, String openingDate) {}

    @GetMapping("/api/accounts/{id}/reconciliation")
    public AuditSelection selectAudit(
            @PathVariable long id,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate start,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate end) {
        requireAsset(id);
        if (end.isBefore(start)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "End date precedes start date");
        }
        return new AuditSelection(id, start, end, accounts.openingDate(id, end));
    }

    @GetMapping("/api/accounts/{id}/reconciliation/ledger")
    public List<FireflyAccountService.LedgerEntry> reconciliationLedger(
            @RequestAttribute Scope scope,
            @PathVariable long id,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate start,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate end,
            @RequestParam(defaultValue = "2") int tolerance) {
        requireAsset(id);
        if (end.isBefore(start) || tolerance < 0 || tolerance > 7) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid reconciliation period or tolerance");
        }
        return accounts.auditLedger(id, start, end, tolerance, scope).entries();
    }

    public record MappingAccount(String id, String name, String type) {}

    @GetMapping("/api/accounts/{id}/reconciliation/counterparties")
    public List<MappingAccount> counterparties(@RequestAttribute Scope scope, @PathVariable long id) {
        requireAsset(id);
        return scope.visible("account", accounts.getAllAccounts()).stream()
                .filter(item -> !Long.toString(id).equals(item.path("id").asText("")))
                .map(item -> new MappingAccount(item.path("id").asText(""),
                        item.path("attributes").path("name").asText(""),
                        item.path("attributes").path("type").asText("")))
                .filter(account -> !account.id().isBlank() && !account.name().isBlank())
                .toList();
    }

    @PostMapping("/api/accounts/{id}/reconciliation/counterparties")
    public MerchantSuggestions.Result suggest(@RequestAttribute Scope scope, @PathVariable long id,
            @RequestBody MerchantSuggestions.Request request) {
        return MerchantSuggestions.resolve(counterparties(scope, id), request);
    }

    @GetMapping("/api/accounts/{id}/activity")
    public AccountActivity activity(
            @RequestAttribute Scope scope,
            @PathVariable long id,
            @RequestParam @DateTimeFormat(pattern = "uuuu-MM") YearMonth month) {
        return accounts.activity(id, month, scope);
    }
}
