// Local-only: internal leadership sign-off -> exact-recipient sharing -> independent client decisions.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,chmodSync} from 'node:fs'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {ensureAcceptedProposal} from './agree-brief.mjs'
const require=createRequire(new URL('../../app/package.json',import.meta.url)),{createClient}=require('@supabase/supabase-js')
const config=JSON.parse(readFileSync(new URL('../../ops/.tmp/access-local.json',import.meta.url))),f=JSON.parse(readFileSync(new URL('../../ops/.tmp/planning-fixture.json',import.meta.url)))
const url=new URL(config.API_URL);assert(['localhost','127.0.0.1'].includes(url.hostname)&&url.port==='58321')
const opts={auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(i,o)=>fetch(i,{...o,signal:AbortSignal.timeout(25000)})}},service=createClient(config.API_URL,config.SERVICE_ROLE_KEY,opts),anon=createClient(config.API_URL,config.ANON_KEY,opts),stamp=Date.now()
const ok=r=>{assert.equal(r.error,null,r.error?.message);return r.data},deny=(r,code)=>{assert(r.error,'Unexpected success');if(code)assert.equal(r.error.code,code,r.error.message)}
async function login(person){const c=createClient(config.API_URL,config.ANON_KEY,opts);ok(await c.auth.signInWithPassword({email:person.email,password:f.password}));return c}
const owner=await login(f.people.owner),lead=await login(f.people.senior),contributor=await login(f.people.junior)
const memberId=async userId=>ok(await service.from('workspace_members').select('id').eq('workspace_id',f.wsA).eq('user_id',userId).single()).id
const p=ok(await owner.rpc('create_project_full',{p_workspace_id:f.wsA,p_name:'Version sharing '+stamp,p_lead_member_id:await memberId(f.people.senior.userId),p_client_emails:[]})),project=(Array.isArray(p)?p[0]:p).out_project_id
ok(await owner.rpc('add_project_participant',{p_project_id:project,p_workspace_member_id:await memberId(f.people.junior.userId),p_stakeholder_id:null,p_role:'contributor'}))
const people={}
for(const [key,role] of [['client','approver'],['otherClient','approver'],['reviewer','reviewer'],['viewer','observer'],['pending','reviewer']]){
 const email=`versions-${key.toLowerCase()}-${stamp}@example.test`,u=ok(await service.auth.admin.createUser({email,password:f.password,email_confirm:true,user_metadata:{display_name:'Version '+key}})).user,c=await login({email})
 const invitation=ok(await owner.rpc('invite_project_participant',{p_workspace_id:f.wsA,p_project_id:project,p_email:email,p_role:role,p_display_name:'Version '+key}))[0]
 if(key!=='pending')ok(await c.rpc('claim_stakeholder_invitation',{p_token:invitation.out_token}))
 const participant=ok(await service.from('project_participants').select('id').eq('project_id',project).eq('stakeholder_id',invitation.out_stakeholder_id).single()).id
 people[key]={email,userId:u.id,c,participant,sh:invitation.out_stakeholder_id,token:invitation.out_token}
}
await ensureAcceptedProposal(lead,people.client.c,project,people.client.participant,owner)
const client=people.client.c,viewer=people.viewer.c,reviewer=people.reviewer.c,other=people.otherClient.c
const proposal=ok(await client.rpc('get_project_proposal',{p_project_id:project}));assert(proposal.currentRevisionId);assert.equal(ok(await other.rpc('get_project_proposal',{p_project_id:project})).currentRevisionId,null);deny(await other.rpc('get_proposal_revision',{p_revision_id:proposal.currentRevisionId}));assert.equal(ok(await other.from('proposal_revisions').select('id').eq('project_id',project)).length,0)
const asset=ok(await lead.from('design_assets').insert({workspace_id:f.wsA,project_id:project,name:'Shared elevation '+stamp,created_by_profile_id:f.people.senior.userId}).select('id').single()).id
const draft=async()=>ok(await lead.rpc('create_draft_version',{p_project_id:project,p_design_asset_id:asset}))
const upload=async(version,text)=>{const r=ok(await lead.rpc('start_version_file_upload',{p_asset_version_id:version,p_checksum_hex:createHash('sha256').update(text).digest('hex'),p_mime_type:'text/plain',p_size_bytes:Buffer.byteLength(text)}))[0];if(r.out_action==='upload_required')ok(await lead.storage.from(r.out_bucket).upload(r.out_object_path,new Blob([text],{type:'text/plain'})));ok(await lead.rpc('finalize_version_file_upload',{p_file_id:r.out_file_id,p_asset_version_id:version,p_display_name:'Elevation.txt',p_role:'primary'}));return r}
const version=await draft(),file=await upload(version,'Private elevation '+stamp),access=async(c=lead,id=version)=>ok(await c.rpc('get_design_version_access',{p_version_id:id}))
const transition=async(c,action,note='',id=version,expected=null)=>c.rpc('transition_design_version_review',{p_version_id:id,p_expected_version:expected??(await access(c,id)).version,p_action:action,p_note:note})
for(const c of [client,other,reviewer,viewer]){assert.equal(ok(await c.from('asset_versions').select('id').eq('id',version)).length,0);assert.equal(ok(await c.from('design_assets').select('id').eq('id',asset)).length,0);assert.equal(ok(await c.from('version_files').select('id').eq('asset_version_id',version)).length,0);assert((await c.storage.from(file.out_bucket).download(file.out_object_path)).error);deny(await c.rpc('get_design_version_access',{p_version_id:version}))}
deny(await lead.rpc('publish_version',{p_asset_version_id:version}),'23514');deny(await owner.rpc('share_design_version',{p_version_id:version,p_participant_ids:[people.client.participant]}),'42501');deny(await client.rpc('transition_design_version_review',{p_version_id:version,p_expected_version:0,p_action:'submit'}),'42501')
ok(await transition(lead,'submit'));assert(ok(await owner.rpc('get_design_review_queue',{p_workspace_id:f.wsA,p_project_id:project})).items.some(x=>x.id===version));assert.equal(ok(await viewer.rpc('get_design_review_queue',{p_workspace_id:f.wsA,p_project_id:project})).internal,false);assert(ok(await service.from('notifications').select('id').eq('subject_id',version).eq('event_type','design.internal_review_requested').eq('recipient_profile_id',f.people.owner.userId)).length>0);deny(await transition(lead,'approve'),'42501');deny(await transition(contributor,'approve'),'42501');assert.equal(ok(await lead.from('asset_versions').update({notes:'Change after submit'}).eq('id',version).select('id')).length,0);deny(await service.from('asset_versions').update({notes:'Change after submit'}).eq('id',version),'23514');const link=ok(await service.from('version_files').select('id').eq('asset_version_id',version).single()).id;deny(await lead.from('version_files').update({display_name:'Forged new name'}).eq('id',link),'23514')
ok(await transition(owner,'request_changes','Correct the dimension notes'));assert.equal((await access()).stage,'changes_requested');ok(await lead.from('version_files').update({display_name:'Corrected elevation.txt'}).eq('id',link));ok(await transition(lead,'submit'));const reviewVersion=(await access(owner)).version;ok(await transition(owner,'approve','Checked dimensions and scope'));deny(await transition(owner,'approve','',version,reviewVersion),'PT409');ok(await lead.rpc('publish_version',{p_asset_version_id:version}))
assert.equal(ok(await client.from('asset_versions').select('id').eq('id',version)).length,0)
const comment=async(c,body,audience='internal',parent=null)=>ok(await c.from('comments').insert({workspace_id:f.wsA,target_version_id:version,body,author_profile_id:ok(await c.auth.getUser()).user.id,audience,parent_comment_id:parent}).select('id').single()).id
const internalComment=await comment(lead,'Private internal cost discussion'),sharedComment=await comment(lead,'Client-facing design explanation','shared')
const annotation=async(c,audience)=>ok(await c.from('annotations').insert({workspace_id:f.wsA,asset_version_id:version,author_profile_id:ok(await c.auth.getUser()).user.id,anchor_kind:'point',position:{x:0.2,y:0.2},status:'active',audience}).select('id').single()).id
const privatePin=await annotation(lead,'internal'),publicPin=await annotation(lead,'shared')
ok(await owner.rpc('share_design_version',{p_version_id:version,p_participant_ids:[people.client.participant,people.viewer.participant,people.pending.participant]}))
for(const c of [client,viewer]){assert.equal(ok(await c.from('asset_versions').select('id').eq('design_asset_id',asset)).length,1);assert(Buffer.from(await ok(await c.storage.from(file.out_bucket).download(file.out_object_path)).arrayBuffer()).toString().startsWith('Private elevation'));const comments=ok(await c.from('comments').select('id,body').eq('target_version_id',version));assert(comments.some(x=>x.id===sharedComment));assert(!comments.some(x=>x.id===internalComment));const pins=ok(await c.from('annotations').select('id').eq('asset_version_id',version));assert(pins.some(x=>x.id===publicPin));assert(!pins.some(x=>x.id===privatePin))}
assert.equal(ok(await reviewer.from('asset_versions').select('id').eq('id',version)).length,0);assert((await other.storage.from(file.out_bucket).download(file.out_object_path)).error)
await comment(client,'Client feedback');deny(await viewer.from('comments').insert({workspace_id:f.wsA,target_version_id:version,body:'Viewer cannot comment',author_profile_id:people.viewer.userId}),'42501');deny(await client.from('comments').insert({workspace_id:f.wsA,target_version_id:version,parent_comment_id:internalComment,body:'Guess private parent',author_profile_id:people.client.userId}),'42501')
const reply=await comment(lead,'Answer to the client','internal',sharedComment);assert(ok(await client.from('comments').select('id').eq('id',reply)).length===1)
ok(await people.pending.c.rpc('claim_stakeholder_invitation',{p_token:people.pending.token}));assert.equal(ok(await people.pending.c.from('asset_versions').select('id').eq('id',version)).length,1)
const writeDiscussion = (api, body, overrides = {}) => api.rpc('create_internal_design_comment', {
  p_asset_id: asset, p_body: body, ...overrides,
})
const ownerName = ok(await service.from('profiles').select('display_name').eq('id', f.people.owner.userId).single()).display_name
const studioQuestion = 'Design-wide question about the finish @' + ownerName
assert.equal(ok(await lead.rpc('can_open_design_discussion', { p_asset_id: asset })), true)
const thread = ok(await writeDiscussion(lead, studioQuestion, { p_mentions: [f.people.owner.userId, f.people.owner.userId] }))
const threadReply = ok(await writeDiscussion(owner, 'Use the approved sample across revisions.', { p_parent_comment_id: thread }))
assert.equal(ok(await lead.from('comments').select('audience').eq('id', thread).single()).audience, 'internal')
assert.deepEqual(
  ok(await lead.from('comments').select('id').eq('target_design_asset_id', asset)).map(row => row.id).sort(),
  [thread, threadReply].sort(),
)
const mention = ok(await owner.from('notifications').select('recipient_profile_id,payload')
  .eq('event_type', 'design.discussion_mentioned').eq('subject_id', thread).single())
