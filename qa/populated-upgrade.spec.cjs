const {test, expect} = require('@playwright/test');
const {login, mutate} = require('./support.cjs');
const {UPGRADE_ACCOUNT:id, QA_PHASE:phase, ROCKETFLY_TAG:tag} = process.env;
const owner = {username:'upgrade-owner',password:'Disposable-Upgrade-2026!'};
const viewer = {...owner,username:'upgrade-viewer'};
const root = '/api/accounts/'+id+'/reconciliation/';
const grants = [{kind:'account',id},{kind:'utility',id:'reconciliation'}];
test.use({baseURL:'http://127.0.0.1:18086'});
async function read(api, path) {
  const response = await api.get(path);
  expect(response.status(),path).toBe(200);
  return response.json();
}
test('#117 populated installation '+phase, async ({page,request}) => {
  test.setTimeout(60000);
  expect(id).toMatch(/^\d+$/);
  if (phase === 'seed') {
    await mutate(request,'/api/setup','POST',{...owner,token:process.env.SETUP_TOKEN});
  }
  await login(page,owner);
  const api = page.request;
  expect('v'+(await read(api,'/version.json')).version).toBe(tag);
  const preference = '/api/me/currency-display';
  if (phase === 'seed') {
    await mutate(api,preference,'PUT',{symbols:true});
    await mutate(api,'/api/admin/roles','POST',{name:'Limited',grants});
    const roleId = (await read(api,'/api/admin/roles')).find(r=>r.name==='Limited').id;
    await mutate(api,'/api/admin/profiles','POST',{...viewer,roleId});
    const start='2025-01-01', end='2025-01-02';
    const ledger = await read(api,root+'ledger?start='+start+'&end='+end+'&tolerance=0');
    expect(ledger).toHaveLength(1);
    await mutate(api,root+'history','POST',{start,end,balanceDate:end,tolerance:0,currency:'USD',closing:'-10',
      rows:[{date:end,description:'Shop',amount:'-10',journal:ledger[0].journal,possible:false}]});
  }
  expect((await read(api,preference)).symbols).toBe(true);
  const accounts = await read(api,'/api/accounts?type=asset');
  const other = accounts.find(a=>a.attributes.name==='Browser Checking');
  expect(other).toBeDefined();
  expect(String(other.id)).not.toBe(id);
  const history = (await read(api,root+'history')).recent;
  expect(history).toHaveLength(1);
  expect(history[0].balanceDate).toBe('2025-01-02');
  expect(Number(history[0].bankClose)).toBe(-10);
  await page.context().clearCookies();
  await login(page,viewer);
  expect((await read(api,root+'history')).recent).toEqual(history);
  expect((await api.get('/api/accounts/'+other.id+'/reconciliation/history')).status()).toBe(403);
  expect((await api.get('/api/admin/profiles')).status()).toBe(403);
});
