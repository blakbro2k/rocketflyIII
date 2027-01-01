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
  if (!setup.ok()) {
    // Playwright restarts its worker after a failure; the disposable app stays initialized.
    expect(setup.status()).toBe(403);
    const token = await (await request.get('/api/csrf')).json();
    await request.post('/login',{form:{...credentials,[token.parameter]:token.token}});
    const me = await request.get('/api/me');
    expect(me.ok()).toBeTruthy();
    expect((await me.json()).username).toBe(credentials.username);
  }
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
    await page.check('#map-accounts');
    await expect(page.locator('#mapping-review [data-line="2"] select')).toHaveValue("202");
    await expect(page.locator("#guide-continue")).toHaveText("Confirm new accounts and continue");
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

test("#112 review quiet dates and verify only the evidenced period", async ({page}) => {
  test.setTimeout(45000);
  await login(page, credentials.username);
  for (const [month, row, cutoff, closing, debit] of [
    ["01", "2025-01-15,Shop,-5", "31", "95", "2025-01-04"],
    ["01", "2025-02-01,Outside,-5", "31", "0", "2025-01-04"],
    ["03", "2025-04-01,Outside,-5", "24", "92", "2025-03-29"]
  ]) {
    const period = "2025-" + month;
    await page.goto("/reconciliation.html?month=" + period);
    await page.selectOption("#account", "101");
    await page.click("#continue");
    await page.setInputFiles("#csv", {
      name:"quiet.csv", mimeType:"text/csv", buffer:Buffer.from("Date,Description,Amount\n" + row)
    });
    await page.selectOption("#format", "YMD");
    await page.getByRole("button", {name:"Preview transactions"}).click();
    await page.fill("#balance-date", period + "-" + cutoff);
    await page.fill("#closing", closing);
    const requested = page.waitForRequest(r => r.url().includes("/ledger?"), {timeout:3000}).catch(() => null);
    const verified = page.waitForResponse(r => r.url().endsWith("/history") && r.request().method() === "POST",
      {timeout:4000}).catch(() => null);
    await page.getByRole("button", {name:"Compare with Firefly"}).click();
    const request = await requested;
    expect.soft(request, row).toBeTruthy();
    if (!request) continue;
    const query = new URL(request.url()).searchParams;
    expect.soft(query.get("start")).toBe(period + "-01");
    expect.soft(query.get("end")).toBe(period + "-31");
    const response = await verified;
    expect.soft(response?.status()).toBe(200);
    if (!response?.ok()) continue;
    const result = await response.json();
    expect.soft(response.request().postDataJSON().start).toBe(period + "-01");
    expect.soft(Number(result.ledgerOpen)).toBe(month === "01" ? 100 : 92);
    expect.soft(response.request().postDataJSON().end).toBe(period + "-" + cutoff);
    expect.soft(Number(result.bankClose)).toBe(Number(closing));
    await page.locator("#verification details").evaluate(el => el.open = true);
    const help = page.getByRole("button", {name:"What does this mean?"});
    await help.click();
    const explanation = page.locator("#gap-explanation");
    await expect(explanation).toBeVisible();
    await expect(help).toHaveAttribute('aria-expanded','true');
    if (month === "03") await expect(explanation).toContainText("closing balances match");
    else if (closing === "0") await expect(explanation).toContainText("92.00 above your bank balance");
    else await expect(explanation).toContainText("8.00 below your bank balance");
    await help.click();
    await expect(explanation).toBeHidden();
    await expect(page.locator("#review-steps")).toContainText("Next steps");
    await expect(page.locator('#review-actions')).toContainText('statement');
    if (month === '01') await expect(page.locator('#review-resolution')).toContainText(/compare again/i);
    else await expect(page.locator('#review-actions')).toContainText('later Firefly entries');
    const review = page.getByRole("link", {name:"Review unmatched transactions (1)"});
    await expect(page.locator("#review-entries")).toBeEmpty();
    await review.click();
    await expect(page.locator("#audit-view")).toBeHidden();
    await expect(page.locator("#review-entries").getByText("Ledger debit " + debit, {exact:false})).toBeVisible();
    await expect(page.locator("#review-entries")).toContainText("Not found");
    if (month === "03") {
      await expect(page.locator("#review-entries")).toContainText("after the closing balance date");
      await page.goBack();
    } else {
      await page.getByRole("button", {name:"Back to reconciliation"}).click();
    }
    await expect(review).toBeFocused();
    await expect(page.locator("#closing")).toHaveValue(closing);
    await expect(page.locator("#csv")).toHaveValue(/quiet\.csv$/);
    await expect(page.locator("#verification")).toBeVisible();
    const badges = await (await page.request.get("/api/me/reconciliation/matches")).json();
    if (month === "03") {
      expect(badges).toContainEqual(expect.objectContaining({accountId:"101",start:"2025-03-01",through:"2025-03-24"}));
      await expect(page.locator("#verification")).toContainText("2025-03-24");
      await expect(page.locator("#history-list")).toContainText("2025-03-01 through 2025-03-24");
    } else {
      expect(badges).toEqual([]);
    }
  }
});