assert.equal(mention.recipient_profile_id, f.people.owner.userId)
assert.deepEqual(mention.payload.deep_link, { kind: 'comment', id: thread })
for (const c of [client, viewer, reviewer]) {
  assert.equal(ok(await c.rpc('can_open_design_discussion', { p_asset_id: asset })), false)
  assert.deepEqual(ok(await c.rpc('list_design_discussion_people', { p_asset_id: asset })), [])
  assert.deepEqual(ok(await c.from('comments').select('id,body').in('id', [thread, threadReply])), [])
  assert.deepEqual(ok(await c.from('notifications').select('id').eq('subject_id', thread)), [])
  deny(await writeDiscussion(c, 'Outside the studio'), '42501')
}
deny(await client.from('comments').insert({
  workspace_id: f.wsA, target_design_asset_id: asset, body: 'External asset comment',
  author_profile_id: people.client.userId, audience: 'shared',
}), '42501')
deny(await writeDiscussion(lead, 'Reply crosses the revision boundary', { p_parent_comment_id: sharedComment }), '23514')
deny(await lead.from('comments').insert({
  workspace_id: f.wsA, target_version_id: version, parent_comment_id: thread,
  body: 'Internal discussion cannot be copied into a shared revision', author_profile_id: f.people.senior.userId,
}), '23514')
const secondAsset = ok(await lead.from('design_assets').insert({
  workspace_id: f.wsA, project_id: project, name: 'Separate drawing ' + stamp,
  created_by_profile_id: f.people.senior.userId,
}).select('id').single()).id
assert.deepEqual(ok(await lead.from('comments').select('id').eq('target_design_asset_id', secondAsset)), [])
deny(await writeDiscussion(lead, 'Cross-design reply', { p_asset_id: secondAsset, p_parent_comment_id: thread }), '23514')
deny(await writeDiscussion(lead, '@Version client', { p_mentions: [people.client.userId] }), '42501')
ok(await lead.rpc('edit_own_comment', { p_comment_id: thread, p_new_body: studioQuestion + '?' }))
assert.equal(ok(await owner.from('comment_edits').select('previous_body').eq('comment_id', thread).single()).previous_body, studioQuestion)
assert.deepEqual(ok(await client.from('comment_edits').select('previous_body').eq('comment_id', thread)), [])
ok(await owner.from('comments').update({ resolved_at: new Date().toISOString() }).eq('id', thread).select('id').single())
deny(await writeDiscussion(lead, 'Thread is resolved', { p_parent_comment_id: thread }), '23514')
ok(await owner.from('comments').update({ resolved_at: null }).eq('id', thread).select('id').single())
console.log('PASS design-wide threads and replies are studio-only, mentions target eligible recipients, and revisions and designs stay separate')
console.log('PASS drafts stay private, distinct leadership signs off, content freezes, only chosen recipients see exact approved version/files, internal discussion stays private and pending invitations inherit exact shares')
const approval=ok(await contributor.rpc('create_approval_draft',{p_project_id:project,p_design_asset_id:asset,p_version_id:version,p_policy:'single',p_approver_sh_ids:[people.client.sh],p_approver_wm_ids:[],p_title:'Client approval only for v1'}));assert.equal(ok(await client.from('approval_requests').select('id').eq('id',approval)).length,0);assert.equal(ok(await service.from('notifications').select('id').eq('subject_id',approval).eq('recipient_profile_id',people.client.userId)).length,0);assert.equal(ok(await client.rpc('get_approval',{p_approval_request_id:approval})),null);deny(await contributor.rpc('send_approval_request',{p_approval_request_id:approval}),'42501');assert.equal(ok(await contributor.rpc('get_approval',{p_approval_request_id:approval})).request.status,'draft');assert.equal(ok(await client.rpc('get_approval',{p_approval_request_id:approval})),null);ok(await lead.rpc('send_approval_request',{p_approval_request_id:approval}));const detail=ok(await client.rpc('get_approval',{p_approval_request_id:approval}));assert.equal(detail.request.id,approval);assert.equal(ok(await other.from('approval_requests').select('id').eq('id',approval)).length,0);assert.equal(ok(await other.rpc('get_approval',{p_approval_request_id:approval})),null);ok(await client.rpc('respond_to_approval',{p_approver_slot_id:detail.slots.find(x=>x.stakeholder_id===people.client.sh).id,p_decision:'approved',p_comment:'Accept this exact version'}))
const draftApproval = () => lead.rpc('create_approval_draft', {
  p_project_id: project, p_design_asset_id: asset, p_version_id: version,
  p_policy: 'single', p_approver_sh_ids: [people.client.sh],
  p_title: 'Regression: approval must use the latest revision',
})
const finalReadiness = async () => ok(await owner.rpc('get_release_readiness_for_publish', {
  p_design_asset_id: asset, p_version_id: version, p_release_type: 'final',
}))
const makeFinalDelivery = async (name) => {
  const release = ok(await owner.rpc('create_release_draft', {
    p_project_id: project, p_name: name, p_release_type: 'final',
  }))
  ok(await owner.rpc('add_release_item', {
    p_release_id: release, p_design_asset_id: asset, p_version_id: version,
  }))
  return release
}
const v1Approved = async (actor) =>
  ok(await actor.rpc('list_client_approved_design_versions', { p_asset_id: asset }))
    .some((row) => row.version_id === version)
