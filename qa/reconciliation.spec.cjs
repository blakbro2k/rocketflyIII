const { test, expect } = require("@playwright/test");
const fs = require("node:fs/promises");
const credentials = { username: "owner", password: "Synthetic-test-2026!" };
test.use({ baseURL: "http://127.0.0.1:8080" });

test.beforeAll(async ({ request }) => {
  const csrf = await (await request.get("/api/csrf")).json();
  const setup = await request.post("/api/setup", {
    headers: { [csrf.header]: csrf.token },
    data: { ...credentials, token: process.env.SETUP_TOKEN }
  });
  expect(setup.ok()).toBeTruthy();
});

async function login(page, username) {
  await page.goto("/login");
  await page.fill('[name=username]', username);
  await page.fill('[name=password]', credentials.password);
  await page.click('button[type=submit], form button:not([type])');
  await page.waitForURL(url => url.pathname !== "/login");
}

test.afterEach(async ({page}, info) => {
  if (info.status !== info.expectedStatus && info.title.startsWith("CSV")) {
    await page.context().tracing.stop({path:info.outputPath("trace.zip")});
  }
});

for (const width of [1280, 390]) {
  test("CSV to import files at width " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await login(page, credentials.username);
    await page.context().tracing.start({ screenshots:true, snapshots:true });
    await page.goto("/reconciliation.html?month=2025-01");
    await page.selectOption("#account", "101");
    await page.click("#continue");
    await page.setInputFiles("#csv", {
      name: "statement.csv", mimeType: "text/csv",
      buffer: Buffer.from("Date,Description,Amount,Balance\n2025-01-01,Shop,-10,90\n2025-01-02,Bakery,-5,85")
    });
    await page.selectOption("#format", "YMD");
    await page.getByRole("button", {name:"Preview transactions"}).click();
    await page.getByRole("button", {name:"Compare with Firefly"}).click();
    await expect(page.locator('#mapping-review [data-line="2"] select')).toHaveValue("202");
    await expect(page.locator("#guide-continue")).toBeDisabled();
    await page.selectOption('#mapping-review [data-line="3"] select', "new");
    await page.click("#guide-continue");
    await expect(page.locator("#audit-tag-status")).toContainText("Audit-");
    async function download(id) {
      const pending = page.waitForEvent("download");
      await page.click(id);
      return fs.readFile(await (await pending).path(), "utf8");
    }
    const csv = await download("#export-csv");
    expect(csv).toContain("Shop");
    expect(csv).toContain("Bakery");
    expect(JSON.parse(await download("#export-json")).mapping[6].Shop).toBe(202);
    await page.getByRole("button", {name:"Compare with Firefly"}).click();
    await expect(page.locator("#batch-status")).toContainText("Unchanged batch");
    await expect(page.locator("#guide-verify")).toBeVisible();
    await page.click("#guide-back");
    await page.click("#guide-back");
    await page.click("#export-review summary");
    await page.locator("#export-rows input").last().uncheck();
    await page.click("#guide-continue");
    await expect(page.locator("#guide-files")).toBeVisible();
    await expect(page.locator("#guide-next")).toBeHidden();
  });
}

test("a restricted profile cannot retrieve the audit directly", async ({page, browser}) => {
  await login(page, credentials.username);
  const api = page.request;
  async function create(path, data) {
    const csrf = await (await api.get("/api/csrf")).json();
    const response = await api.post("/api/admin/" + path, {headers:{[csrf.header]:csrf.token}, data});
    expect(response.ok()).toBeTruthy();
  }
  await create("roles", {name:"Restricted", grants:[]});
  const roles = await (await api.get("/api/admin/roles")).json();
  const roleId = roles.find(role => role.name === "Restricted").id;
  await create("profiles", {...credentials, username:"viewer", roleId});
  const viewer = await browser.newPage({baseURL:new URL(page.url()).origin});
  try {
    await login(viewer, "viewer");
    expect((await viewer.request.get("/api/me")).ok()).toBeTruthy();
    expect((await viewer.request.get("/api/accounts/101/reconciliation/history")).status()).toBe(403);
  } finally {
    await viewer.close();
  }
});
