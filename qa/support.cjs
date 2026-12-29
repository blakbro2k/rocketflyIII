const {expect} = require('@playwright/test');
async function login(page, {username,password}) {
  await page.goto('/login');
  await page.fill('[name=username]',username);
  await page.fill('[name=password]',password);
  await page.click('button[type=submit], form button:not([type])');
  await page.waitForURL(url=>url.pathname !== '/login');
}
async function mutate(api, url, method, data) {
  const csrf = await (await api.get('/api/csrf')).json();
  const response = await api.fetch(url,{method,data,headers:{[csrf.header]:csrf.token}});
  expect(response.ok(),method+' '+url).toBeTruthy();
  return response;
}
async function previewStatement(page, account, csv, month='2025-01') {
  await page.goto('/reconciliation.html?month='+month);
  await page.selectOption('#account',String(account));
  await page.click('#continue');
  await page.setInputFiles('#csv',{name:'synthetic.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
  await page.selectOption('#format','YMD');
  await page.getByRole('button',{name:'Preview transactions',exact:true}).click();
}
async function compare(page) {
  const result = page.waitForResponse(r=>r.url().endsWith('/history') && r.request().method() === 'POST');
  await page.getByRole('button',{name:'Compare with Firefly',exact:true}).click();
  const response = await result;
  expect(response.ok()).toBeTruthy();
  await expect(page.locator('#verification')).not.toContainText('Checking transactions');
  return {body:await response.json(),payload:response.request().postDataJSON()};
}
module.exports = {login,mutate,previewStatement,compare};
