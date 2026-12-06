// Local-only: pending and accepted clients across projects without duplicate activation links.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync}from'node:fs'
import {createRequire}from'node:module'
const require=createRequire(new URL('../../app/package.json',import.meta.url)),{createClient}=require('@supabase/supabase-js')
const config=JSON.parse(readFileSync(new URL('../../ops/.tmp/access-local.json',import.meta.url))),f=JSON.parse(readFileSync(new URL('../../ops/.tmp/planning-fixture.json',import.meta.url))),host=new URL(config.API_URL)
assert(['localhost','127.0.0.1'].includes(host.hostname)&&host.port==='58321','Local fixtures only')
const options={auth:{persistSession:false,autoRefreshToken:false}},service=createClient(config.API_URL,config.SERVICE_ROLE_KEY,options),anon=createClient(config.API_URL,config.ANON_KEY,options),stamp=Date.now()
const ok=r=>{assert.equal(r.error,null,r.error?.message);return r.data},deny=r=>assert(r.error,'Unexpected grant')
async function login(person){const api=createClient(config.API_URL,config.ANON_KEY,options);ok(await api.auth.signInWithPassword({email:person.email,password:f.password}));return api}
const owner=await login(f.people.owner),lead=await login(f.people.senior),junior=await login(f.people.junior),wrong=await login(f.people.outsider)
const member=ok(await service.from('workspace_members').select('id').eq('workspace_id',f.wsA).eq('user_id',f.people.senior.userId).single()).id
async function account(label){const email=`reuse-${label.replace(/[^a-z0-9]+/gi,'-')}-${stamp}@example.test`,user=ok(await service.auth.admin.createUser({email,password:f.password,email_confirm:true})).user;return{email,userId:user.id,api:await login({email})}}
async function project(label,emails=[],workspace=f.wsA,legacy=false){const args={p_workspace_id:workspace,p_name:`Shared invitation ${label} ${stamp}`,p_client_emails:emails};if(workspace===f.wsA)args.p_lead_member_id=member;const r=ok(await owner.rpc(legacy?'create_project_full':'create_project_with_client',args));return r[0]}
const inviteArgs=(email,id,ws=f.wsA,role='reviewer')=>({p_workspace_id:ws,p_project_id:id,p_email:email,p_role:role})
const pending=async(email,ws=f.wsA)=>ok(await service.from('invitations').select('id,status,token_hash,expires_at,created_at').eq('workspace_id',ws).eq('kind','stakeholder').eq('email',email).eq('status','sent'))
const client=await account('client'),first=await project('first',[` ${client.email.toUpperCase()} `]),firstInvite=first.out_invites[0]
assert(firstInvite.token);assert.equal(firstInvite.state,'created');const initial=(await pending(client.email))[0]
const second=await project('second',[client.email],f.wsA,true);assert.equal(second.out_invites[0].invitation_id,initial.id);assert.equal(second.out_invites[0].token,null);assert.equal(second.out_invites[0].state,'pending')
const third=await project('third'),direct=ok(await lead.rpc('invite_stakeholder',inviteArgs(client.email.toUpperCase(),third.out_project_id)))[0];assert.equal(direct.out_invitation_id,initial.id);assert.equal(direct.out_token,null)
const fourth=await project('fourth'),metadata=ok(await lead.rpc('invite_project_participant',{...inviteArgs(client.email,fourth.out_project_id),p_professional_label:'Design consultant',p_can_submit:true}))[0];assert.equal(metadata.out_invitation_id,initial.id);assert.equal(metadata.out_token,null)
assert.deepEqual(await pending(client.email),[initial]);assert.equal(ok(await service.from('stakeholders').select('id').eq('workspace_id',f.wsA).eq('email',client.email)).length,1)
assert.equal(ok(await client.api.from('projects').select('id')).length,0);deny(await wrong.rpc('claim_stakeholder_invitation',{p_token:firstInvite.token}));assert.deepEqual(await pending(client.email),[initial])
const privateProject=await project('not assigned'),otherWorkspace=await project('other workspace',[client.email],f.wsB)
assert(otherWorkspace.out_invites[0].token);assert.notEqual(otherWorkspace.out_invites[0].invitation_id,initial.id)
const sameRole=ok(await lead.rpc('invite_project_participant',{...inviteArgs(client.email,fourth.out_project_id),p_professional_label:'Design consultant',p_can_submit:true}))[0];assert.equal(sameRole.out_invitation_id,initial.id)
deny(await lead.rpc('invite_project_participant',{...inviteArgs(client.email,fourth.out_project_id,f.wsA,'approver')}));const pp=ok(await service.from('project_participants').select('role,professional_label,can_submit_deliverables').eq('project_id',fourth.out_project_id).eq('stakeholder_id',metadata.out_stakeholder_id).eq('status','active').single());assert.deepEqual(pp,{role:'reviewer',professional_label:'Design consultant',can_submit_deliverables:true})
const claimResults=await Promise.all([client.api.rpc('claim_stakeholder_invitation',{p_token:firstInvite.token}),client.api.rpc('claim_stakeholder_invitation',{p_token:firstInvite.token})]);assert.equal(claimResults.filter(r=>!r.error).length,1);assert.equal(claimResults.filter(r=>r.error).length,1)
const visible=ok(await client.api.from('projects').select('id')).map(p=>p.id);for(const p of[first,second,third,fourth])assert(visible.includes(p.out_project_id));assert(!visible.includes(privateProject.out_project_id));assert(!visible.includes(otherWorkspace.out_project_id));assert.equal(ok(await service.from('workspace_members').select('id').eq('user_id',client.userId)).length,0);assert.equal(ok(await service.from('organization_members').select('id').eq('user_id',client.userId)).length,0)
for(const [p,role]of[[first,'approver'],[second,'approver'],[third,'reviewer'],[fourth,'reviewer']]){assert.equal(ok(await client.api.rpc('lign_project_role',{p_project_id:p.out_project_id})),role);assert.equal(ok(await client.api.rpc('lign_has_capability',{p_project_id:p.out_project_id,p_workspace_id:f.wsA,p_capability_key:'project.view'})),true);assert.equal(ok(await client.api.rpc('lign_has_capability',{p_project_id:p.out_project_id,p_workspace_id:f.wsA,p_capability_key:'project.manage_access'})),false)}
const active=await project('active client',[client.email]);assert.equal(active.out_invites[0].state,'active');assert.equal(active.out_invites[0].token,null);assert.equal(active.out_invites[0].invitation_id,null);assert.equal((await pending(client.email)).length,0)
const activeTarget=await project('active invite dialog'),activeResult=ok(await lead.rpc('invite_stakeholder',inviteArgs(client.email,activeTarget.out_project_id)))[0];assert.equal(activeResult.out_invitation_id,null);assert.equal(activeResult.out_token,null)
console.log('PASS creation/wrapper/direct invitations share one unchanged pending link; exact recipient accepts once; all assigned projects and per-project roles activate, without workspace/org membership; accepted clients need no new invite')
// Expired and revoked links cannot be reused; existing timestamps are not silently extended.
const expired=await account('expired'),expiredP=await project('expired first',[expired.email]),old=expiredP.out_invites[0];ok(await service.from('invitations').update({expires_at:new Date(Date.now()-1000).toISOString()}).eq('id',old.invitation_id));const renewedP=await project('expired renewed',[expired.email]),renewed=renewedP.out_invites[0];assert(renewed.token);assert.notEqual(renewed.invitation_id,old.invitation_id);assert.equal(ok(await service.from('invitations').select('status').eq('id',old.invitation_id).single()).status,'expired');deny(await expired.api.rpc('claim_stakeholder_invitation',{p_token:old.token}));ok(await expired.api.rpc('claim_stakeholder_invitation',{p_token:renewed.token}))
const revoked=await account('revoked'),revokedP=await project('revoked first',[revoked.email]),revokedInvite=revokedP.out_invites[0];ok(await owner.rpc('revoke_invitation',{p_invitation_id:revokedInvite.invitation_id}));const reissuedP=await project('revoked reissued',[revoked.email]),reissued=reissuedP.out_invites[0];deny(await revoked.api.rpc('claim_stakeholder_invitation',{p_token:revokedInvite.token}));ok(await revoked.api.rpc('claim_stakeholder_invitation',{p_token:reissued.token}))
const blocked=await account('workspace revoked'),blockedP=await project('workspace blocked',[blocked.email]),blockedInvite=blockedP.out_invites[0];ok(await service.from('stakeholders').update({status:'revoked',revoked_at:new Date().toISOString()}).eq('id',blockedInvite.stakeholder_id));deny(await blocked.api.rpc('claim_stakeholder_invitation',{p_token:blockedInvite.token}));deny(await lead.rpc('invite_stakeholder',inviteArgs(blocked.email,third.out_project_id)));assert.equal(ok(await service.from('stakeholders').select('status').eq('id',blockedInvite.stakeholder_id).single()).status,'revoked')
console.log('PASS expired/revoked invitation handling and workspace revocation protection')
// Concurrent new invitations and acceptance share the canonical workspace/email lock.
const parallel=await account('parallel'),targets=await Promise.all([project('parallel one'),project('parallel two')]);const parallelResults=(await Promise.all(targets.map(p=>lead.rpc('invite_stakeholder',inviteArgs(parallel.email,p.out_project_id))))).map(r=>ok(r)[0]);assert.equal(parallelResults.filter(r=>r.out_token).length,1);assert.equal(new Set(parallelResults.map(r=>r.out_invitation_id)).size,1);assert.equal((await pending(parallel.email)).length,1);const parallelToken=parallelResults.find(r=>r.out_token).out_token,parallelExtra=await project('parallel claim race');const races=await Promise.all([parallel.api.rpc('claim_stakeholder_invitation',{p_token:parallelToken}),lead.rpc('invite_stakeholder',inviteArgs(parallel.email,parallelExtra.out_project_id))]);ok(races[0]);ok(races[1]);assert(ok(await parallel.api.from('projects').select('id')).some(p=>p.id===parallelExtra.out_project_id))
const parallelCreation=await account('parallel creation'),creations=await Promise.all([project('parallel creation one',[parallelCreation.email]),project('parallel creation two',[parallelCreation.email])]);assert.equal(creations.filter(p=>p.out_invites[0].token).length,1);assert.equal(new Set(creations.map(p=>p.out_invites[0].invitation_id)).size,1)
// All denied paths must leave existing invitations and project roles unchanged.
for(const a of[inviteArgs(client.email,privateProject.out_project_id,f.wsB),inviteArgs(client.email,otherWorkspace.out_project_id,f.wsB),inviteArgs(client.email,third.out_project_id,f.wsA,'lead')])deny(await lead.rpc('invite_stakeholder',a))
deny(await junior.rpc('invite_stakeholder',inviteArgs(client.email,third.out_project_id)));deny(await anon.rpc('invite_stakeholder',inviteArgs(client.email,third.out_project_id)));deny(await wrong.rpc('invite_stakeholder',inviteArgs(client.email,third.out_project_id)));assert((await anon.rpc('claim_stakeholder_invitation',{p_token:parallelToken})).error)
const badEmail=`rollback-${stamp}@example.test`,name=`Invalid batch ${stamp}`;deny(await owner.rpc('create_project_with_client',{p_workspace_id:f.wsA,p_name:name,p_client_emails:[badEmail,'not an email']}));assert.equal(ok(await service.from('projects').select('id').eq('name',name)).length,0);assert.equal(ok(await service.from('stakeholders').select('id').eq('email',badEmail)).length,0)
writeFileSync(new URL('../../ops/.tmp/shared-client-invitation-fixture.json',import.meta.url),JSON.stringify({workspace:f.wsA,project:third.out_project_id,owner:f.people.owner,lead:f.people.senior,password:f.password,active:{email:client.email,userId:client.userId},pending:{email:parallelCreation.email,userId:parallelCreation.userId,token:creations.find(p=>p.out_invites[0].token).out_invites[0].token,invitationId:creations[0].out_invites[0].invitation_id}}))
console.log('PASS concurrent invites, create/create and claim/invite races, tenant/role denial, atomic invalid-batch rollback')