const {mutate,previewStatement,compare} = require('./support.cjs');

require('./dashboard.cjs')(credentials);

test('#115 balance evidence, help and mapped posting dates', async ({page}) => {
  test.setTimeout(60000);
  await login(page,credentials.username);
  for (const [csv,reason] of [
    ['Date,Description,Amount\n2025-01-15,Shop,-5','Your CSV is missing running balances.'],
    ['Date,Description,Amount,Balance\n2025-01-15,Shop,-5,95\n2025-01-16,Shop,-5,80','inconsistent'],
    ['Date,Description,Amount,Balance\n2025-01-15,Shop,-5,95\n2025-01-16,Shop,-5,90','']
  ]) {
    await previewStatement(page,'101',csv);
    if (reason) {
      await expect(page.locator('#balance-reason')).toContainText(reason);
      await page.getByRole('button',{name:'Compare with Firefly',exact:true}).click();
      await expect(page.locator('#closing')).toHaveAttribute('required','');
      expect(await page.locator('#closing').evaluate(el=>el.checkValidity())).toBe(false);
      await expect(page.locator('#target-summary')).toBeHidden();
      await expect(page.getByLabel('Balance as of')).toHaveValue('2025-01-31');
      await expect(page.getByLabel('Closing bank balance (USD)')).toBeVisible();
      await expect(page.locator('#closing-help')).toContainText('excluding pending transactions');
      await expect(page.locator('#effective-audit-scope')).toHaveText('Transaction period: January 1, 2025 – January 31, 2025');
      await expect(page.locator('#verification')).toBeHidden();
    } else {
      await expect(page.locator('#balance-reason')).toHaveText('');
      const result = await compare(page);
      expect(result.payload.closing).toBe('90.00');
      expect(result.payload.balanceDate).toBe('2025-01-16');
    }
  }
  const help = page.getByRole('button',{name:'Why am I being asked this?'});
  await expect(help).toHaveAttribute('title','Why am I being asked this?');
  await expect(help.locator('svg')).toBeVisible();
  await expect(help).toHaveText('');
  await help.click();
  await expect(help).toHaveAttribute('aria-expanded','true');
  await expect(page.locator('#balance-info')).toBeVisible();
  await expect(page.locator('#balance-info')).toContainText('uses your bank’s closing balance to check its calculation');
  const format = page.locator('#balance-info details p');
  await expect(format).toBeHidden();
  await page.locator('#balance-info summary').click();
  await expect(format).toBeVisible();
  await expect(format).toContainText('8 decimal places');
  await page.keyboard.press('Escape');
  await expect(page.locator('#balance-info')).not.toBeVisible();
  await expect(page.locator('#balance-help')).toBeFocused();
  await help.press('Enter');
  await expect(page.locator('#balance-info')).toBeVisible();
  await help.click();
  await expect(help).toHaveAttribute('aria-expanded','false');
  await previewStatement(page,'101','Date,Posting date,Description,Amount\n2025-01-10,2025-01-15,Shop,-5');
  await expect(page.locator('#balance-date')).toHaveAttribute('min','2025-01-15');
  await page.fill('#closing','-95.25');
  await page.fill('#balance-date','2025-01-20');
  await expect(page.locator('#target-summary')).toContainText('-95.25 on January 20, 2025');
  const result = await compare(page);
  expect(result.payload.rows[0].date).toBe('2025-01-15');
  expect(result.payload.end).toBe('2025-01-20');
  expect(result.payload.balanceDate).toBe('2025-01-20');
  expect(result.payload.closing).toBe('-95.25');
  await page.fill('#closing','0');
  const zero = await compare(page);
  expect(zero.payload.closing).toBe('0');
  expect(Number(zero.body.bankClose)).toBe(0);
  const csrf = await (await page.request.get('/api/csrf')).json();
  const invalid = await page.request.post('/api/accounts/101/reconciliation/history',{
    data:{...result.payload,closing:''},headers:{[csrf.header]:csrf.token}
  });
  expect(invalid.status()).toBe(422);
});

