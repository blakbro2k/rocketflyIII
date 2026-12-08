package com.asg.rocketflyiii.firefly.services;

import com.asg.rocketflyiii.access.WebAccess.Scope;
import com.asg.rocketflyiii.firefly.api.FireflyClient;
import com.asg.rocketflyiii.firefly.dto.AccountActivity;
import com.asg.rocketflyiii.firefly.dto.FireflyPage;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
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

    public void requireAuditableAccount(long id, LocalDate date) {
        var type = client.getDatedAccount(id, date).path("type").asString("");
        if (!type.equals("asset") && !type.equals("liability") && !type.equals("liabilities")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select an asset or liability account");
        }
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
