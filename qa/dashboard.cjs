const {test,expect} = require('@playwright/test');
const {login,previewStatement,compare} = require('./support.cjs');

module.exports = credentials => {
  test('#121 account roles, month change, running balance and budget totals', async ({page}) => {
    await login(page,credentials);
    const accounts = ['defaultAsset','savingAsset'].map((account_role,i)=>({
      id:String(101+i),attributes:{account_role,name:['Daily','Reserve'][i],currency_code:'USD',current_balance:'75'}
    }));
    await page.route('**/api/accounts?type=asset',r=>r.fulfill({json:accounts}));
    await page.goto('/?month=2024-01');
    await expect(page.locator('#groups details').filter({hasText:'Savings (1)'})).toContainText('Reserve');
    await expect(page.locator('#groups details').filter({hasText:'Default asset accounts (1)'})).toContainText('Daily');
    await page.click('#open-settings');
    await page.locator('#budget-month').evaluate(el=>{
      el.value='2024-02';
      el.dispatchEvent(new Event('change'));
    });
    await page.waitForURL('**/?month=2024-02');
    const transaction = {description:'Synthetic expense',date:'2024-02-29',type:'withdrawal',currency:'USD',amount:25};
    await page.route('**/api/accounts/101/activity?month=2024-02',r=>r.fulfill({json:{
      name:'Daily',currency:'USD',dailyBalances:[...Array(28).fill(100),75],closingBalance:75,
      transactions:[{...transaction,amount:-25,balance:75}]
    }}));
    await page.locator('#groups a').filter({hasText:'Daily'}).click();
    await expect(page.locator('#transactions th')).toContainText(['Running balance']);
    await expect(page.locator('#transactions tbody td').nth(3)).toContainText('75.00');
    await expect(page.locator('#balance figcaption')).toContainText('75.00');
    await page.route('**/api/budgets/7/activity?month=2024-02',r=>r.fulfill({json:{
      currencies:[{currency:'USD',limit:100,remaining:75,spent:25}],transactions:[transaction]
    }}));
    await page.goto('/budget.html?id=7');
    await expect(page.locator('#chart .budget-pie')).toHaveAttribute('aria-label',/25.00 spent of .*100.00/);
    await expect(page.locator('#transactions tbody td')).toHaveCount(4);
    await expect(page.locator('#transactions')).toContainText('2024-02-29');
    await expect(page.locator('#transactions')).not.toContainText(/running balance/i);
  });

  test('#121 inclusive transfer limits, alternatives and cross-month targets', async ({page}) => {
    await login(page,credentials);
    const leg = (journalId,accountId,date)=>({journalId,groupId:journalId,accountId,date,account:'Synthetic',amount:10,currency:'USD'});
    const requests = [];
    await page.route('**/api/utilities/transfers?*',route=>{
      requests.push(route.request().url());
      return route.fulfill({json:[2,3].map(id=>({withdrawal:leg(1,101,'2024-01-31'),
        deposit:leg(id,102,'2024-02-01'),daysApart:1,competing:true}))});
    });
    await page.goto('/transfers.html?month=2024-01');
    await page.fill('#end','2025-01-01');
    await page.click('#transfer-search button');
    await expect(page.locator('#transfer-status')).toContainText('366 days');
    expect(requests).toHaveLength(0);
    await page.fill('#end','2024-12-31');
    await page.click('#transfer-search button');
    await expect(page.locator('#suggestion-1 a[href="#suggestion-2"]')).toBeVisible();
    expect(requests).toHaveLength(1);
    const records = page.locator('#suggestion-1 .transfer-record');
    await expect(records.first()).toHaveAttribute('href','account.html?id=101&month=2024-01');
    await records.last().click();
    await expect(page).toHaveURL(/account.html\?id=102&month=2024-02$/);
  });

  for (const status of [429,504]) {
    test('#121 comparison preserves input after HTTP '+status, async ({page})=>{
      await login(page,credentials);
      await previewStatement(page,101,'Date,Description,Amount\n2025-01-04,Ledger debit 2025-01-04,-8');
      await page.fill('#closing','91');
      await page.fill('#tolerance','0');
      await page.route('**/reconciliation/ledger?*',route=>route.fulfill({status,json:{}}),{times:1});
      await page.getByRole('button',{name:'Compare with Firefly'}).click();
      await expect(page.locator('#comparison-status')).toContainText('Comparison unavailable');
      await expect(page.locator('#rows')).not.toContainText('No Firefly match');
      await expect(page.locator('#export-csv')).toBeHidden();
      await expect(page.locator('#closing')).toHaveValue('91');
      await expect(page.locator('#tolerance')).toHaveValue('0');
      await compare(page);
      await expect(page.locator('#rows')).toContainText('Matched');
    });
  }
};
