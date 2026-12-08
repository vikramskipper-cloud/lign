// Local browser verification of inherited brief questions and account setup.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright')
const require=createRequire(new URL('../../app/package.json',import.meta.url)),{createClient}=require('@supabase/supabase-js')
const config=JSON.parse(readFileSync(new URL('../../ops/.tmp/access-local.json',import.meta.url))),f=JSON.parse(readFileSync(new URL('../../ops/.tmp/org-profile-fixture.json',import.meta.url)))
const host=new URL(config.API_URL);assert(['localhost','127.0.0.1'].includes(host.hostname)&&host.port==='58321')
const opts={auth:{persistSession:false,autoRefreshToken:false}},service=createClient(config.API_URL,config.SERVICE_ROLE_KEY,opts),api=createClient(config.API_URL,config.ANON_KEY,opts),ok=r=>{assert.equal(r.error,null,r.error?.message);return r.data},base='http://127.0.0.1:5179',stamp=Date.now()
ok(await api.auth.signInWithPassword({email:f.email,password:f.password}))
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_PATH}),contexts=[],errors=[]
async function login(email,password){const c=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(c);const p=await c.newPage();p.setDefaultTimeout(25000);p.on('pageerror',e=>errors.push(e.message));await p.goto(base+'/sign-in');await p.getByLabel('Work email').fill(email);await p.getByLabel('Password',{exact:true}).fill(password);await p.getByRole('button',{name:'Sign in',exact:true}).click();await p.waitForURL(u=>u.pathname!=='/sign-in');return p}
const makeProject=async()=>{const r=ok(await api.rpc('create_project_full',{p_workspace_id:f.ws,p_name:'Inherited brief browser '+Date.now(),p_client_emails:[]}));return(Array.isArray(r)?r[0]:r).out_project_id}
const briefUrl=id=>`${base}/workspace/${f.ws}/project/${id}/brief`
try{
 const owner=await login(f.email,f.password),first=await makeProject()
 await owner.goto(briefUrl(first))
 await owner.getByLabel('Structural design basis',{exact:true}).waitFor()
 assert.equal(await owner.getByLabel('Structural engineering',{exact:true}).isVisible(),false)
 const legacyBefore=ok(await api.rpc('get_project_brief',{p_project_id:f.project})).brief.document
 assert.deepEqual(legacyBefore.disciplines,['fashion'])
 await owner.goto(`${base}/settings/organisation?org=${f.org}`)
 await owner.getByLabel('Structural engineering',{exact:true}).uncheck()
 await owner.getByLabel('Landscape design',{exact:true}).check()
 await owner.getByLabel('Construction coordination',{exact:true}).check()
 await owner.getByLabel('Building services (MEP)',{exact:true}).check()
 assert.equal(await owner.getByLabel('Fashion design',{exact:true}).count(),0)
 await owner.getByRole('button',{name:'Save organisation defaults',exact:true}).click()
 await owner.getByText('Organisation defaults saved.',{exact:true}).waitFor()
 assert.deepEqual(ok(await api.rpc('get_project_brief',{p_project_id:f.project})).brief.document,legacyBefore)
 await owner.goto(briefUrl(f.project))
 assert.equal(await owner.getByLabel('Collection, audience and sizing',{exact:true}).inputValue(),'Legacy sample')
 const second=await makeProject()
 await owner.goto(briefUrl(second))
 await owner.getByLabel('Site conditions and ecology',{exact:true}).waitFor()
 await owner.getByLabel('Site access and logistics',{exact:true}).waitFor()
 await owner.getByLabel('Existing services and capacity',{exact:true}).waitFor()
 await owner.getByRole('button',{name:'Add design scopes',exact:true}).click()
 await owner.getByLabel('Architecture',{exact:true}).check()
 await owner.getByLabel('Site and context',{exact:true}).waitFor()
 assert.deepEqual(ok(await api.rpc('get_organization_design_profile',{p_organization_id:f.org})).disciplines,['building_services','construction','landscaping'])
 await owner.setViewportSize({width:390,height:844});assert(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await owner.screenshot({path:'ops/.tmp/org-discipline-brief-mobile.png',fullPage:true})
 const member=await login(f.member,f.memberPassword);await member.goto(`${base}/settings/organisation?org=${f.org}`);await member.getByText('Your organisation owner or admin manages the default disciplines for new project briefs.',{exact:true}).waitFor();assert.equal(await member.getByRole('button',{name:'Save organisation defaults'}).count(),0)
 console.log('PASS inherited brief questions, collapsed project override, multi-discipline defaults, unchanged saved briefs, member read-only settings and mobile layout')
 const email=`profile-welcome-${stamp}@example.test`,generated=ok(await service.auth.admin.generateLink({type:'invite',email}));ok(await service.from('access_requests').insert({name:'Welcome profile',email,phone:'+91 9999999999',company:'Welcome profile studio',company_role:'Owner',team_size:'2-5',status:'approved',decided_at:new Date().toISOString(),decided_by_profile_id:generated.user.id}))
 const c=await browser.newContext({viewport:{width:390,height:844}});contexts.push(c);const p=await c.newPage();p.setDefaultTimeout(25000);p.on('pageerror',e=>errors.push(e.message));await p.goto(`${base}/set-password#token_hash=${generated.properties.hashed_token}&type=invite`);await p.getByLabel('Interior design',{exact:true}).check();await p.getByLabel('Architecture',{exact:true}).check();await p.getByLabel('New password',{exact:true}).fill(f.password);await p.getByLabel('Confirm password',{exact:true}).fill(f.password);await p.getByRole('button',{name:'Set password',exact:true}).click();await p.getByRole('heading',{name:'Your access is ready',exact:true}).waitFor();const founded=ok(await service.from('access_requests').select('founded_organization_id').eq('email',email).single()).founded_organization_id;assert.deepEqual(ok(await service.from('organizations').select('design_disciplines').eq('id',founded).single()).design_disciplines,['architecture','interiors']);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[])
 console.log('PASS welcome-email password setup captures organisation disciplines at creation and retains the normal sign-in step')
}catch(e){for(let i=0;i<contexts.length;i++){const p=contexts[i].pages()[0];console.log('Failure context',i,new URL(p.url()).pathname,(await p.locator('body').innerText()).slice(-1500));await p.screenshot({path:`ops/.tmp/org-profile-error-${i}.png`,fullPage:true})}throw e}finally{await browser.close()}
