const {test,expect} = require('@playwright/test');
const {login,previewStatement} = require('./support.cjs');

async function fits(page) {
  const overflow = await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
  expect(overflow,page.url()).toBeLessThanOrEqual(1);
  for (const element of await page.locator('button:visible, main a.overview-button:visible').all()) {
    const box = await element.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.x+box.width).toBeLessThanOrEqual(page.viewportSize().width+1);
  }
}

module.exports = credentials => {
  test('#122 packaged version and sign out survive Back', async ({page})=>{
    await login(page,credentials);
    await page.goto('/?month=2025-01');
    await expect(page.locator('#groups')).toContainText('Checking');
    await page.goto('/account.html?id=101&month=2025-01');
    await page.click('#open-settings');
    const build = await (await page.request.get('/version.json')).json();
    expect(build.version).toMatch(/^\d+\.\d+\.\d+/);
    await expect(page.locator('.settings-version')).toHaveText('Rocketfly III v'+build.version);
    await page.getByRole('button',{name:'Sign out'}).click();
    await page.waitForURL('**/login');
    await page.goBack();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator('[name=username]')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Checking');
    for (const path of ['/api/me','/api/accounts?type=asset']) {
      expect((await page.request.get(path,{maxRedirects:0})).status()).toBe(401);
    }
  });

  // 640 CSS pixels models the layout width of a 1280px window at 200%.
  for (const width of [320,390,640]) {
    test('#122 reflow and keyboard access at '+width, async ({page})=>{
      test.setTimeout(45000);
      await page.setViewportSize({width,height:800});
      await login(page,credentials);
      const row = {date:'2025-01-31',description:'Synthetic transaction '.repeat(5),currency:'USD',type:'withdrawal'};
      await page.route('**/api/accounts/101/activity?*',route=>route.fulfill({json:{
        name:'Example',currency:'USD',dailyBalances:Array(31).fill(75),closingBalance:75,
        transactions:[{...row,amount:-25,balance:75}]
      }}));
      await page.route('**/api/budgets/7/activity?*',route=>route.fulfill({json:{
        currencies:[{currency:'USD',spent:25,limit:100,remaining:75}],transactions:[{...row,amount:25}]
      }}));
      for (const path of ['account.html?id=101','budget.html?id=7','reconciliation.html?account=101']) {
        await page.goto('/'+path+'&month=2025-01');
        await expect(page.locator(path.startsWith('reconciliation')?'#account':'#transactions')).toBeVisible();
        await fits(page);
        await page.keyboard.press('Tab');
        await expect(page.locator('#open-settings')).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.locator('#settings button').first()).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(page.locator('#budget-month')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(page.locator('#open-settings')).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(page.locator('main .overview-button').first()).toBeFocused();
      }
      await previewStatement(page,101,'Date,Description,Amount\n2025-01-02,Example,-2');
      await page.press('#balance-help','Enter');
      await expect(page.locator('#balance-info')).toBeVisible();
      await fits(page);
      await page.keyboard.press('Escape');
      await expect(page.locator('#balance-info')).toBeHidden();
      await expect(page.locator('#balance-help')).toBeFocused();
    });
  }
};