test('#115 opening correction counts initial value once and saves only the cutoff', async ({page}) => {
  await login(page,credentials.username);
  await page.goto('/reconciliation.html?month=2025-01');
  await page.selectOption('#account','102');
  await page.fill('#start','2024-12-31');
  await page.click('#continue');
  await expect(page.locator('#opening-range')).toBeVisible();
  await expect(page.locator('#range-note')).toContainText('2025-01-01');
  await page.click('#use-next-day');
  await expect(page.locator('#start')).toHaveValue('2025-01-02');
  await expect(page.locator('#upload')).toBeVisible();
  await page.setInputFiles('#csv',{name:'quiet.csv',mimeType:'text/csv',buffer:Buffer.from('Date,Description,Amount\n2025-02-01,Outside,-5')});
  await page.selectOption('#format','YMD');
  await page.getByRole('button',{name:'Preview transactions',exact:true}).click();
  await page.fill('#closing','100');
  await page.fill('#balance-date','2025-01-20');
  const result = await compare(page);
  expect(result.payload.start).toBe('2025-01-02');
  expect(Number(result.body.bankOpen)).toBe(100);
  expect(Number(result.body.ledgerOpen)).toBe(100);
  expect(result.body.outcome).toBe('Reconciled');
  await expect(page.locator('#verification')).toContainText('Balances after 2025-01-20 remain unverified');
  await expect(page.locator('#history-list')).toContainText('2025-01-02 through 2025-01-20');
  const badges = await (await page.request.get('/api/me/reconciliation/matches')).json();
  expect(badges).toContainEqual({accountId:'102',start:'2025-01-02',through:'2025-01-20',currency:'USD'});
});

for (const revoked of ['account','utility']) {
  for (const stage of ['preview','after CSV','repeats']) {
    test(`#113 ${revoked} revocation during ${stage}`, async ({page,browser}) => {
      test.setTimeout(45000);
      await login(page,credentials.username);
      const name = 'Audit '+revoked+' '+stage;
      const grants = [{kind:'utility',id:'reconciliation'},{kind:'account',id:'101'},{kind:'account',id:'202'}];
      await mutate(page.request,'/api/admin/roles','POST',{name,grants});
      const role = (await (await page.request.get('/api/admin/roles')).json()).find(r=>r.name === name);
      const username = ('audit-'+revoked+'-'+stage).replaceAll(' ','-');
      await mutate(page.request,'/api/admin/profiles','POST',{...credentials,username,roleId:role.id});
      const context = await browser.newContext({baseURL:'http://127.0.0.1:8080'});
      const viewer = await context.newPage();
      try {
        await require('./support.cjs').login(viewer,{...credentials,username});
        const rows = stage === 'repeats' ? '2025-01-15,Shop,-5\n2025-01-15,Shop,-5' : '2025-01-15,Shop,-5';
        await previewStatement(viewer,'101','Date,Description,Amount\n'+rows);
        await viewer.fill('#closing','95');
        await compare(viewer);
        // Substituting an ungranted account must never reveal account data.
        for (const suffix of ['history','counterparties','ledger?start=2025-01-01&end=2025-01-31&tolerance=2']) {
          expect((await viewer.request.get('/api/accounts/102/reconciliation/'+suffix)).status()).toBe(403);
        }
        if (stage === 'repeats') await viewer.locator('#verified-rows input').check();
        await viewer.click('#guide-continue');
        await expect(viewer.locator('#audit-tag-status')).toContainText('Audit-');
        if (stage === 'after CSV') {
          const downloaded = viewer.waitForEvent('download');
          await viewer.click('#export-csv');
          await downloaded;
        }
        await mutate(page.request,'/api/admin/roles/'+role.id,'PUT',{name,grants:grants.filter(g=>g.kind !== revoked)});
        const history = '/api/accounts/101/reconciliation/history';
        for (const suffix of ['history','counterparties','ledger?start=2025-01-01&end=2025-01-31&tolerance=2']) {
          const response = await viewer.request.get('/api/accounts/101/reconciliation/'+suffix);
          expect(response.status()).toBe(403);
          expect(await response.text()).not.toContain('Shop');
        }
        const csrf = await (await viewer.request.get('/api/csrf')).json();
        const projection = await viewer.request.post(history+'?projection',{
          headers:{[csrf.header]:csrf.token},data:{cutoff:'2025-01-31',bankClose:'95',ledgerClose:'100',rows:[]}
        });
        expect(projection.status()).toBe(403);
        let downloads = 0;
        viewer.on('download',()=>downloads++);
        const denied = viewer.waitForResponse(r=>r.status() === 403 && r.url().includes('/reconciliation/'));
        await viewer.click(stage === 'repeats' ? '#verified-json' : stage === 'after CSV' ? '#export-json' : '#export-csv');
        await denied;
        await expect(viewer.locator('#status')).toContainText('Access changed');
        await expect(viewer.locator('#preview')).toBeHidden();
        await expect(viewer.locator('#history-list')).toBeEmpty();
        await expect(viewer.locator('#account option')).toHaveCount(0);
        expect(downloads).toBe(0);
        await mutate(page.request,'/api/admin/roles/'+role.id,'PUT',{name,grants});
        // Old selections stay invalid. Reopening must request fresh data.
        await expect(viewer.locator('#preview')).toBeHidden();
        await previewStatement(viewer,'101','Date,Description,Amount\n2025-01-15,Shop,-5');
        await viewer.fill('#closing','95');
        await compare(viewer);
        await expect(viewer.locator('#guide-files')).toBeHidden();
        await expect(viewer.locator('#guide-continue')).toBeVisible();
        expect((await viewer.request.get(history)).ok()).toBeTruthy();
      } finally { await context.close(); }
    });
  }
}

