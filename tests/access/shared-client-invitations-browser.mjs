// Local UI: reuse invitations from Team & access, then accept the original link.
import assert from'node:assert/strict'
import{readFileSync}from'node:fs'
const{chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright'),f=JSON.parse(readFileSync(new URL('../../ops/.tmp/shared-client-invitation-fixture.json',import.meta.url))),base='http://127.0.0.1:5179'
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_PATH}),contexts=[],errors=[],queued=[]
async function login(person){const c=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(c);const p=await c.newPage();p.setDefaultTimeout(30000);p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(r.url().endsWith('/rpc/queue_invitation_email'))queued.push(r.postDataJSON())});await p.goto(base+'/sign-in');await p.getByLabel('Work email').fill(person.email);await p.getByLabel('Password',{exact:true}).fill(f.password);await p.getByRole('button',{name:'Sign in',exact:true}).click();await p.waitForURL(u=>u.pathname!=='/sign-in');return p}
async function external(page,email,projectId=f.project,role='reviewer'){
 await page.goto(`${base}/workspace/${f.workspace}/project/${projectId}/people`)
 await page.getByRole('button',{name:'Invite external',exact:true}).click()
 const d=page.getByRole('dialog')
 await d.getByLabel('Email',{exact:true}).fill(email)
 await d.getByLabel('Project role',{exact:true}).selectOption(role)
 const response=page.waitForResponse(r=>r.url().endsWith('/rpc/invite_project_participant'))
 await d.getByRole('button',{name:'Create invite link',exact:true}).click()
 const r=await response
 assert(r.ok(),await r.text())
 await d.getByRole('heading',{name:'Project access added',exact:true}).waitFor()
 assert.equal(await d.locator('code').count(),0)
 assert.equal(await d.getByText('/invite/null',{exact:false}).count(),0)
 return d
}
async function create(page,email,label){
 await page.goto(`${base}/workspace/${f.workspace}/projects`)
 await page.getByRole('button',{name:'New project',exact:true}).click()
 const d=page.getByRole('dialog')
 await d.getByLabel('Project name',{exact:true}).fill(label+' '+Date.now())
 await d.getByRole('button', { name: 'Project type', exact: true }).click()
  await d.getByRole('menuitemradio', { name: 'Architecture', exact: true }).click()
 await d.getByRole('button',{name:'Create project',exact:true}).click()
 await page.waitForURL(u=>u.pathname.endsWith('/brief'))
 const projectId=new URL(page.url()).pathname.split('/')[4]
 const result=await external(page,email,projectId,'approver')
 await result.getByText(/already has a pending invitation|already active here/).waitFor()
 await result.getByRole('button',{name:'Done',exact:true}).click()
 return projectId
}
try{
 const lead=await login(f.lead),pendingDialog=await external(lead,f.pending.email);await pendingDialog.getByText(/already has a pending invitation/).waitFor();await lead.screenshot({path:'ops/.tmp/invite-reuse-pending-desktop.png',fullPage:true});await pendingDialog.getByRole('button',{name:'Done',exact:true}).click()
 const activeDialog=await external(lead,f.active.email);await activeDialog.getByText(/already active here/).waitFor();await lead.setViewportSize({width:390,height:844});assert(await lead.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await lead.screenshot({path:'ops/.tmp/invite-reuse-active-mobile.png',fullPage:true});await activeDialog.getByRole('button',{name:'Done',exact:true}).click()
 const owner=await login(f.owner),one=await create(owner,f.pending.email,'Pending client project one'),two=await create(owner,f.pending.email,'Pending client project two')
 const active=await create(owner,f.active.email,'Accepted client project')
 const client=await login(f.pending);await client.goto(`${base}/invite/${f.pending.token}`);await client.getByRole('button',{name:'Accept invitation',exact:true}).click();await client.getByText("You're in.",{exact:true}).waitFor();for(const p of[one,two]){await client.goto(`${base}/workspace/${f.workspace}/project/${p}/overview`);await client.getByRole('heading',{name:'Project overview',exact:true}).waitFor()}
 const accepted=await login(f.active);await accepted.goto(`${base}/workspace/${f.workspace}/project/${active}/overview`);await accepted.getByRole('heading',{name:'Project overview',exact:true}).waitFor()
 assert.deepEqual(queued,[]);assert.deepEqual(errors,[]);console.log('PASS pending/active invitation result UI, no blank copy links or duplicate email queue, repeated project creation, original-link acceptance and added-project sign-in, mobile')
}catch(e){for(let i=0;i<contexts.length;i++){const p=contexts[i].pages()[0];console.log('Failure',i,new URL(p.url()).pathname,(await p.locator('body').innerText()).slice(-2000));await p.screenshot({path:`ops/.tmp/invite-reuse-failure-${i}.png`,fullPage:true})}throw e}finally{await browser.close()}
