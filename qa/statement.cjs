const {test,expect} = require('@playwright/test');
const {login,previewStatement,compare} = require('./support.cjs');
const fs = require('node:fs/promises');

module.exports = credentials => {
  test('#119 Utilities rejects reversed dates and clears stale statement results', async ({page}) => {
    await login(page,credentials);
    await page.goto('/');
    await page.click('#reconciliation-link a');
    await page.selectOption('#account','101');
    await page.fill('#start','2025-01-31');
    await page.fill('#end','2025-01-01');
    await page.click('#continue');
    expect(await page.locator('#end').evaluate(el=>el.validity.rangeUnderflow)).toBe(true);
    await expect(page.locator('#csv')).toBeHidden();
    await page.fill('#start','2025-01-01');
    await page.fill('#end','2025-01-31');
    await page.click('#continue');
    const upload = csv => page.setInputFiles('#csv',{name:'sample.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
    await upload('Date,Description,Amount\n2024-12-31,Outside,-99\n'+'2025-01-01,Cafe,-1\n'.repeat(50));
    await page.selectOption('#format','YMD');
    await page.getByRole('button',{name:'Preview transactions'}).click();
    await expect(page.locator('#audit-context')).toContainText(/Checking.*sample.csv/);
    await expect(page.locator('#totals')).toContainText('Money out USD 50.00');
    await expect(page.locator('#source-2 mark')).toHaveText('Outside audit period');
    await page.fill('#page','2');
    await page.press('#page','Enter');
    await expect(page.locator('#source-52 mark')).toHaveText('Repeated occurrence');
    await page.fill('#tolerance','1');
    await expect(page.locator('#page')).toHaveValue('2');
    await upload('Date,Description,Amount\n2025-01-01,"Broken,-3');
    await expect(page.locator('#csv-status')).toContainText('Unclosed quote starting on source line 2');
    await expect(page.locator('#totals')).toBeHidden();
    await expect(page.locator('#rows')).toBeHidden();
  });

  test('#120 edited selection and late tag collision govern both files', async ({page}) => {
    await login(page,credentials);
    await previewStatement(page,101,'Date,Description,Amount,Balance\n2025-01-01,Shop,-10,90\n2025-01-02,Bakery,-5,85\n2025-01-03,Removed,-2,83');
    await compare(page);
    await page.check("#map-accounts");
    const first = page.locator('#mapping-review [data-line="2"]');
    await expect(first.locator('select')).toHaveValue('202');
    await first.locator('select').selectOption('new');
    await first.locator('input[aria-label*="new opposing"]').fill('Retail');
    await page.selectOption('#mapping-review [data-line="3"] select','new');
    await page.click('#export-review summary');
    await page.locator('#export-rows input').last().uncheck();
    await expect(page.locator('#verification')).toContainText('-15.00');
    await page.click('#guide-continue');
    const status = page.locator('#audit-tag-status');
    await expect(status).toContainText(/Audit-.*-\d{4}-\d\d-\d\d @ \d\d-\d\d/);
    const tag = (await status.innerText()).split('Audit tag: ')[1]+'-2';
    await page.route('**/reconciliation/audit-tag?*',route=>route.fulfill({json:{tag}}));
    const downloads = [];
    page.on('download',file=>downloads.push(file));
    await page.click('#export-csv');
    await expect(page.locator('#export-status')).toContainText('Audit tag changed');
    expect(downloads).toHaveLength(0);
    async function read(selector) {
      const event = page.waitForEvent('download');
      await page.click(selector);
      return fs.readFile(await (await event).path(),'utf8');
    }
    const csv = await read('#export-csv');
    const rows = csv.trim().split(/\r?\n/).slice(1);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toContain(tag);
    expect(csv).toContain('Retail');
    expect(csv).toContain('Bakery');
    expect(csv).not.toContain('Removed');
    const json = JSON.parse(await read('#export-json'));
    expect(json.roles[7]).toBe('tags-comma');
    expect(json.mapping).toEqual([]);
    await page.reload();
    await expect(page.locator('#csv')).toHaveValue('');
    await expect(page.locator('#guide-files')).toBeHidden();
  });
};