assert.equal(await v1Approved(owner), true)
assert.equal(await v1Approved(client), true)
assert.equal(await v1Approved(other), false)
assert.equal((await finalReadiness()).can_publish, true)
const organization = ok(await service.from('workspaces').select('organization_id').eq('id', f.wsA).single()).organization_id
async function deliveryLeader(label, organizationRole, workspaceId) {
  const email = `release-${label}-${stamp}@example.test`
  const user = ok(await service.auth.admin.createUser({ email, password: f.password, email_confirm: true })).user
  ok(await service.from('organization_members').insert({
    organization_id: organization, user_id: user.id, role: organizationRole, status: 'active',
    activated_at: new Date().toISOString(),
  }))
  if (workspaceId) {
    ok(await service.from('workspace_members').insert({
      workspace_id: workspaceId, user_id: user.id, role: 'admin', status: 'active',
      activated_at: new Date().toISOString(),
    }))
  }
  const api = await login({ email })
  assert.equal(ok(await api.rpc('lign_project_role', { p_project_id: project })), null)
  return { api, id: user.id }
}
const otherWorkspace = ok(await owner.rpc('create_workspace_team', {
  p_organization_id: organization, p_name: 'Delivery permissions workspace ' + stamp,
}))
const studioOwner = await deliveryLeader('owner', 'owner')
const workspaceLead = await deliveryLeader('workspace-lead', 'member', f.wsA)
const elsewhereLead = await deliveryLeader('other-workspace', 'member', otherWorkspace)
const canPublishDelivery = async (api, workspaceId = f.wsA) => ok(await api.rpc('lign_has_capability', {
  p_project_id: project, p_workspace_id: workspaceId, p_capability_key: 'release.finalize',
}))
assert.equal(await canPublishDelivery(studioOwner.api), true)
assert.equal(await canPublishDelivery(workspaceLead.api), true)
assert.equal(await canPublishDelivery(lead), true)
assert.equal(await canPublishDelivery(workspaceLead.api, otherWorkspace), false)
assert.equal(await canPublishDelivery(elsewhereLead.api), false)
assert.equal(await canPublishDelivery(contributor), false)
assert.equal(await canPublishDelivery(client), false)