const landscapeOrganization = ok(await service.from('organizations').insert({
  name: `Landscape studio ${stamp}`,
  slug: `landscape-studio-${stamp}`,
}).select('id').single()).id
ok(await service.from('organization_members').insert({
  organization_id: landscapeOrganization, user_id: f.people.owner.userId, role: 'owner', status: 'active',
}))
const landscapeWorkspace = ok(await owner.rpc('create_workspace_team', {
  p_organization_id: landscapeOrganization, p_name: 'Landscape',
  p_lead_user_id: f.people.owner.userId, p_member_user_ids: [],
}))
const landscape = await project('landscape', [], landscapeWorkspace)
const landscapeInvite = ok(await owner.rpc('invite_stakeholder',
  inviteArgs(client.email, landscape.out_project_id, landscapeWorkspace, 'reviewer')))[0]
const sharedProjects = async () => ok(await client.api.rpc('list_my_shared_projects'))
assert(!(await sharedProjects()).some((item) => item.organization_id === landscapeOrganization))
const landscapeIdentity = ok(await client.api.rpc('claim_stakeholder_invitation', { p_token: landscapeInvite.out_token }))
const studioProjects = await sharedProjects()
const architect = studioProjects.find((item) => item.project_id === first.out_project_id)
const landscapeReview = studioProjects.find((item) => item.project_id === landscape.out_project_id)
assert.equal(architect.project_role, 'approver')
assert.equal(landscapeReview.project_role, 'reviewer')
assert.notEqual(architect.organization_id, landscapeReview.organization_id)
const landscapeParticipant = ok(await service.from('project_participants').select('id')
  .eq('project_id', landscape.out_project_id).eq('stakeholder_id', landscapeIdentity).single())
ok(await owner.rpc('remove_project_participant', { p_participant_id: landscapeParticipant.id }))
const afterRevocation = await sharedProjects()
assert(afterRevocation.some((item) => item.project_id === first.out_project_id))
assert(!afterRevocation.some((item) => item.project_id === landscape.out_project_id))
console.log('PASS cross-studio Shared projects, independent role and revocation for one sign-in')