require('./accessibility.cjs')(credentials);

test('#69 custom balances survive refresh, missing metadata and recovery', async ({page}) => {
  await login(page, credentials.username);
  let definition = {symbol:"T$", decimals:4};
  await page.route('**/api/me/currency-display', route => route.fulfill({
    json:{symbols:true, currencies:definition ? {TEST:definition} : {}}
  }));
  await page.route('**/api/accounts?type=asset', route => route.fulfill({
    json:[{id:"101", attributes:{name:"Synthetic", currency_code:"TEST", current_balance:"-12.34567"}}]
  }));
  await page.goto('/');
  const groups = page.locator('#groups');
  await expect(groups).toContainText(/-T\$\s*12\.3457/);
  definition = null;
  await page.locator('#refresh').click();
  await expect(page.locator('#currency-warning')).toBeVisible();
  await expect(groups).toContainText('TEST -12.34567');
  definition = {symbol:"Token", decimals:2};
  await page.locator('#refresh').click();
  await expect(groups).toContainText(/-Token\s*12\.35/);
  await expect(page.locator('#currency-warning')).toBeHidden();
});

test('#118 disabled mail directs users to an administrator', async ({page}) => {
  await page.goto('/login');
  await expect(page.getByRole('link',{name:'Forgot password?'})).toHaveCount(0);
  await expect(page.locator('main')).toContainText('Please contact your administrator.');
  await page.goto('/recover.html');
  await expect(page.locator('#feedback')).toContainText('Please contact your administrator.');
  await expect(page.locator('#request')).toBeHidden();
});

require('./statement.cjs')(credentials);

test('partial statement keeps the first-day seed and projects selected imports only', async ({page}) => {
  await login(page,credentials.username);
  await page.goto('/reconciliation.html?month=2025-01');
  await page.selectOption('#account','102');
  const lookups = [];
  page.on('request',request=>{ if (request.url().endsWith('/counterparties')) lookups.push(request.url()); });
  await page.fill('#start','2025-01-05');
  const startRow = page.locator('#audit label').filter({has:page.locator('#start')});
  await page.selectOption('#scope','all');
  await expect(startRow).toBeHidden();
  await expect(page.locator('#end')).toBeEditable();
  await page.selectOption('#scope','window');
  await expect(startRow).toBeVisible();
  await expect(page.locator('#start')).toBeEditable();
  await expect(page.locator('#start')).toHaveValue('2025-01-05');
  await page.selectOption('#scope','all');
  await expect(startRow).toBeHidden();
  await page.click('#continue');
  await expect(page.locator('#upload')).toBeVisible();
  await expect(page.locator('#opening-check')).toBeHidden();
  await expect(page.locator('#opening-range')).toBeHidden();
  await expect(page.locator('#start')).toHaveValue('2025-01-01');
  await page.setInputFiles('#csv',{name:'partial.csv',mimeType:'text/csv',
    buffer:Buffer.from('Date,Description,Amount\n2025-01-01,Shop,-10\n2025-01-10,Shop,-5')});
  await page.selectOption('#format','YMD');
  await page.getByRole('button',{name:'Preview transactions',exact:true}).click();
  await page.fill('#closing','92');
  const {body} = await compare(page);
  expect(body.outcome).toBe('Unreconciled');
  expect(body.initialIncluded).toBe(true);
  expect(lookups).toHaveLength(1);
  expect(Number(body.ledgerOpen)).toBe(100);
  expect(Number(body.bankOpen)).toBe(107);
  expect(body.additional).toBe(0);
  expect(body.running.map(Number)).toEqual([90,85]);
  await expect(page.locator('#rows')).toContainText('Calculated balance');
  await expect(page.locator('#account-options')).toBeHidden();
  await expect(page.locator('#default-opposing')).toContainText('existing accounts');
  expect(body.guidance.actions.join(' ')).toContain('omitted transactions');
  const cells = page.locator('#verification .balance-grid span');
  await expect(cells.nth(7)).toContainText('100.00');
  await expect(cells.nth(11)).toContainText('85.00');
  const gap = page.locator('#verification .balance-gap-nonzero strong');
  await expect(gap).toContainText('7.00');
  await expect(page.locator('#guide-continue')).toBeEnabled();
  await page.click('#export-review summary');
  await page.locator('#export-rows input').last().uncheck();
  await expect(cells.nth(11)).toContainText('90.00');
  await expect(gap).toContainText('2.00');
  const history = await (await page.request.get('/api/accounts/102/reconciliation/history')).json();
  expect(history.recent.some(item=>item.start==='2025-01-01')).toBe(false);
});