const publishedDelivery = await makeFinalDelivery('Verified final drawing')
const publishPackage = (api, id) => api.rpc('publish_release', { p_release_id: id, p_release_type: 'final' })
deny(await publishPackage(elsewhereLead.api, publishedDelivery), '42501')
deny(await publishPackage(contributor, publishedDelivery), '42501')
deny(await publishPackage(client, publishedDelivery), '42501')
ok(await publishPackage(studioOwner.api, publishedDelivery))
const workspaceDelivery = await makeFinalDelivery('Delivery published by workspace leadership')
ok(await publishPackage(workspaceLead.api, workspaceDelivery))
for (const [id, actor] of [[publishedDelivery, studioOwner], [workspaceDelivery, workspaceLead]]) {
  const release = ok(await service.from('releases').select('status,published_by_profile_id').eq('id', id).single())
  assert.equal(release.status, 'released')
  assert.equal(release.published_by_profile_id, actor.id)
}
console.log('PASS inherited owners and workspace leads publish with their own audit identity; unrelated leaders, contributors and clients cannot publish')

const canSend = async (api) => ok(await api.rpc('lign_has_capability', {
  p_project_id: project, p_workspace_id: f.wsA, p_capability_key: 'approval.send',
}))
assert.deepEqual(await Promise.all([
  canSend(studioOwner.api), canSend(workspaceLead.api), canSend(lead),
  canSend(elsewhereLead.api), canSend(contributor), canSend(client),
]), [true, true, true, false, false, false])
const rejected = ok(await draftApproval())
deny(await elsewhereLead.api.rpc('send_approval_request', { p_approval_request_id: rejected }), '42501')
ok(await workspaceLead.api.rpc('send_approval_request', { p_approval_request_id: rejected }))
console.log('PASS contributors prepare private approval drafts; assigned or inherited leadership sends them')
const rejectedDetail = ok(await client.rpc('get_approval', { p_approval_request_id: rejected }))
ok(await client.rpc('respond_to_approval', {
  p_approver_slot_id: rejectedDetail.slots.find((slot) => slot.stakeholder_id === people.client.sh).id,
  p_decision: 'rejected', p_comment: 'Request a further revision',
}))
const blockedDelivery = await makeFinalDelivery('Delivery must follow latest decision')
assert.equal((await finalReadiness()).can_publish, false)
assert.equal(await v1Approved(owner), false)
deny(await publishPackage(studioOwner.api, blockedDelivery), '23514')
deny(await lead.rpc('finalize_release', { p_release_id: blockedDelivery, p_release_type: 'final' }), '23514')

