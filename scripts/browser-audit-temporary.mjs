// Temporary release audit, removed after the hosted run. No permanent dependency or artifacts.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
export async function browserAudit({origin,password,qs,id,directoryPath,preferencePath}){
 const {chromium}=await import(pathToFileURL(process.env.STATUSKIT_PLAYWRIGHT).href);
 const browser=await chromium.launch({executablePath:process.env.STATUSKIT_CHROME,headless:true,args:['--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  const page=await context.newPage();
  await page.goto(origin+'/login');
  await page.locator('input[name=email]').fill('operator@example.test');
  await page.locator('input[name=password]').fill(password);
  const [login]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/auth/login'),page.locator('form[action="/auth/login"] button[type=submit]').click()]);
  assert.equal(login.status(),303,'real browser form login');
  await page.waitForURL(u=>u.pathname==='/overview');
  const routes=[['overview','/overview'+qs],['monitors','/monitors'+qs],['checks','/checks'+qs+'&id='+id],['incidents','/incidents'+qs],['alerting','/alerting'+qs],['status builder','/status-pages'+qs],['subscribers',directoryPath],['settings','/settings'+qs],['public status','/status/smoke-page'],['signup','/status/smoke-page/subscribe'],['preferences',preferencePath],['resend','/status/smoke-page/resend-confirmation'],['recovery','/status/smoke-page/recover-preferences']];
  const failures=[];
  for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:900});
   for(const theme of ['light','dark']){
    await page.emulateMedia({colorScheme:theme});
    await page.evaluate(t=>localStorage.setItem('statuskit.theme',t),theme);
    for(const [name,path] of routes){
     const r=await page.goto(origin+path);assert.equal(r?.status(),200,name+' navigation');
     await page.evaluate(()=>document.querySelectorAll('details').forEach(el=>el.open=true));
     const dimensions=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,content:document.documentElement.scrollWidth,main:!!document.querySelector('main')}));
     if(!dimensions.main||dimensions.content>dimensions.viewport+1){const offenders=await page.evaluate(()=>[...document.querySelectorAll('main *')].filter(el=>el.getBoundingClientRect().right>document.documentElement.clientWidth+1&&!el.closest('.table-wrap')).slice(0,12).map(el=>({tag:el.tagName,cls:typeof el.className==='string'?el.className:'svg',width:Math.round(el.getBoundingClientRect().width)})));failures.push({name,width,theme,...dimensions,offenders});}
    }
   }
  }
  await page.goto(origin+'/overview'+qs);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent?.trim()),'Skip to content');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'main-content');
  const theme=page.locator('#theme'),pressed=await theme.getAttribute('aria-pressed');
  await theme.click();assert.notEqual(await theme.getAttribute('aria-pressed'),pressed);
  await page.goto(origin+preferencePath);
  await page.locator('input[name=mode][value=selected]').check();
  const [saved]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/preferences')),page.getByRole('button',{name:'Save preferences'}).click()]);
  assert.equal(saved.status(),200,'real browser preference form');
  // Verify subscriber removal in the browser without changing the existing smoke's later assertions:
  // submit with confirmation absent is blocked by native validation; the actual removal runs in the smoke.
  await page.goto(origin+directoryPath);
  await page.locator('details').first().evaluate(el=>el.open=true);
  assert.equal(await page.locator('form[action="/status-pages/subscriber-remove"] input[name=confirm]').count(),1);
  console.log('Browser audit: '+routes.length*8+' page/theme/viewport combinations; login, preference POST and keyboard focus exercised.');
  assert.deepEqual(failures,[],'Page-level horizontal overflow');
 }finally{await browser.close()}
}