test('mapped amounts use account currency and only warn at download', async ({page}) => {
  await login(page,credentials.username);
  await previewStatement(page,101,'Date,Description,Amount,Currency\n2025-01-04,Ledger debit 2025-01-04,-8,GBP\n2025-01-06,Foreign,111.44,GBP');
  await expect(page.locator('#totals')).toContainText('2 rows included in totals');
  await expect(page.locator('#error-key')).not.toContainText('Mixed currencies');
  for (const target of ['501.88','203.44']) {
    await page.fill('#closing',target);
    const {body,payload} = await compare(page);
    expect(payload.rows[0].currency).toBe('USD');
    expect(payload.rows[0].journal).toBeTruthy();
    expect(Number(body.review.calculatedClose)).toBe(203.44);
    await expect(page.locator('#currency-notice')).toBeHidden();
    await page.click('#balance-review-link');
    await expect(page.locator('#balance-rows')).toContainText('203.44');
    await expect(page.locator('#balance-discrepancy')).toContainText(target==='501.88'?'298.44 below':'0.00');
    await page.click('#balance-back');
    await expect(page.locator('#audit-view')).toBeVisible();
  }
  await page.click('#guide-continue');
  await expect(page.locator('#currency-notice')).toContainText('Mixed currencies detected');
  await page.getByText('Review mixed-currency transactions (1)').click();
  await expect(page.locator('#currency-review')).toContainText('Description: Foreign');
  await page.keyboard.press('Escape');
  await expect(page.locator('#audit-tag-status')).toContainText('Audit-');
  const pending = page.waitForEvent('download');
  await page.click('#export-csv');
  const csv = await fs.readFile(await (await pending).path(),'utf8');
  expect(csv).toContain('"111.44","USD"');
});

test('matched mixed statement distinguishes an unsupported target from a transaction mismatch', async ({page}) => {
  await login(page,credentials.username);
  await previewStatement(page,101,'Date,Description,Amount,Currency\n2025-01-04,Ledger debit 2025-01-04,-8,GBP');
  await page.fill('#closing','95');
  await compare(page);
  await expect(page.locator('#verification')).toContainText('The CSV does not support');
  await page.fill('#closing','92');
  const {body} = await compare(page);
  expect(body.outcome).toBe('Reconciled');
  await expect(page.locator('#verification')).toHaveClass('verified');
});

test('review one new merchant for two different charges and keep the original text', async ({page}) => {
  await login(page,credentials.username);
  await previewStatement(page,101,'Date,Description,Amount\n2025-01-04,PreApproved Payment Bill User Payment:SampleCoPayPal Balance -3 USD,-3\n2025-01-05,PreApproved Payment Bill User Payment:SampleCoPayPal Balance -4 USD,-4');
  await page.fill('#closing','93');
  await compare(page);
  await expect(page.locator('#mapping-review [data-line]')).toHaveCount(1);
  await expect(page.locator('#mapping-review')).toContainText('SampleCo · Expense · 2 transactions');
  await page.locator('#mapping-review input[maxlength]').fill('Sample Merchant');
  await page.getByRole('button',{name:'Confirm new accounts and continue'}).click();
  await expect(page.locator('#audit-tag-status')).toContainText('Audit-');
  const pending = page.waitForEvent('download');
  await page.click('#export-csv');
  const csv = await fs.readFile(await (await pending).path(),'utf8');
  expect(csv.match(/"Sample Merchant"/g)).toHaveLength(2);
  expect(csv).toContain('SampleCoPayPal Balance -3 USD');
});
