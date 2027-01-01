// Runs only against qa/compose.yaml's disposable Firefly and Rocketfly services.
const {test, expect} = require('@playwright/test');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const {parseCsv} = require('../src/main/resources/static/bank-csv.js');
const {reconcile} = require('../src/main/resources/static/reconcile-ledger.js');
const {login, mutate, previewStatement, compare} = require('./support.cjs');
const credentials = {username:'import-owner', password:'Synthetic-test-2026!'};
test.use({baseURL:'http://127.0.0.1:18083'});

test('#114 browser files survive partial imports, repeats and stale verification', async ({page, request}) => {
  test.setTimeout(240000);
  const firefly = async (resource, method='GET', data) => {
    const response = await request.fetch('http://127.0.0.1:18082/api/v1/' + resource, {
      method, data, headers:{Authorization:'Bearer ' + process.env.FIREFLY_III_ACCESS_TOKEN, Accept:'application/json'}
    });
    expect(response.ok(), method + ' ' + resource).toBeTruthy();
    return response.status() === 204 ? null : response.json();
  };
  const asset = (await firefly('accounts', 'POST', {name:'Browser Checking',type:'asset',account_role:'defaultAsset',
    currency_code:'USD',opening_balance:'100',opening_balance_date:'2024-12-31'})).data.id;
  const expenses = {};
  for (const name of ['Cafe', 'Shop', 'Bakery']) {
    expenses[name] = (await firefly('accounts','POST',{name:'Browser '+name,type:'expense'})).data.id;
  }
  for (let i=0;i<2;i++) await firefly('transactions','POST',{error_if_duplicate_hash:false,apply_rules:false,fire_webhooks:false,transactions:[{
    type:'withdrawal',date:'2025-01-03',amount:'2.50',description:'Cafe',
    source_id:asset,destination_id:expenses.Cafe,currency_code:'USD'
  }]});
  await mutate(request, '/api/setup', 'POST', {...credentials,token:process.env.SETUP_TOKEN});
  await login(page, credentials);
  // Exercise Firefly's actual opening journal type and prior-day snapshot.
  const partial = await (await mutate(page.request, '/api/accounts/'+asset+'/reconciliation/history','POST',{
    start:'2024-12-31',end:'2025-01-02',balanceDate:'2025-01-02',currency:'USD',tolerance:0,closing:'97',
    rows:[{date:'2025-01-02',description:'',amount:'-10',possible:false}]
  })).json();
  expect(partial.initialIncluded).toBe(true);
  expect(Number(partial.ledgerOpen)).toBe(100);
  expect(Number(partial.ledgerClose)).toBe(100);
  expect(partial.additional).toBe(0);
  expect(partial.outcome).toBe('Unreconciled');
  const csv = 'Date,Description,Amount\n2025-01-02,Shop,-10\n2025-01-03,Cafe,-2.5\n2025-01-03,Cafe,-2.5\n2025-01-03,Cafe,-2.5\n2025-01-05,"Bakery\nID: TEST12345",-5';
  await previewStatement(page, asset, csv);
  await page.fill('#closing','77.5');
  await page.fill('#balance-date','2025-01-31');
  await compare(page);
  const ledgerUrl = `/api/accounts/${asset}/reconciliation/ledger?start=2025-01-01&end=2025-01-31&tolerance=2`;
  const ledger = await (await page.request.get(ledgerUrl)).json();
  const bank = [3,4,5].map(line=>({line,date:'2025-01-03',description:'Cafe',currency:'USD',amount:'-2.5'}));
  for (const entries of [ledger, [...ledger].reverse()]) {
    const result = reconcile(bank,entries,'2025-01-01','2025-01-31',2);
    expect(new Set(result.journals.values()).size).toBe(2);
    expect([...result.results.values()].filter(x=>x === 'No Firefly match found')).toHaveLength(1);
  }
  await expect(page.locator('#rows')).toContainText('Matched');
  await expect(page.locator('#guide-later')).toContainText('1 missing repeated');
  // Map and export only Shop first: Bakery must remain after the partial import.
  await page.locator('#export-review summary').click();
  await page.locator('#export-rows input').last().uncheck();
  await expect(page.locator('#map-accounts')).not.toBeChecked();
  const tags = new Set();
  async function importDownloads(verified, expectedDescriptions, expectedBalance) {
    await page.click('#guide-continue');
    await expect(page.locator('#audit-tag-status')).toContainText('Audit-');
    const prefix = verified ? 'verified' : 'export';
    const batch = 'browser-' + expectedBalance.toString().replace('.','_');
    const content = {};
    for (const ext of ['csv','json']) {
      const download = page.waitForEvent('download');
      await page.click(`#${prefix}-${ext}`);
      const file = await download;
      const target = path.join(__dirname,'fixture',batch+'.'+ext);
      await file.saveAs(target);
      content[ext] = await fs.readFile(target,'utf8');
    }
    const rows = parseCsv(content.csv).slice(1);
    for (const row of rows) tags.add(row.fields.at(-1));
    expect(tags.size).toBe(1);
    const config = JSON.parse(content.json);
    if (expectedBalance === 85) expect(config.roles).toContain('opposing-name');
    expect(config.duplicate_detection_method).toBe(verified ? 'none' : 'classic');
    expect(rows.map(r=>r.fields[2]).sort()).toEqual(expectedDescriptions.sort());
    // Execute the external importer on the exact downloaded files.
    execFileSync('docker',['compose','run','--rm','--no-deps','-e','FIREFLY_III_ACCESS_TOKEN',
      '--entrypoint','php','importer','artisan','importer:import',`/import/${batch}.json`,`/import/${batch}.csv`],
      {cwd:__dirname,timeout:90000,stdio:'pipe'});
    const entries = (await firefly(`accounts/${asset}/transactions?start=2025-01-01&end=2025-01-31`))
      .data.flatMap(x=>x.attributes.transactions);
    const tagged = entries.filter(x=>x.tags.includes([...tags][0]));
    if (expectedBalance === 85) expect(tagged[0].destination_name).toBe('Shop');
    expect(tagged.map(x=>x.description.replace(/[\r\n]/g,'')).sort()).toEqual(
      expectedBalance === 85 ? ['Shop'] : expectedBalance === 80 ? ['BakeryID: TEST12345','Shop'] : ['BakeryID: TEST12345','Cafe','Shop']);
    expect(new Set(entries.map(x=>x.transaction_journal_id)).size).toBe(entries.length);
    const snapshot = await firefly(`accounts/${asset}?date=2025-01-31`);
    expect(Number(snapshot.data.attributes.current_balance)).toBe(expectedBalance);
  }
  await importDownloads(false,['Shop'],85);
  await compare(page);
  await expect(page.locator('#export-rows input')).toHaveCount(1);
  await expect(page.locator('#export-rows')).toContainText('Bakery');
  await page.check('#map-accounts');
  await page.selectOption('#mapping-review [data-line="6"] select',expenses.Bakery);
  await importDownloads(false,['Bakery\nID: TEST12345'],80);
  const afterBakery = await compare(page);
  expect(afterBakery.payload.rows.find(r=>r.date==='2025-01-05').journal).toBeTruthy();
  await expect(page.locator('#verified-panel')).toBeVisible();
  await expect(page.locator('#verified-rows')).toContainText('all 3 separate transactions');
  await page.locator('#verified-rows input').check();
  await page.selectOption('#mapping-review [data-line="5"] select',expenses.Cafe);
  await importDownloads(true,['Cafe'],77.5);
  const history = `/api/accounts/${asset}/reconciliation/history`;
  // Race the first completion from independent sessions, before the browser saves it.
  const second = await page.context().browser().newContext({baseURL:'http://127.0.0.1:18083'});
  let successful;
  try {
    const secondPage = await second.newPage();
    await login(secondPage, credentials);
    await page.route('**/reconciliation/history',async route => {
      if (route.request().method() !== 'POST') return route.continue();
      const evidence = route.request().postDataJSON();
      const results = await Promise.all([page.request,second.request].map(api=>mutate(api,history,'POST',evidence)));
      for (const response of results) expect((await response.json()).outcome).toBe('Reconciled');
      await route.continue();
    });
    successful = await compare(page);
    expect(successful.body.outcome).toBe('Reconciled');
    await page.unroute('**/reconciliation/history');
  } finally { await second.close(); }
  expect((await (await page.request.get(history)).json()).recent).toHaveLength(1);
  // Deleting a matched journal invalidates previously successful evidence.
  const imported = (await firefly(`accounts/${asset}/transactions`)).data.find(x=>
    x.attributes.transactions.some(t=>t.description === 'Shop'));
  await firefly('transactions/'+imported.id,'DELETE');
  const csrf = await (await page.request.get('/api/csrf')).json();
  const stale = await page.request.post(history,{headers:{[csrf.header]:csrf.token},data:successful.payload});
  expect(stale.status()).toBe(409);
  expect((await (await page.request.get(history)).json()).recent).toHaveLength(1);
});