const prepared = ok(await draftApproval())
const pending = ok(await draftApproval())
ok(await lead.rpc('send_approval_request', { p_approval_request_id: pending }))
const pendingDetail = ok(await client.rpc('get_approval', { p_approval_request_id: pending }))
assert.equal(ok(await client.rpc('can_decide_design_approval_version', { p_approval_request_id: pending })), true)
const clientActions = async () => ok(await client.rpc('get_project_overview', { p_project_id: project })).actions
assert((await clientActions()).some((action) => action.id === `approval-${pending}` && action.canAct))
const next=await draft(),nextFile=await upload(next,'Unshared revision '+stamp);assert.equal(ok(await client.from('asset_versions').select('id').eq('design_asset_id',asset)).length,1);assert((await client.storage.from(nextFile.out_bucket).download(nextFile.out_object_path)).error)
assert(!(await clientActions()).some((action) => action.id === `approval-${pending}`))
assert((await finalReadiness()).blocking_conditions.some((blocker) => blocker.code === 'outdated_delivery_revision'))
const blockedPublish = await publishPackage(workspaceLead.api, blockedDelivery)
deny(blockedPublish, '23514')
assert.match(blockedPublish.error.message, /outdated_delivery_revision/)
assert.equal(ok(await service.from('releases').select('status').eq('id', publishedDelivery).single()).status, 'released')
console.log('PASS final delivery requires the latest revision and latest approval; stale requests leave the action queue')
deny(await draftApproval(), '23514')
deny(await lead.rpc('send_approval_request', { p_approval_request_id: prepared }), '23514')
assert.equal(ok(await client.rpc('can_decide_design_approval_version', { p_approval_request_id: pending })), false)
assert.equal(ok(await other.rpc('can_decide_design_approval_version', { p_approval_request_id: pending })), null)
const staleSlot = pendingDetail.slots.find((slot) => slot.stakeholder_id === people.client.sh).id
for (const extra of [{}, { p_is_veto_cast: false }]) {
  deny(await client.rpc('respond_to_approval', {
    p_approver_slot_id: staleSlot, p_decision: 'approved', p_comment: 'Stale decision', ...extra,
  }), '23514')
}
assert.equal(ok(await service.from('approval_responses').select('id').eq('approver_slot_id', staleSlot)).length, 0)
assert.equal(ok(await client.rpc('get_approval', { p_approval_request_id: approval })).request.status, 'approved')
console.log('PASS a newer private draft blocks creation, sending and responding against the older version')
ok(await owner.rpc('revoke_design_version_share',{p_version_id:version,p_participant_id:people.client.participant}));assert((await client.storage.from(file.out_bucket).createSignedUrl(file.out_object_path,60)).error);assert.equal(ok(await client.from('asset_versions').select('id').eq('id',version)).length,0);assert.equal(ok(await client.rpc('get_approval',{p_approval_request_id:approval})),null);assert.equal(ok(await viewer.from('asset_versions').select('id').eq('id',version)).length,1)
assert((await anon.rpc('get_design_version_access',{p_version_id:version})).error);deny(await client.rpc('grant_design_version_share',{p_version_id:next,p_participant_id:people.client.participant}),'42501');deny(await client.from('design_version_shares').insert({version_id:next,participant_id:people.client.participant,shared_by:people.client.userId}),'42501')
console.log('PASS subsequent versions and approval drafts remain private; sent approval grants only its target; client decisions work; revocation and direct API/storage bypass attempts are denied')
// Formal external reviews also share only their approved target when opened.
const review=ok(await lead.rpc('create_review',{p_project_id:project,p_design_asset_id:asset,p_version_id:version,p_title:'External consultant review',p_policy:'parallel',p_reviewer_wm_ids:[],p_reviewer_sh_ids:[people.reviewer.sh],p_open:false}))
assert.equal(ok(await reviewer.from('asset_versions').select('id').eq('id',version)).length,0)
assert.equal(ok(await reviewer.rpc('get_review',{p_review_id:review})),null)
ok(await lead.rpc('open_review',{p_review_id:review}));assert(ok(await reviewer.rpc('get_review',{p_review_id:review})));assert.equal(ok(await people.pending.c.rpc('get_review',{p_review_id:review})),null)
ok(await reviewer.rpc('respond_to_review',{p_review_id:review,p_response:'signed_off'}))
deny(await lead.rpc('create_review',{p_project_id:project,p_design_asset_id:asset,p_version_id:next,p_title:'Premature external review',p_policy:'parallel',p_reviewer_sh_ids:[people.reviewer.sh]}))
for(const c of [client,viewer,reviewer]){
 assert.equal(ok(await c.from('files').select('storage_ref').eq('id',nextFile.out_file_id)).length,0)
 assert.equal(ok(await c.from('activity_events').select('id,payload').eq('project_id',project)).length,0)
 assert.equal(ok(await c.from('design_version_reviews').select('version_id').eq('version_id',version)).length,0)
 deny(await c.from('vp_read_asset_versions').select('id'))
 for(const [rpc,args] of [['list_reviews_dashboard',{p_ws_id:f.wsA,p_proj_id:project,p_view:'all'}],['list_approvals_dashboard',{p_ws_id:f.wsA,p_proj_id:project,p_view:'all'}],['get_project_review_metrics',{p_proj_id:project}],['get_project_approval_metrics',{p_proj_id:project}],['get_review_chain',{p_root_review_id:review}]]){
  const result=ok(await c.rpc(rpc,args)),encoded=JSON.stringify(result);assert(!encoded.includes(next));assert(!encoded.includes(nextFile.out_object_path));assert(!encoded.includes('Private internal cost discussion'))
 }
}
const otherParticipant=ok(await service.from('project_participants').select('id').eq('project_id',f.pA1).eq('status','active').limit(1))[0].id
deny(await owner.rpc('share_design_version',{p_version_id:version,p_participant_ids:[people.client.participant,otherParticipant]}),'22023')
assert.equal(ok(await client.from('asset_versions').select('id').eq('id',version)).length,0)
ok(await owner.rpc('remove_project_participant',{p_participant_id:people.pending.participant}));assert.equal(ok(await people.pending.c.from('asset_versions').select('id').eq('id',version)).length,0)
console.log('PASS formal review opening, reviewer responses, scoped dashboards/chains, private evidence, atomic cross-project share rejection and participant removal')
// A consultant's own draft remains usable, without opening it to other clients.
ok(await owner.rpc('set_project_participant_access',{p_participant_id:people.reviewer.participant,p_professional_label:'Structural consultant',p_can_submit:true}))
const submission=ok(await reviewer.rpc('create_deliverable_submission',{p_project_id:project,p_title:'Consultant private package',p_asset_id:asset})),submitted=ok(await service.from('deliverable_submissions').select('*').eq('id',submission).single()),v3=submitted.asset_version_id
const bytes='Consultant drawing '+stamp,reserved=ok(await reviewer.rpc('start_version_file_upload',{p_asset_version_id:v3,p_checksum_hex:createHash('sha256').update(bytes).digest('hex'),p_mime_type:'text/plain',p_size_bytes:Buffer.byteLength(bytes)}))[0]
ok(await reviewer.storage.from(reserved.out_bucket).upload(reserved.out_object_path,new Blob([bytes],{type:'text/plain'})));ok(await reviewer.rpc('finalize_version_file_upload',{p_file_id:reserved.out_file_id,p_asset_version_id:v3,p_display_name:'Consultant.txt',p_role:'primary'}))
assert((await viewer.storage.from(reserved.out_bucket).download(reserved.out_object_path)).error)
ok(await reviewer.rpc('transition_deliverable_submission',{p_submission_id:submission,p_action:'submit'}));deny(await contributor.rpc('transition_deliverable_submission',{p_submission_id:submission,p_action:'accept'}),'42501');ok(await owner.rpc('transition_deliverable_submission',{p_submission_id:submission,p_action:'accept',p_note:'Leadership checked consultant drawings'}));assert.equal((await access(owner,v3)).stage,'approved');ok(await owner.rpc('publish_version',{p_asset_version_id:v3}));assert.equal(ok(await viewer.from('asset_versions').select('id').eq('id',v3)).length,0)
assert.equal(ok(await viewer.rpc('lign_can_join_design_presence',{p_topic:'lign:presence:version:'+version})),true);assert.equal(ok(await viewer.rpc('lign_can_join_design_presence',{p_topic:'lign:presence:version:'+next})),false);assert.equal(ok(await client.rpc('lign_can_join_design_presence',{p_topic:'lign:presence:version:'+version})),false);assert.equal(ok(await viewer.rpc('lign_can_join_design_presence',{p_topic:'lign:presence:version:not-a-uuid'})),false)
console.log('PASS consultant-owned draft privacy, leadership-only deliverable acceptance, inherited-owner publication and version-scoped presence authorization')
const path=new URL('../../ops/.tmp/version-sharing-fixture.json',import.meta.url);writeFileSync(path,JSON.stringify({project,asset,version,next,file,nextFile,thread,threadReply,secondAsset,workspace:f.wsA,password:f.password,owner:f.people.owner,lead:f.people.senior,people:Object.fromEntries(Object.entries(people).map(([k,v])=>[k,{email:v.email,userId:v.userId,participant:v.participant,sh:v.sh}]))}));chmodSync(path,0o600)
