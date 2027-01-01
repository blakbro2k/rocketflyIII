package com.asg.rocketflyiii.access;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.asg.rocketflyiii.config.FireflyProperties;
import com.asg.rocketflyiii.firefly.api.FireflyClient;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.client.match.MockRestRequestMatchers;
import org.springframework.test.web.client.response.MockRestResponseCreators;
import org.springframework.web.client.RestClient;
import com.asg.rocketflyiii.firefly.dto.*;
import jakarta.servlet.Filter;
import java.nio.file.*;
import java.time.YearMonth;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:access-test;DB_CLOSE_DELAY=-1")
class ProfileAccessTest {
    @TempDir static Path directory;

    @DynamicPropertySource
    static void data(DynamicPropertyRegistry props) {
        props.add("rocketfly.data-dir", directory::toString);
    }

    @Autowired WebApplicationContext context;

    @Autowired
    @Qualifier("springSecurityFilterChain")
    Filter security;

    @Autowired AccessStore store;
    @Autowired Passwords passwords;
    @Autowired org.springframework.jdbc.core.simple.JdbcClient recoveryDb;
    @MockitoBean ProfileMail mail;
    @MockitoBean FireflyClient firefly;
    MockMvc mvc;
    ObjectMapper json = new ObjectMapper();
    static final String PASSWORD = "demo-test-password";

    @Test
    void reconciliationUsesOnlyReadRequestsToFirefly() {
        var builder = RestClient.builder();
        var server = MockRestServiceServer.bindTo(builder).build();
        var client = new FireflyClient(builder, new FireflyProperties("https://example.invalid", ""));
        String page = """
                {"data":[],"meta":{"pagination":{"total":0,"count":0,"per_page":50,"current_page":1,"total_pages":1}}}
                """;
        String dated = """
                {"data":{"attributes":{"type":"asset","currency_code":"USD"}}}
                """;
        for (var body : List.of(page, page, dated, page, page)) {
            server.expect(MockRestRequestMatchers.method(HttpMethod.GET))
                    .andRespond(MockRestResponseCreators.withSuccess(body, MediaType.APPLICATION_JSON));
        }
        var date = java.time.LocalDate.of(2025, 1, 31);
        client.getAccountsPage("asset", 1);
        client.getAccountsPage(1);
        client.getDatedAccount(101, date);
        client.getAccountTransactions(101, date, date, 1);
        client.getTagsPage(1);
        server.verify();
    }

    @BeforeEach
    void prepare() {
        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(security).build();
    }

    MockHttpServletRequestBuilder withToken(
            MockHttpServletRequestBuilder request, MockHttpSession session) throws Exception {
        var response =
                mvc.perform(get("/api/csrf").session(session))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse();
        var csrf = json.readTree(response.getContentAsString());
        return request.session(session)
                .header(csrf.path("header").asString(), csrf.path("token").asString());
    }

    MockHttpSession login(String username, String password) throws Exception {
        var session = new MockHttpSession();
        mvc.perform(
                        withToken(
                                post("/login")
                                        .param("username", username)
                                        .param("password", password),
                                session))
                .andExpect(redirectedUrl("/"));
        return session;
    }

    void claim(String token, String password, int status) throws Exception {
        mvc.perform(
                        withToken(
                                post("/api/setup")
                                        .contentType("application/json")
                                        .content(
                                                json.writeValueAsString(
                                                        Map.of(
                                                                "token",
                                                                token,
                                                                "username",
                                                                "owner",
                                                                "password",
                                                                password))),
                                new MockHttpSession()))
                .andExpect(status().is(status));
    }