test('#142 mortgage CSV payment and reversal round-trip with the real importer', async ({page, request}) => {
  test.setTimeout(150000);
  const firefly = async (resource, method='GET', data) => {
    const response = await request.fetch('http://127.0.0.1:18082/api/v1/' + resource, {
      method, data, headers:{Authorization:'Bearer ' + process.env.FIREFLY_III_ACCESS_TOKEN, Accept:'application/json'}
    });
    expect(response.ok(), method + ' ' + resource + ': ' + await response.text()).toBeTruthy();
    return response.json();
  };
  const checking = (await firefly('accounts','POST',{name:'Mortgage Paying Checking',type:'asset',
    account_role:'defaultAsset',currency_code:'USD',opening_balance:'1000',opening_balance_date:'2024-12-31'})).data.id;
  const mortgage = (await firefly('accounts','POST',{name:'Synthetic Mortgage',type:'liabilities',
    liability_type:'mortgage',liability_direction:'debit',currency_code:'USD',
    opening_balance:'1000',opening_balance_date:'2024-12-31'})).data.id;
  await firefly('transactions','POST',{error_if_duplicate_hash:false,apply_rules:false,fire_webhooks:false,transactions:[{
    type:'withdrawal',date:'2025-01-03',amount:'100',description:'Existing payment',
    source_id:checking,destination_id:mortgage,currency_code:'USD'
  }]});
  const snapshot = async () => Number((await firefly('accounts/'+mortgage+'?date=2025-01-31')).data.attributes.current_balance);
  const closing = (await snapshot()) + 50 - 20;
  await login(page,credentials);
  await previewStatement(page,mortgage,'Date,Description,Amount\n2025-01-03,Existing payment,100\n2025-01-08,Manual payment,50\n2025-01-11,Payment reversal,-20');
  await page.fill('#closing',String(closing));
  await page.fill('#balance-date','2025-01-31');
  await compare(page);
  await expect(page.locator('#rows')).toContainText('Matched');
  await expect(page.locator('#export-rows input')).toHaveCount(2);
  await page.check('#map-accounts');
  await page.selectOption('#mapping-review [data-line="3"] select',checking);
  await page.selectOption('#mapping-review [data-line="4"] select',checking);
  await page.click('#guide-continue');
  await expect(page.locator('#audit-tag-status')).toContainText('Audit-');
  const files = {};
  for (const ext of ['csv','json']) {
    const pending = page.waitForEvent('download');
    await page.click('#export-'+ext);
    const target = path.join(__dirname,'fixture','mortgage.'+ext);
    await (await pending).saveAs(target);
    files[ext] = await fs.readFile(target,'utf8');
  }
  const config = JSON.parse(files.json);
  expect(config.roles[5]).toBe('account-id');
  expect(parseCsv(files.csv).slice(1).map(r=>r.fields.slice(2,7))).toEqual([
    ['Manual payment','-50.00','USD',checking,'Synthetic Mortgage'],
    ['Payment reversal','-20.00','USD',mortgage,'Mortgage Paying Checking']
  ]);
  execFileSync('docker',['compose','run','--rm','--no-deps','-e','FIREFLY_III_ACCESS_TOKEN',
    '--entrypoint','php','importer','artisan','importer:import','/import/mortgage.json','/import/mortgage.csv'],
    {cwd:__dirname,timeout:90000,stdio:'pipe'});
  const entries = (await firefly('accounts/'+mortgage+'/transactions?start=2025-01-01&end=2025-01-31'))
    .data.flatMap(x=>x.attributes.transactions);
  expect(entries.filter(t=>t.description==='Existing payment')).toHaveLength(1);
  const payment = entries.find(t=>t.description==='Manual payment');
  const reversal = entries.find(t=>t.description==='Payment reversal');
  expect([payment.source_id,payment.destination_id,Number(payment.amount)]).toEqual([checking,mortgage,50]);
  expect([reversal.source_id,reversal.destination_id,Number(reversal.amount)]).toEqual([mortgage,checking,20]);
  expect(await snapshot()).toBe(closing);
  await compare(page);
  await expect(page.locator('#comparison-status')).toContainText('3 of 3 bank rows matched');
  await expect(page.locator('#export-rows input')).toHaveCount(0);
});
