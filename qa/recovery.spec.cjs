// Disposable Compose project only. No traces, screenshots or reset URLs in test output.
const {test, expect} = require('@playwright/test');
const {execFileSync} = require('node:child_process');
const {login, mutate} = require('./support.cjs');
const origin = 'https://127.0.0.1:18084';
const mailbox = 'http://127.0.0.1:18085/api/v1';
const owner = {username:'root-owner', password:'Synthetic-only-118!'};
const member = {username:'reader', password:'Reader-only-118!'};
const email = 'reader@example.test';
test.use({baseURL:origin, ignoreHTTPSErrors:true, trace:'off', screenshot:'off', video:'off'});

async function denied(api, url, method, data) {
  const csrf = await (await api.get('/api/csrf')).json();
  const response = await api.fetch(url,{method,data,headers:{[csrf.header]:csrf.token}});
  expect(response.status()).toBe(403);
}

async function requestLink(page, username) {
  await page.goto('/recover.html');
  await page.fill('#request [name=username]', username);
  await page.getByRole('button',{name:'Send recovery link'}).click();
  await expect(page.locator('#feedback')).toContainText('15 minutes');
}

async function finish(page, link, password) {
  await page.goto(link);
  await expect(page.locator('#reset')).toBeVisible();
  expect(new URL(page.url()).hash.length).toBe(0);
  await page.fill('#reset [name=password]', password);
  await page.fill('#reset [name=confirm]', password);
  await page.getByRole('button',{name:'Reset password'}).click();
}

test('#118 delivered link is single-use and preserves access boundaries', async ({page, browser, request}) => {
  test.setTimeout(90000);
  test.skip(process.env.COMPOSE_FILE !== "qa/recovery.yaml" || !process.env.COMPOSE_PROJECT_NAME?.endsWith("-mail"), "Use qa/integration.sh");
  const available = async () => (await request.get('/api/recovery/available')).json();
  await expect.poll(available,{timeout:15000}).toBe(true);
  await mutate(request,'/api/setup','POST',{...owner,token:process.env.SETUP_TOKEN});
  await login(page,owner);
  await mutate(page.request,'/api/admin/roles','POST',{name:'Reader',grants:[]});
  const roles = await (await page.request.get('/api/admin/roles')).json();
  const roleId = roles.find(role => role.name === 'Reader').id;
  const profiles = '/api/admin/profiles/';
  await mutate(page.request,'/api/admin/profiles','POST',{...member,roleId});
  await mutate(page.request,profiles+'reader/email','POST',{current:owner.password,email});
  const secondary = {username:'support-admin',password:'Support-only-118!'};
  await mutate(page.request,'/api/admin/profiles','POST',{...secondary,roleId:1});
  const newPage = () => browser.newPage({baseURL:origin,ignoreHTTPSErrors:true});
  const support = await newPage();
  const reader = await newPage();
  const reset = await newPage();
  try {
    await login(support,secondary);
    await denied(support.request,profiles+'root-owner/password','POST',
      {current:secondary.password,password:'Disallowed-change'});
    await denied(support.request,profiles+'root-owner/email','POST',{current:secondary.password,email});
    await login(reader,member);
    await denied(reader.request,profiles+'support-admin/password','POST',
      {current:member.password,password:'Disallowed-change'});
    await denied(reader.request,profiles+'reader/role','PUT',{roleId:1});
    await reset.goto('/login');
    await expect(reset.getByRole('link',{name:'Forgot password?'})).toBeVisible();
    await requestLink(reset,owner.username);
    await requestLink(reset,member.username);
    const messages = async () => (await (await request.get(mailbox+'/messages')).json()).messages;
    await expect.poll(async () => (await messages()).length,{timeout:10000}).toBe(1);
    const [message] = await messages();
    expect(message.To.map(recipient => recipient.Address)).toEqual([email]);
    const body = await (await request.get(mailbox+'/message/'+message.ID)).json();
    const link = body.Text.split(/\s+/).find(word => word.startsWith(origin+'/recover.html#'));
    expect(Boolean(link)).toBe(true);
    const password = 'New-reader-only-118!';
    await finish(reset,link,password);
    await reset.waitForURL(origin+'/login');
    expect((await reader.request.get('/api/me')).status()).toBe(401);
    await finish(reset,link,'Replay-must-fail!');
    await expect(reset.locator('#feedback')).toContainText('invalid or expired');
    await login(reset,{username:member.username,password});
    expect(await (await reset.request.get('/api/me')).json()).toMatchObject({username:'reader',roleId,rootAdmin:false});
    expect((await reset.request.get('/api/admin/profiles')).status()).toBe(403);
    expect((await page.request.get('/api/me')).status()).toBe(200);

    // Fail a real send after a successful SMTP health check.
    execFileSync('docker',['compose','stop','inbox'],{stdio:'pipe'});
    await requestLink(reader,member.username);
    await expect.poll(available,{timeout:18000}).toBe(false);
    await reader.goto('/login');
    await expect(reader.locator('main')).toContainText('Please contact your administrator.');
    await reader.goto('/recover.html');
    await expect(reader.locator('#request')).toBeHidden();
    await expect(reader.locator('#feedback')).toContainText('Please contact your administrator.');
  } finally {
    await Promise.all([support.close(),reader.close(),reset.close()]);
  }
});