    @Test
    void recoveryRequiresWorkingMail() throws Exception {
        mvc.perform(get("/login").servletPath("/login"))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("Please contact your administrator.")))
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("recover.html"))));
        mvc.perform(get("/api/recovery/available")).andExpect(content().string("false"));
        passwordPost(new MockHttpSession(), "/api/recovery/request", Map.of("username", "demo"), 503);
        when(mail.enabled()).thenReturn(true);
        mvc.perform(get("/login").servletPath("/login"))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("recover.html")));
        mvc.perform(get("/api/recovery/available")).andExpect(content().string("true"));
    }

    @Test
    void restrictedActivityKeepsAmountsAndHidesUngrantedResourceNames() throws Exception {
        var scope = new WebAccess.Scope(false, Set.of(new AccessStore.Grant("account", "7")));
        var group = json.readTree("""
                {"attributes":{"transactions":[{"budget_id":"12","budget_name":"Private budget",
                "date":"2026-11-01","type":"transfer","description":"Transfer","amount":"200",
                "currency_code":"USD","source_id":"9","source_name":"Business","destination_id":"7",
                "destination_name":"Checking","running_balance":"800"}]}}
                """);
        var month = YearMonth.of(2026, 11);
        var account = json.readTree("""
                {"currency_code":"USD","current_balance":"500","name":"Checking"}
                """);
        var entry = AccountActivity.from(scope, 7, month, account, List.of(group)).transactions().getFirst();
        assertEquals("Checking", entry.destination());
        assertNull(entry.source());
        assertNull(entry.budget());
        assertEquals(new java.math.BigDecimal("200"), entry.amount());

        var budgetScope = new WebAccess.Scope(false, Set.of(new AccessStore.Grant("budget", "12")));
        var budget = BudgetActivity.from(budgetScope, 12, month, List.of(), List.of(group));
        var transfer = budget.transactions().getFirst();
        assertNull(transfer.source());
        assertNull(transfer.destination());
        assertNull(transfer.runningBalance());
        assertEquals(entry.amount(), budget.currencies().getFirst().transfers());
    }

    @Test
    void bootstrapAssignGrantRevokeAndRecover() throws Exception {
        mvc.perform(get("/")).andExpect(redirectedUrl("/setup.html"));
        mvc.perform(get("/api/budgets").servletPath("/api/budgets"))
                .andExpect(status().isUnauthorized());
        Files.writeString(directory.resolve("setup-token"), "first-token");
        claim("wrong", PASSWORD, 403);
        claim("first-token", PASSWORD, 200);
        claim("first-token", PASSWORD, 403);
        mvc.perform(get("/login").servletPath("/login"))
                .andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("name=\"password\"")));
        var admin = login("owner", PASSWORD);
        mvc.perform(get("/api/admin/profiles").session(admin)).andExpect(status().isOk());
        var familyInput =
                new AccessStore.RoleInput("Family", Set.of(new AccessStore.Grant("budget", "12")));
        mvc.perform(
                        withToken(
                                post("/api/admin/roles")
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(familyInput)),
                                admin))
                .andExpect(status().isOk());
        var role =
                store.roles().stream()
                        .filter(r -> r.name().equals("Family"))
                        .findFirst()
                        .orElseThrow();
        mvc.perform(
                        withToken(
                                post("/api/admin/profiles")
                                        .contentType("application/json")
                                        .content(
                                                json.writeValueAsString(
                                                        Map.of(
                                                                "username",
                                                                "family",
                                                                "password",
                                                                PASSWORD,
                                                                "roleId",
                                                                role.id()))),
                                admin))
                .andExpect(status().isOk());
        var family = login("family", PASSWORD);
        for (var session : List.of(admin, family)) {
            mvc.perform(get("/version.json").session(session))
                    .andExpect(status().isOk())
                    .andExpect(
                            jsonPath("$.version")
                                    .value(
                                            org.hamcrest.Matchers.matchesPattern(
                                                    "\\d+\\.\\d+\\.\\d+(?:-SNAPSHOT)?")));
        }
        for (String page : List.of("/profiles.html", "/roles.html", "/system.html")) {
            mvc.perform(get(page).session(family)).andExpect(status().isForbidden());
            mvc.perform(get(page).session(admin)).andExpect(status().isOk());
        }
        mvc.perform(get("/display.html").session(family)).andExpect(status().isOk());
        mvc.perform(get("/display.html").session(admin)).andExpect(status().isOk());
        String symbolPath = "/api/admin/currency-symbols/USD";
        String displayPath = "/api/me/currency-display";
        when(firefly.getCurrenciesPage(1)).thenReturn(new FireflyPage(List.of(json.readTree("""
                {"attributes":{"code":"TEST","symbol":"T$","decimal_places":4}}
                """)), new FireflyMeta(new FireflyPagination(1, 1, 50, 1, 1))));
        for (var user : List.of(admin, family)) {
            mvc.perform(withToken(put(symbolPath).contentType("application/json")
                            .content("{\"symbol\":\"US$\"}"), user))
                    .andExpect(status().is4xxClientError());
        }
        mvc.perform(withToken(put(displayPath).contentType("application/json")
                        .content("{\"symbols\":true}"), family))
                .andExpect(status().isOk());
        mvc.perform(get(displayPath).session(family)).andExpect(status().isOk())
                .andExpect(jsonPath("$.symbols").value(true))
                .andExpect(jsonPath("$.currencies.TEST.symbol").value("T$"))
                .andExpect(jsonPath("$.currencies.TEST.decimals").value(4))
                .andExpect(jsonPath("$.overrides").doesNotExist());
        mvc.perform(get(displayPath).session(admin)).andExpect(status().isOk())
                .andExpect(jsonPath("$.symbols").value(false))
                .andExpect(jsonPath("$.currencies.TEST.decimals").value(4));
        mvc.perform(get("/api/me").session(family))
                .andExpect(jsonPath("$.roleName").value("Family"));
        mvc.perform(get("/api/admin/resources").session(family)).andExpect(status().isForbidden());
        mvc.perform(get("/api/subscriptions").session(family))
                .andExpect(status().isOk()).andExpect(content().string("[]"));
        mvc.perform(get("/api/subscriptions/7").param("month", "2026-11").session(family))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/subscriptions/7/summary").param("month", "2026-11").session(family))
                .andExpect(status().isForbidden());
        when(firefly.getAccountsPage("asset", 1)).thenReturn(new FireflyPage(
                List.of(json.readTree("{\"id\":\"101\",\"attributes\":{\"type\":\"asset\"}}")),
                new FireflyMeta(new FireflyPagination(1, 1, 50, 1, 1))));
        when(firefly.getAccountsPage("liability", 1)).thenReturn(new FireflyPage(
                List.of(json.readTree("""
                        {"id":"404","attributes":{"type":"liabilities","name":"Synthetic Mortgage"}}
                        """)), new FireflyMeta(new FireflyPagination(1, 1, 50, 1, 1))));
        String audit = "/api/accounts/101/reconciliation";
        String day = "2025-01-31";
        when(firefly.getDatedAccount(101, java.time.LocalDate.parse(day)))
                .thenReturn(json.readTree("{\"type\":\"asset\"}"));
        mvc.perform(get(audit).param("start", day).param("end", day).session(admin))
                .andExpect(status().isOk()).andExpect(jsonPath("$.end").value(day));
        mvc.perform(get(audit).param("start", "2025-02-01").param("end", day).session(admin))
                .andExpect(status().isBadRequest());
        for (var grants : List.of(Set.of(new AccessStore.Grant("account", "101")),
                Set.of(AccessStore.Grant.RECONCILIATION))) {
            store.saveRole(role.id(), new AccessStore.RoleInput("Family", grants));
            mvc.perform(get(audit + "/history").session(family)).andExpect(status().isForbidden());
            mvc.perform(withToken(post(audit + "/history").contentType("application/json").content("{}"), family))
                    .andExpect(status().isForbidden());
            mvc.perform(get(audit + "/ledger").param("start", day).param("end", day).session(family))
                    .andExpect(status().isForbidden());
            mvc.perform(get(audit).param("start", day).param("end", day).session(family))
                    .andExpect(status().isForbidden());
        }
        store.saveRole(role.id(), new AccessStore.RoleInput("Family",
                Set.of(AccessStore.Grant.RECONCILIATION, new AccessStore.Grant("account", "101"))));
        mvc.perform(get(audit).param("start", day).param("end", day).session(family))
                .andExpect(status().isOk());
        mvc.perform(get("/api/accounts/102/reconciliation").param("start", day).param("end", day).session(family))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/accounts/102/reconciliation").param("start", day).param("end", day).session(admin))
                .andExpect(status().isBadRequest());
        when(firefly.getAccountsPage(1)).thenReturn(new FireflyPage(List.of(
                json.readTree("""
                        {"id":"101","attributes":{"name":"Checking","type":"asset"}}
                        """),
                json.readTree("""
                        {"id":"202","attributes":{"name":"Grocer","type":"expense"}}
                        """),
                json.readTree("""
                        {"id":"303","attributes":{"name":"Private","type":"revenue"}}
                        """)), new FireflyMeta(new FireflyPagination(3, 3, 50, 1, 1))));
        String mortgageAudit = "/api/accounts/404/reconciliation";
        var mortgageDay = java.time.LocalDate.parse(day);
        when(firefly.getDatedAccount(404, mortgageDay)).thenReturn(json.readTree("""
                {"type":"liabilities","currency_code":"USD","opening_balance_date":"2024-12-31",
                "current_balance":"-900","current_balance_date":"2025-01-31"}
                """));
        when(firefly.getAccountTransactions(404, mortgageDay, mortgageDay, 1)).thenReturn(
                new FireflyPage(List.of(json.readTree("""
                        {"id":"9","attributes":{"transactions":[{"transaction_journal_id":"9",
                        "source_id":"101","destination_id":"404","source_name":"Checking","source_type":"asset",
                        "type":"withdrawal","amount":"100","currency_code":"USD","date":"2025-01-31",
                        "description":"Mortgage payment"}]}}
                        """)), new FireflyMeta(new FireflyPagination(1, 1, 50, 1, 1))));
        mvc.perform(get("/api/accounts").param("type", "liability").session(family))
                .andExpect(status().isOk()).andExpect(content().string("[]"));
        mvc.perform(get(mortgageAudit).param("start", day).param("end", day).session(family))
                .andExpect(status().isForbidden());
        store.saveRole(role.id(), new AccessStore.RoleInput("Family",
                Set.of(AccessStore.Grant.RECONCILIATION, new AccessStore.Grant("account", "404"))));
        mvc.perform(get("/api/accounts").param("type", "liability").session(family))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value("404"));
        mvc.perform(get(mortgageAudit).param("start", day).param("end", day).session(family))
                .andExpect(status().isOk());
        mvc.perform(get(mortgageAudit + "/history").session(family)).andExpect(status().isOk());
        var mortgageLedger = get(mortgageAudit + "/ledger").param("start", day).param("end", day)
                .param("tolerance", "0");
        mvc.perform(mortgageLedger.session(family)).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].amount").value("100")).andExpect(jsonPath("$[0].counterpartyId").doesNotExist());
        mvc.perform(get(mortgageAudit + "/counterparties").session(family))
                .andExpect(status().isOk()).andExpect(content().string("[]"));
        store.saveRole(role.id(), new AccessStore.RoleInput("Family",
                Set.of(AccessStore.Grant.RECONCILIATION, new AccessStore.Grant("account", "404"),
                        new AccessStore.Grant("account", "101"))));
        mvc.perform(mortgageLedger.session(family)).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].counterpartyId").value("101"));
        mvc.perform(get(mortgageAudit + "/counterparties").session(family))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value("101"));
        when(firefly.getDatedAccount(404, mortgageDay.minusDays(1))).thenReturn(json.readTree("""
                {"type":"liabilities","currency_code":"USD","current_balance":"-1000","current_balance_date":"2025-01-30"}
                """));
        String mortgagePayload = """
                {"start":"2025-01-31","end":"2025-01-31","currency":"USD","tolerance":0,"closing":"-900",
                "balanceDate":"2025-01-31","rows":[{"date":"2025-01-31","description":"Mortgage payment",
                "amount":"100","journal":"9","possible":false}]}
                """;
        mvc.perform(withToken(post(mortgageAudit + "/history").contentType("application/json")
                        .content(mortgagePayload), family))
                .andExpect(status().isOk()).andExpect(jsonPath("$.outcome").value("Reconciled"));
        store.saveRole(role.id(), new AccessStore.RoleInput("Family",
                Set.of(AccessStore.Grant.RECONCILIATION, new AccessStore.Grant("account", "101"))));
        mvc.perform(mortgageLedger.session(family)).andExpect(status().isForbidden());
        mvc.perform(get(mortgageAudit + "/counterparties").session(family)).andExpect(status().isForbidden());
        mvc.perform(get(mortgageAudit + "/history").session(family)).andExpect(status().isForbidden());
        mvc.perform(withToken(post(mortgageAudit + "/history").contentType("application/json")
                        .content(mortgagePayload), family)).andExpect(status().isForbidden());
        String counterpartiesPath = audit + "/counterparties";
        mvc.perform(get(counterpartiesPath).session(family)).andExpect(status().isOk()).andExpect(content().string("[]"));
        store.saveRole(role.id(), new AccessStore.RoleInput("Family",
                Set.of(AccessStore.Grant.RECONCILIATION, new AccessStore.Grant("account", "101"),
                        new AccessStore.Grant("account", "202"))));
        mvc.perform(get(counterpartiesPath).session(family)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value("202")).andExpect(jsonPath("$[0].name").value("Grocer"));
        mvc.perform(get("/api/accounts/303/reconciliation/counterparties").session(family))
                .andExpect(status().isForbidden());
        store.saveRole(role.id(), new AccessStore.RoleInput("Family",
                Set.of(AccessStore.Grant.RECONCILIATION, new AccessStore.Grant("account", "101"))));
        mvc.perform(get(counterpartiesPath).session(family)).andExpect(status().isOk()).andExpect(content().string("[]"));
        String tagPath = audit + "/audit-tag";
        String stamp = "2025-01-31 @ 12-45";
        String baseTag = "Audit-Demo-" + stamp;
        when(firefly.getTagsPage(1)).thenReturn(new FireflyPage(
                List.of(json.readTree("""
                        {"attributes":{"tag":"audit-demo-2025-01-31 @ 12-45"}}
                        """)), new FireflyMeta(new FireflyPagination(2, 1, 1, 1, 2))));
        when(firefly.getTagsPage(2)).thenReturn(new FireflyPage(
                List.of(json.readTree("""
                        {"attributes":{"tag":"Audit-Demo-2025-01-31 @ 12-45-02"}}
                        """)), new FireflyMeta(new FireflyPagination(2, 1, 1, 2, 2))));
        mvc.perform(get(tagPath).param("name", "Demo").param("stamp", stamp).session(family))
                .andExpect(status().isOk()).andExpect(jsonPath("$.tag").value(baseTag + "-03"));
        mvc.perform(get(tagPath).param("name", "Demo").param("stamp", stamp)
                        .param("retained", baseTag + "-02").session(family))
                .andExpect(status().isOk()).andExpect(jsonPath("$.tag").value(baseTag + "-02"));
        mvc.perform(get(tagPath).param("name", "bad name").param("stamp", stamp).session(family))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/accounts/303/reconciliation/audit-tag")
                        .param("name", "Demo").param("stamp", stamp).session(family))
                .andExpect(status().isForbidden());
        var asOf = java.time.LocalDate.parse(day);
        when(firefly.getDatedAccount(101, asOf)).thenReturn(json.readTree("""
                {"type":"asset","currency_code":"USD","current_balance":"25.000000000000","current_balance_date":"2025-01-31T12:00:00Z"}
                """));
        when(firefly.getDatedAccount(101, asOf.minusDays(1))).thenReturn(json.readTree("""
                {"type":"asset","currency_code":"USD","current_balance":"25.000000000000","current_balance_date":"2025-01-30T12:00:00Z"}
                """));
        when(firefly.getAccountTransactions(101, asOf, asOf, 1)).thenReturn(
                new FireflyPage(List.of(), new FireflyMeta(new FireflyPagination(0, 0, 50, 1, 1))));
        String payload = """
                {"start":"2025-01-31","end":"2025-01-31","currency":"USD","tolerance":0,"closing":"25","balanceDate":"2025-01-31","rows":[]}
                """;
        String missing = payload.replace("\"25\"", "\"30\"").replace("[]", """
                [{"date":"2025-01-31","description":"","amount":"5","possible":false}]
                """);
        for (String failed : List.of(payload.replace("\"25\"", "\"22\""), missing,
                missing.replace("false", "true"))) {
            mvc.perform(withToken(post(audit + "/history").contentType("application/json").content(failed), family))
                    .andExpect(status().isOk());
        }
        mvc.perform(get(audit + "/history").session(family)).andExpect(status().isOk())
                .andExpect(jsonPath("$.recent").isEmpty()).andExpect(jsonPath("$.lastSuccess").isEmpty());
        mvc.perform(withToken(post(audit + "/history").contentType("application/json").content(payload), family))
                .andExpect(status().isOk()).andExpect(jsonPath("$.outcome").value("Reconciled"));
        mvc.perform(withToken(post(audit + "/history").contentType("application/json").content(payload), family))
                .andExpect(status().isOk()).andExpect(jsonPath("$.outcome").value("Reconciled"));
        mvc.perform(withToken(post(audit + "/history").contentType("application/json")
                        .content(payload.replace("\"25\"", "null")), family))
                .andExpect(status().isBadRequest());
        mvc.perform(withToken(post(audit + "/history").contentType("application/json")
                        .content(payload.replace("\"balanceDate\":\"2025-01-31\"", "\"balanceDate\":null")), family))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/me/reconciliation/matches").session(family))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].accountId").value("101"))
                .andExpect(jsonPath("$[0].through").value(day));
        mvc.perform(get(audit + "/history").session(admin)).andExpect(status().isOk())
                .andExpect(jsonPath("$.recent[0].outcome").value("Reconciled"))
                .andExpect(jsonPath("$.lastSuccess.outcome").value("Reconciled"));
        mvc.perform(get(audit + "/history").session(family)).andExpect(jsonPath("$.recent.length()").value(1));
        // A real post-import check must see the journal and both dated balances.
        when(firefly.getAccountTransactions(101, asOf, asOf, 1)).thenReturn(new FireflyPage(
                List.of(json.readTree("""
                        {"id":"17","attributes":{"transactions":[{"transaction_journal_id":"19",
                        "date":"2025-01-31","amount":"5","currency_code":"USD","destination_id":"101",
                        "source_id":"201","description":"Refund"}]}}
                        """)), new FireflyMeta(new FireflyPagination(1, 1, 50, 1, 1))));
        when(firefly.getDatedAccount(101, asOf)).thenReturn(json.readTree("""
                {"type":"asset","currency_code":"USD","current_balance":"30","current_balance_date":"2025-01-31"}
                """));
        mvc.perform(withToken(post(audit + "/history").contentType("application/json").content(payload), family))
                .andExpect(status().isOk()).andExpect(jsonPath("$.outcome").value("Unreconciled"));
        mvc.perform(get(audit + "/history").session(family)).andExpect(jsonPath("$.recent.length()").value(1));
        String imported = missing.replace("\"description\":\"\"", "\"description\":\"Refund\",\"journal\":\"19\"");
        for (String body : List.of(imported, imported.replace("\"30\"", "\"30.00\""))) {
            mvc.perform(withToken(post(audit + "/history").contentType("application/json").content(body), family))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.outcome").value("Reconciled"));
        }
        mvc.perform(get(audit + "/history").session(family))
                .andExpect(jsonPath("$.recent.length()").value(2)).andExpect(jsonPath("$.lastSuccess.matched").value(1));
        verifySubscriptionGrants(admin, family, role.id());
        mvc.perform(get("/api/accounts/12/activity?month=2026-11").session(family))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/budgets/13/activity?month=2026-11").session(family))
                .andExpect(status().isForbidden());
        var meta = new FireflyMeta(new FireflyPagination(2, 2, 50, 1, 1));
        when(firefly.getBudgetsPage(1))
                .thenReturn(
                        new FireflyPage(
                                List.of(
                                        json.readTree("{\"id\":\"12\"}"),
                                        json.readTree("{\"id\":\"13\"}")),
                                meta));
        mvc.perform(get("/api/budgets").session(family))
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value("12"));
        var empty = new FireflyPage(List.of(), meta);
        when(firefly.getAccountsPage("asset", 1)).thenReturn(empty);
        when(firefly.getAccountsPage("liability", 1)).thenReturn(empty);
        String transferPath = "/api/utilities/transfers";
        mvc.perform(get(transferPath).servletPath(transferPath)
                        .param("start", "2026-11-01").param("end", "2026-11-30"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get(transferPath).session(family)
                        .param("start", "2026-11-01").param("end", "2026-11-30"))
                .andExpect(status().isForbidden());
        store.saveRole(role.id(), new AccessStore.RoleInput("Family",
                Set.of(AccessStore.Grant.TRANSFERS, new AccessStore.Grant("budget", "12"))));
        for (var session : List.of(admin, family)) {
            mvc.perform(get(transferPath).session(session)
                            .param("start", "2026-11-01").param("end", "2026-11-30"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.length()").value(0));
        }
        mvc.perform(get(transferPath).session(family)
                        .param("start", "2026-11-30").param("end", "2026-11-01"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/admin/resources").session(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].kind").value("budget"));
        when(firefly.getBudgetLimits(12, YearMonth.of(2026, 11), 1)).thenReturn(empty);
        when(firefly.getBudgetTransactions(12, YearMonth.of(2026, 11), 1)).thenReturn(empty);
        mvc.perform(get("/api/budgets/12/activity?month=2026-11").session(family))
                .andExpect(status().isOk());
        mvc.perform(
                        withToken(
                                put("/api/admin/roles/" + role.id())
                                        .contentType("application/json")
                                        .content(
                                                json.writeValueAsString(
                                                        new AccessStore.RoleInput(
                                                                "Family", Set.of()))),
                                admin))
                .andExpect(status().isOk());
        mvc.perform(get("/api/budgets/12/activity?month=2026-11").session(family))
                .andExpect(status().isForbidden());
        mvc.perform(withToken(delete("/api/admin/roles/" + role.id()), admin))
                .andExpect(status().isConflict());
        mvc.perform(delete("/api/admin/roles/" + role.id()).session(admin))
                .andExpect(status().isForbidden());
        String path = "/api/admin/profiles/family";
        String inactive = json.writeValueAsString(Map.of("roleId", role.id(), "active", false));
        mvc.perform(withToken(put(path).contentType("application/json").content(inactive), family))
                .andExpect(status().isForbidden());
        mvc.perform(withToken(put(path).contentType("application/json").content(inactive), admin))
                .andExpect(status().isOk());
        mvc.perform(get("/api/me").session(family)).andExpect(status().isUnauthorized());
        mvc.perform(withToken(post("/login").param("username", "family").param("password", PASSWORD),
                        new MockHttpSession()))
                .andExpect(redirectedUrl("/login?error"));
        mvc.perform(withToken(put("/api/admin/profiles/owner").contentType("application/json")
                        .content(inactive), admin))
                .andExpect(status().isBadRequest());
        String active = json.writeValueAsString(Map.of("roleId", role.id(), "active", true));
        mvc.perform(withToken(put(path).contentType("application/json").content(active), admin))
                .andExpect(status().isOk());
        mvc.perform(get("/api/me").session(login("family", PASSWORD)))
                .andExpect(jsonPath("$.active").value(true));
        for (String username : List.of("family", "owner")) {
            var signedIn = login(username, PASSWORD);
            mvc.perform(post("/logout").session(signedIn)).andExpect(status().isForbidden());
            var response = mvc.perform(get("/api/csrf").session(signedIn)).andReturn().getResponse();
            var token = json.readTree(response.getContentAsString());
            mvc.perform(post("/logout").session(signedIn)
                            .param(token.path("parameter").asString(), token.path("token").asString()))
                    .andExpect(redirectedUrl("/login"));
            assertTrue(signedIn.isInvalid());
            mvc.perform(get("/api/me").servletPath("/api/me")).andExpect(status().isUnauthorized());
        }
        Files.writeString(directory.resolve("setup-token"), "recovery-token");
        claim("recovery-token", "replacement-password", 403);
        assertTrue(store.profile("owner").rootAdmin());
        var user = login("family", PASSWORD);
        String endpoint = "/api/admin/profiles/family/";
        var current = Map.of("current", PASSWORD);
        passwordPost(user, endpoint + "temporary", current, 403);
        passwordPost(admin, "/api/admin/profiles/owner/temporary", current, 403);
        passwordPost(admin, endpoint + "temporary", Map.of("current", "incorrect"), 403);
        var generated = passwordPost(admin, endpoint + "temporary", current, 200);
        String temporary = json.readTree(generated).path("password").asString();
        mvc.perform(get("/api/me").session(user)).andExpect(status().isUnauthorized());
        var restricted = new MockHttpSession();
        mvc.perform(withToken(post("/login").param("username", "family").param("password", temporary), restricted))
                .andExpect(redirectedUrl("/password.html"));
        mvc.perform(get("/api/accounts").session(restricted)).andExpect(status().isForbidden());
        passwordPost(restricted, "/api/me/password",
                Map.of("current", temporary, "password", "new-family-password"), 200);
        var changed = login("family", "new-family-password");
        passwordPost(admin, endpoint + "password", Map.of("current", PASSWORD, "password", PASSWORD), 200);
        mvc.perform(get("/api/me").session(changed)).andExpect(status().isUnauthorized());
        passwordPost(admin, endpoint + "email", Map.of("current", PASSWORD, "email", "test@example.org"), 200);
        passwords.issue("owner");
        verify(mail, never()).sendReset(anyString(), anyString());
        passwords.issue("family");
        var capture = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(mail).sendReset(eq("test@example.org"), capture.capture());
        var reset = Map.of("token", capture.getValue(), "password", "after-recovery");
        var beforeReset = login("family", PASSWORD);
        assertEquals(1, recoveryDb.sql("UPDATE rf_recovery SET expires=0 WHERE digest=?")
                .param(Passwords.digest(capture.getValue())).update());
        passwordPost(new MockHttpSession(), "/api/recovery/finish", reset, 400);
        mvc.perform(get("/api/me").session(beforeReset)).andExpect(status().isOk());
        passwords.issue("family");
        verify(mail, times(2)).sendReset(eq("test@example.org"), capture.capture());
        reset = Map.of("token", capture.getValue(), "password", "after-recovery");
        passwordPost(new MockHttpSession(), "/api/recovery/finish", reset, 200);
        mvc.perform(get("/api/me").session(beforeReset)).andExpect(status().isUnauthorized());
        passwordPost(new MockHttpSession(), "/api/recovery/finish", reset, 400);
        login("family", "after-recovery");
        var otherSession = login("owner", PASSWORD);
        passwordPost(admin, "/api/me/password", Map.of("current", PASSWORD, "password", "replacement-password"), 200);
        assertTrue(admin.isInvalid());
        mvc.perform(get("/api/admin/profiles").session(otherSession)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/admin/profiles").session(login("owner", "replacement-password")))
                .andExpect(jsonPath("$.length()").value(3));
    }

    private String passwordPost(MockHttpSession session, String path, Map<String, String> input, int expected)
            throws Exception {
        return mvc.perform(withToken(post(path).contentType("application/json")
                        .content(json.writeValueAsString(input)), session))
                .andExpect(status().is(expected)).andReturn().getResponse().getContentAsString();
    }

    private void verifySubscriptionGrants(MockHttpSession admin, MockHttpSession family, long roleId)
            throws Exception {
        var month = YearMonth.of(2026, 11);
        var metadata = new FireflyMeta(new FireflyPagination(3, 3, 50, 1, 1));
        var bill = json.readTree("""
                {"name":"Shared subscription","active":true,"currency_code":"USD","repeat_freq":"monthly",
                "amount_min":"10","amount_max":"999","amount_avg":"500","next_expected_match":"2026-12-01",
                "paid_dates":[{"date":"2026-11-03","amount":"999"}],"notes":"Private definition"}
                """);
        var accountTwoBill = json.readTree("""
                {"name":"Second account only","active":true,"currency_code":"USD"}
                """);
        var noSourceBill = json.readTree("""
                {"name":"Unverified source","active":true,"currency_code":"USD"}
                """);
        when(firefly.getSubscriptionsPage(month, 1)).thenReturn(new FireflyPage(List.of(
                json.readTree("{\"id\":\"7\",\"attributes\":" + bill + "}"),
                json.readTree("{\"id\":\"8\",\"attributes\":" + accountTwoBill + "}"),
                json.readTree("{\"id\":\"9\",\"attributes\":" + noSourceBill + "}")), metadata));
        when(firefly.getSubscription(7, month)).thenReturn(bill);
        when(firefly.getSubscriptionTransactions(7, 1)).thenReturn(new FireflyPage(List.of(json.readTree("""
                {"attributes":{"transactions":[
                  {"bill_id":"7","source_id":"101","date":"2026-11-01","currency_code":"USD","amount":"10"},
                  {"bill_id":"7","source_id":"101","date":"2025-11-01","currency_code":"USD","amount":"20"},
                  {"bill_id":"7","source_id":"102","date":"2026-11-03","currency_code":"USD","amount":"999","source_name":"Private account"},
                  {"bill_id":"8","source_id":"101","date":"2026-11-03","currency_code":"USD","amount":"555"}
                ]}}
                """)), metadata));
        when(firefly.getSubscriptionTransactions(8, 1)).thenReturn(new FireflyPage(List.of(json.readTree("""
                {"attributes":{"transactions":[{"bill_id":"8","source_id":"102","date":"2026-11-03","currency_code":"USD","amount":"30"}]}}
                """)), metadata));
        when(firefly.getSubscriptionTransactions(9, 1)).thenReturn(new FireflyPage(List.of(json.readTree("""
                {"attributes":{"transactions":[{"bill_id":"9","date":"2026-11-03","currency_code":"USD","amount":"50"}]}}
                """)), metadata));
        when(firefly.getSubscriptionRules(7, 1)).thenReturn(new FireflyPage(List.of(json.readTree("""
                {"attributes":{"title":"Private account rule"}}
                """)), metadata));
        store.saveRole(roleId, new AccessStore.RoleInput("Family", Set.of(
                new AccessStore.Grant("account", "101"), new AccessStore.Grant("budget", "12"))));
        store.saveRole(null, new AccessStore.RoleInput("Second account", Set.of(new AccessStore.Grant("account", "102"))));
        long secondRole = store.roles().stream().filter(r -> r.name().equals("Second account")).findFirst().orElseThrow().id();
        store.create("second", PASSWORD, secondRole);
        var second = login("second", PASSWORD);
        String list = "/api/subscriptions";
        String detail = list + "/7";
        String summary = detail + "/summary";
        mvc.perform(get(list).session(family).param("month", month.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value("7"))
                .andExpect(jsonPath("$[0].attributes.amount_avg").value(15))
                .andExpect(jsonPath("$[0].attributes.paid_dates.length()").value(1))
                .andExpect(jsonPath("$[0].attributes.paid_dates[0].amount").value(10))
                .andExpect(jsonPath("$[0].attributes.next_expected_match").doesNotExist())
                .andExpect(jsonPath("$[0].attributes.notes").doesNotExist());
        mvc.perform(get(list).session(second).param("month", month.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].attributes.amount_avg").value(999))
                .andExpect(jsonPath("$[1].id").value("8"));
        mvc.perform(get(list).session(admin).param("month", month.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(3));
        mvc.perform(get(detail).session(family).param("month", month.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.amount_max").value(20))
                .andExpect(jsonPath("$.notes").doesNotExist());
        mvc.perform(get(summary).session(family).param("month", month.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.annualAverage").value(-10))
                .andExpect(jsonPath("$.overallAverage").value(-15))
                .andExpect(jsonPath("$.rules.length()").value(0));
        mvc.perform(get(summary).session(admin).param("month", month.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rules[0]").value("Private account rule"));
        for (String path : List.of(list + "/8", list + "/8/summary", list + "/9")) {
            mvc.perform(get(path).session(family).param("month", month.toString())).andExpect(status().isForbidden());
        }
        var reduced = new AccessStore.RoleInput("Family", Set.of(new AccessStore.Grant("budget", "12")));
        mvc.perform(withToken(put("/api/admin/roles/" + roleId)
                        .contentType("application/json").content(json.writeValueAsString(reduced)), admin))
                .andExpect(status().isOk());
        mvc.perform(get(detail).session(family).param("month", month.toString()))
                .andExpect(status().isForbidden());
        mvc.perform(get(list).session(second).param("month", month.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].attributes.amount_avg").value(999));
        mvc.perform(get(list).session(family).param("month", month.toString())).andExpect(content().string("[]"));
        mvc.perform(get(summary).session(family).param("month", month.toString())).andExpect(status().isForbidden());
    }
}
