import * as React from 'react'
import { Link, useBlocker, useParams, useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { humanizeError } from '@/features/shared/errors'
import { invalidateRequirementsLists } from '@/features/shared/invalidate'
import { FullPageLoader } from '@/ui/full-page-loader'
import { Button } from '@/ui/button'
import { Badge } from '@/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs'
import { relative } from '@/lib/formatDate'
import { useProjectBrief,useBriefProposalAccess,useBriefReadiness, type ProjectBriefData, type BriefFile } from './queries'
import { BRIEF_TEMPLATES, CORE_FIELDS,newBriefDocument, type BriefDocument, type BriefItem, type BriefField } from './model'
import { BRIEF_STATUS_LABELS } from './status'
import GatherNeedsStep from './GatherNeedsStep'
import ClarifyRequirementsStep from './ClarifyRequirementsStep'
import BriefAgreementStatus from './BriefAgreementStatus'
import {briefAgreementPhase,type AgreementAction} from './agreementStatus'
import BriefReadiness from './BriefReadiness'
import BriefReviewPackage,{useBriefDirection} from './BriefReviewPackage'
import BriefRevisionComparison from './BriefRevisionComparison'
import BriefReconciliation from './BriefReconciliation'
import {useBriefRequirementChanges} from './reconciliationQueries'
import BriefFeedbackTracker from './BriefFeedbackTracker'
import BriefItemAgreements from './BriefItemAgreements'
import {withCurrentAreaLabels} from './reviewModel'
import {useProjectAreas} from '@/features/areas/queries'
import {briefReadiness,type ReadinessTarget} from './readiness'

const BriefReferenceSelection=React.lazy(()=>import('@/features/planning/BriefReferenceSelection'))
const panel = 'space-y-4 rounded-xl border border-[--color-border] bg-[--color-surface] p-5'
const help = 'text-xs leading-relaxed text-[--color-text-muted]'

function TextField({id,label,value,onChange,hint,disabled,rows=3}:{id:string;label:string;value:string;onChange:(value:string)=>void;hint?:string;disabled?:boolean;rows?:number}) {
  return <div className="space-y-1.5"><label htmlFor={id} className="block text-sm font-medium">{label}</label>{hint&&<p id={`${id}-help`} className={help}>{hint}</p>}<textarea id={id} aria-describedby={hint?`${id}-help`:undefined} className="auth-field min-h-20 resize-y" rows={rows} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)} /></div>
}
function ReferenceDownload({file}:{file:BriefFile}) {
  const [pending,setPending]=React.useState(false)
  return <button type="button" className="auth-link break-all text-left text-sm" disabled={pending} onClick={async()=>{
    setPending(true)
    const {data,error}=await supabase.storage.from('brief-references').createSignedUrl(file.storage_path,60,{download:file.name})
    setPending(false)
    if(error) {toast.error(humanizeError(error));return}
    window.location.assign(data.signedUrl)
  }}>{pending?'Preparing download…':file.name} <span className={help}>({Math.ceil(file.size_bytes/1024)} KB)</span></button>
}

export function ProjectBriefScreen() {
  const {ws_id:workspaceId,proj_id:projectId}=useParams<{ws_id:string;proj_id:string}>()
  const query=useProjectBrief(projectId)
  if(query.isLoading) return <FullPageLoader label="Loading project brief" />
  if(!query.data||query.isError||!projectId||!workspaceId) return <div className="p-6"><h1 className="text-xl font-semibold">Brief unavailable</h1><p role="alert" className="mt-2 text-sm">You need access to this project to view its brief.</p><Button className="mt-3" variant="secondary" onClick={()=>void query.refetch()}>Try again</Button></div>
  if(!query.data.brief&&!query.data.canManage) return <div className="p-6"><h1 className="text-xl font-semibold">Project brief</h1><p className="mt-2 text-sm">Project leadership will start the brief and assign a client or project approver to complete it.</p></div>
  return <BriefEditor key={projectId} data={query.data} workspaceId={workspaceId} projectId={projectId} />
}

function BriefEditor({data,workspaceId,projectId}:{data:ProjectBriefData;workspaceId:string;projectId:string}) {
  const [params,setParams]=useSearchParams()
  const qc=useQueryClient()
  const [document,setDocument]=React.useState<BriefDocument>(()=>data.brief?.document??newBriefDocument(data.organizationDisciplines))
  const [respondent,setRespondent]=React.useState(data.brief?.respondent_participant_id??'')
  const [loadedVersion,setLoadedVersion]=React.useState(data.brief?.edit_version??0)
  const [dirty,setDirty]=React.useState(false)
  const [tab,setTab]=React.useState(()=>['brief','requirements','references','agreement'].includes(new URLSearchParams(window.location.search).get('step')??'')?new URLSearchParams(window.location.search).get('step')!:'brief')
  const [historyId,setHistoryId]=React.useState(()=>data.revisions.some(r=>r.id===params.get('revision'))?params.get('revision')!:'')
  const [error,setError]=React.useState<string|null>(null)
  const [note,setNote]=React.useState('')
  const [decisionComment,setDecisionComment]=React.useState('')
  const [confirmedRevision,setConfirmedRevision]=React.useState('')
  const [uploading,setUploading]=React.useState(false)
  const [areaDraftDirty,setAreaDraftDirty]=React.useState(false)
  const [readinessFocus,setReadinessFocus]=React.useState<{target:ReadinessTarget;nonce:number}|null>(null)
  const saveInFlight=React.useRef(false)
  const currentVersion=data.brief?.edit_version??0
  const confirmationId=data.brief?.current_revision_id??''
  const confirmed=confirmedRevision!==''&&confirmedRevision===confirmationId
  React.useEffect(()=>{setConfirmedRevision('');setDecisionComment('')},[confirmationId])
  React.useEffect(()=>{
    if(!dirty) {setDocument(data.brief?.document??newBriefDocument(data.organizationDisciplines));setRespondent(data.brief?.respondent_participant_id??'');setLoadedVersion(currentVersion)}
  },[currentVersion,dirty,data.brief,data.organizationDisciplines])
  React.useEffect(()=>{
    if(!dirty&&!areaDraftDirty)return
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=''}
    window.addEventListener('beforeunload',warn)
    return()=>window.removeEventListener('beforeunload',warn)
  },[dirty,areaDraftDirty])
  const mutation=useMutation({
    mutationFn:async({rpc,args}:{rpc:string;args:Record<string,unknown>})=>{
      const result=await supabase.rpc(rpc,args)
      if(result.error)throw result.error
      return result.data
    },
    onSuccess:async()=>{
      invalidateRequirementsLists(qc,workspaceId,projectId)
      await Promise.all([qc.invalidateQueries({queryKey:['brief-item-agreements']}),qc.invalidateQueries({queryKey:['brief-readiness']}),qc.invalidateQueries({queryKey:['brief-feedback']}),qc.invalidateQueries({queryKey:['brief-reconciliation']}),qc.invalidateQueries({queryKey:['project-areas']}),qc.invalidateQueries({queryKey:['area-requirements']}),qc.invalidateQueries({queryKey:['requirement-areas']}),qc.invalidateQueries({queryKey:['project-setup']}),qc.invalidateQueries({predicate:q=>q.queryKey[0]==='project'&&q.queryKey[1]===projectId&&q.queryKey[2]==='capabilities'}),qc.invalidateQueries({queryKey:['project-brief']}),qc.invalidateQueries({queryKey:['studio-overview']}),qc.invalidateQueries({queryKey:['overview-project']}),qc.invalidateQueries({queryKey:['overview-hub']})])
    },
    onError:(err)=>setError(humanizeError(err)),
  })
  const blocker=useBlocker((dirty||areaDraftDirty)&&!mutation.isPending)
  React.useEffect(()=>{
    if(blocker.state==='blocked') {
      if(window.confirm(areaDraftDirty?'Discard unsaved brief or area changes?':'Discard unsaved brief changes?')) blocker.proceed()
      else blocker.reset()
    }
  },[blocker,areaDraftDirty])
  const busy=mutation.isPending||uploading
  const history=data.revisions.find(r=>r.id===historyId)
  const shownDocument=history?.document??document
  const files=history?.attachments??data.files
  const canEditDocument=!history&&(data.canEdit||(!data.brief&&data.canManage))
  const editable=canEditDocument&&!busy
  const stale=dirty&&loadedVersion!==currentVersion
  const currentRevision=data.revisions.find(r=>r.id===data.brief?.current_revision_id)
  const shownRevision=history??currentRevision
  const handoffState=useBriefRequirementChanges(projectId,currentRevision?.id??'',tab==='agreement'&&!history&&data.brief?.status==='agreed'&&data.canManage)
  const packageRevision=history??(['awaiting_agreement','agreed'].includes(data.brief?.status??'')?currentRevision:undefined)
  const direction=useBriefDirection(projectId,tab==='agreement'&&!packageRevision)
  const reviewAreas=useProjectAreas(projectId,tab==='agreement'&&!packageRevision)
  const reviewDocument=packageRevision?.document??withCurrentAreaLabels(document,reviewAreas.data?.areas??[])
  const reviewFiles=packageRevision?.attachments??data.files
  const reviewReferences=packageRevision?(packageRevision.document.referenceSelection??[]):direction.data??[]
  const proposalAccess=useBriefProposalAccess(projectId,tab==='agreement'&&!history&&data.brief?.status==='agreed')
  const readinessContext=useBriefReadiness(projectId,respondent,currentVersion,tab==='agreement'&&!history&&(!data.brief||data.brief.status==='draft'||data.brief.status==='submitted'))
  const readiness=briefReadiness({data,document,respondent,metadata:readinessContext.data,metadataError:readinessContext.isError,checking:readinessContext.isFetching,previewLoading:direction.isFetching,previewError:direction.isError,dirty,stale,areaDirty:areaDraftDirty,uploading,loadedVersion})
  React.useEffect(()=>{
    const target=readinessFocus?.target;if(!target||target.kind==='item')return
    const id=target.kind==='field'?`brief-${target.id}`:target.kind==='reference'?`brief-reference-${target.field}-${target.id}`:target.kind==='approver'?'brief-approver':target.kind==='requirements'?'brief-add-item':null
    if(!id)return
    const frame=window.requestAnimationFrame(()=>{const el=window.document.getElementById(id);if(el){const focusable=(el as HTMLInputElement).disabled?el.parentElement:el;focusable?.focus();el.scrollIntoView({block:'center',behavior:'smooth'})}})
    return()=>window.cancelAnimationFrame(frame)
  },[readinessFocus,tab])

  const mutateDocument=(fn:(doc:BriefDocument)=>BriefDocument)=>{setDocument(fn);setDirty(true);setError(null)}
  const changeField=(id:string,patch:Partial<BriefField>)=>mutateDocument(d=>({...d,fields:d.fields.map(f=>f.id===id?{...f,...patch}:f)}))
  const changeItem=(id:string,patch:Partial<BriefItem>)=>mutateDocument(d=>({...d,items:d.items.map(i=>i.id===id?{...i,...patch}:i)}))
  const run=async(rpc:string,args:Record<string,unknown>)=>{
    setError(null)
    try {const result=await mutation.mutateAsync({rpc,args});return {ok:true,result}}
    catch{return {ok:false,result:null}}
  }
  const save=async()=>{
    if(saveInFlight.current)return false
    if(stale){setError('Load the latest brief before saving your changes.');return false}
    saveInFlight.current=true
    try {
      const result=await run('save_project_brief',{p_project_id:projectId,p_document:document,p_expected_version:loadedVersion,p_respondent_participant_id:respondent||null})
      if(result.ok){setDirty(false);toast.success('Brief saved')}
      return result.ok
    } finally {saveInFlight.current=false}
  }
  const changeTab=(next:string)=>{
    if(next===tab)return
    if(areaDraftDirty&&!window.confirm('Discard the unsaved area? Add or save it before switching steps.'))return
    setTab(next)
  }
  const continueTo=async(next:string)=>{
    if(areaDraftDirty){setError('Save or cancel your area changes before continuing.');return}
    if(canEditDocument&&(dirty||!data.brief)&&!await save())return
    setTab(next)
    window.requestAnimationFrame(()=>window.document.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus())
  }
  const transition=async(action:string)=>{
    if(action==='submit'&&(readinessContext.data?.canSubmit===false||!readiness.teamReady||areaDraftDirty||uploading||stale))return
    if(action==='request_agreement'&&(direction.isFetching||direction.isError||direction.isPending||!readiness.clientReady||!readinessContext.data?.canRequest||areaDraftDirty||uploading||stale))return
    const result=await run('transition_project_brief',{p_project_id:projectId,p_expected_version:loadedVersion,p_action:action})
    if(result.ok){setHistoryId('');setConfirmedRevision('');toast.success('Brief stage updated')}
  }
  const respond=async(decision:'agreed'|'changes_requested')=>{
    if(decision==='agreed'&&(!confirmed||dirty||stale||areaDraftDirty))return
    const result=await run('respond_project_brief',{p_project_id:projectId,p_revision_id:decision==='agreed'?confirmedRevision:confirmationId,p_decision:decision,p_comment:decisionComment})
    if(result.ok){setDecisionComment('');setConfirmedRevision('');toast.success(decision==='agreed'?'Brief agreement recorded':'Changes requested')}
  }
  const returnToCurrent=()=>{
    setHistoryId('');setConfirmedRevision('')
    if(params.has('revision')){const next=new URLSearchParams(params);next.delete('revision');setParams(next,{replace:true,preventScrollReset:true})}
  }
  const copyAgreementLink=async()=>{try{await navigator.clipboard.writeText(`${window.location.origin}/workspace/${workspaceId}/project/${projectId}/brief?step=agreement`);toast.success('Agreement link copied')}catch{toast.error('Could not copy the link')}}
  const statusAction=(action:Exclude<AgreementAction,'proposal'|null>)=>{
    if(action==='current'){returnToCurrent();return}
    if(action==='copy'){void copyAgreementLink();return}
    if(action==='feedback'){window.document.getElementById('brief-change-feedback')?.focus();window.document.getElementById('brief-change-feedback')?.scrollIntoView({block:'center',behavior:'smooth'});return}
    if(action==='view_agreed'&&currentRevision){setHistoryId(currentRevision.id);setConfirmedRevision('');return}
    if(action==='review_revision'){
      if(!currentRevision||!data.canRespond)return
      if(dirty&&!window.confirm(`Discard unsaved edits and review requested revision ${currentRevision.number}?`))return
      setDocument(currentRevision.document);setRespondent(currentRevision.respondent_participant_id);setLoadedVersion(currentVersion);setDirty(false);setConfirmedRevision('')
    }
    if(action==='review'||action==='review_revision'){changeTab('agreement');window.requestAnimationFrame(()=>{const el=window.document.getElementById('brief-review-package');el?.focus();el?.scrollIntoView({block:'start',behavior:'smooth'})});return}
    changeTab('brief')
  }
  const readinessAction=(target:ReadinessTarget)=>{
    if(target.kind==='save'){void save();return}
    if(target.kind==='retryReferences'){void direction.refetch();return}
    if(target.kind==='retry'){void readinessContext.refetch();return}
    if(target.kind==='reload'){
      if(dirty&&!window.confirm('Discard local edits and load the latest saved brief?'))return
      setDirty(false);void queryClientRefresh();return
    }
    if(target.kind==='field'){
      if(!document.fields.some(f=>f.id===target.id)&&canEditDocument){const core=CORE_FIELDS.find(f=>f.id===target.id);if(core){if(document.fields.length>=60){setError('Remove an unused question before adding another.');return}mutateDocument(d=>({...d,fields:[...d.fields,{...core}]}))}}
      changeTab('brief')
    }else if(target.kind==='item'||target.kind==='requirements')changeTab('requirements')
    else if(target.kind==='reference')changeTab('references')
    else if(target.kind==='approver')changeTab('agreement')
    setReadinessFocus(prev=>({target,nonce:(prev?.nonce??0)+1}))
  }
  const queryClientRefresh=async()=>{await Promise.all([qc.invalidateQueries({queryKey:['project-brief']}),readinessContext.refetch()])}
  const upload=async(file:File)=>{
    if(file.size>10*1024*1024){setError('Choose a reference file of 10 MB or less.');return}
    setUploading(true);setError(null)
    const path=`${projectId}/${crypto.randomUUID()}`
    try {
      const result=await supabase.storage.from('brief-references').upload(path,file,{contentType:file.type||'application/octet-stream',upsert:false})
      if(result.error)throw result.error
      const registered=await run('register_project_brief_file',{p_project_id:projectId,p_expected_version:loadedVersion,p_path:path,p_name:file.name})
      if(!registered.ok)await supabase.storage.from('brief-references').remove([path])
    }catch(err){setError(humanizeError(err))}finally{setUploading(false)}
  }
  return <div className="lign-warm mx-auto w-full max-w-5xl space-y-5 p-5 md:p-7">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="auth-display text-3xl">Project brief</h1><p className="mt-2 text-sm text-[--color-text-muted]">Capture the overall needs first, then organise requirements and references. Agree the full brief, or activate accepted items for a scoped design proposal.</p></div><div className="flex flex-wrap items-center gap-2"><Badge>{history?`Revision ${history.number}`:data.brief?briefAgreementPhase(data)==='changes_requested'?'Changes requested':BRIEF_STATUS_LABELS[data.brief.status]:'New brief'}</Badge>{dirty&&<Badge variant="warning">Unsaved changes</Badge>}{canEditDocument&&<Button onClick={()=>void save()} disabled={stale||busy||areaDraftDirty}>{busy?'Working…':'Save draft'}</Button>}</div></div>
    {!history&&<p role="status" className={help}>{mutation.isPending?'Working…':areaDraftDirty?'Save or cancel your area changes.':dirty?'Changes are not saved yet.':data.brief?'All changes saved.':'Draft not saved yet. You can save it at any point.'}</p>}
    {error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {stale&&<p role="alert" className="text-sm">Someone saved a newer version. Your edits are preserved here. <button type="button" className="auth-link" onClick={()=>{if(window.confirm('Discard your edits and load the latest brief?'))setDirty(false)}}>Reload latest brief</button></p>}
    {data.brief&&data.revisions.length>0&&<div className="flex flex-wrap items-center gap-3"><label htmlFor="brief-history" className="text-sm">View</label><select id="brief-history" className="auth-field max-w-full sm:w-auto" value={historyId} disabled={dirty||busy||areaDraftDirty} onChange={e=>{setHistoryId(e.target.value);setConfirmedRevision('')}}><option value="">{data.brief.status==='agreed'?'Current agreed brief':data.brief.status==='awaiting_agreement'?'Current agreement request':'Current working brief'}</option>{data.revisions.map(r=><option key={r.id} value={r.id}>Revision {r.number} · {r.decision?.decision==='agreed'?'Agreed':r.decision?.decision==='changes_requested'?'Changes requested':r.id===data.brief?.current_revision_id&&data.brief.status==='awaiting_agreement'?'Awaiting agreement':'Withdrawn'}</option>)}</select></div>}
    {history&&<BriefAgreementStatus data={data} history={history} workspaceId={workspaceId} projectId={projectId} busy={busy} dirty={dirty} areaDirty={areaDraftDirty} onAction={statusAction}/>}
    <Tabs value={tab} onValueChange={changeTab}>
      <TabsList className="h-auto w-full flex-wrap justify-start gap-1"><TabsTrigger value="brief">1. Gather needs</TabsTrigger><TabsTrigger value="requirements">2. Clarify requirements</TabsTrigger><TabsTrigger value="references">3. References</TabsTrigger><TabsTrigger value="agreement">4. Review and agree</TabsTrigger></TabsList>
      <TabsContent value="brief" className="space-y-5">
        <GatherNeedsStep projectId={projectId} workspaceId={workspaceId} document={shownDocument} data={data} respondent={history?.respondent_participant_id??respondent} editable={editable} busy={busy} stale={stale} dirty={dirty} history={Boolean(history)} change={changeField} update={mutateDocument} next={()=>void continueTo('requirements')} go={changeTab} assign={id=>{setRespondent(id);setDirty(true)}}/>
        <details className={panel}><summary className="auth-link cursor-pointer font-medium">Adjust questions for this project</summary><p className={help}>Your organisation’s disciplines set the starting questions for new briefs. Combine disciplines here only when this project needs a different scope. Templates add questions; existing answers stay in place when a template is deselected. Edit or remove optional questions below.</p><div className="flex flex-wrap gap-4">{BRIEF_TEMPLATES.map(t=><label key={t.id} className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!editable} checked={shownDocument.disciplines.includes(t.id)} onChange={e=>mutateDocument(d=>({...d,disciplines:e.target.checked?[...d.disciplines,t.id]:d.disciplines.filter(id=>id!==t.id),fields:e.target.checked?[...d.fields,...t.fields.filter(f=>!d.fields.some(existing=>existing.id===f.id)).map(f=>({...f}))]:d.fields}))} />{t.label}</label>)}</div></details>
      </TabsContent>
      <TabsContent value="requirements" className="space-y-4">
        <ClarifyRequirementsStep focus={readinessFocus?.target.kind==='item'?{itemId:readinessFocus.target.id,field:readinessFocus.target.field,nonce:readinessFocus.nonce}:undefined} projectId={projectId} document={shownDocument} data={data} canEdit={canEditDocument} busy={busy} stale={stale} dirty={dirty} history={Boolean(history)} areaDraftDirty={areaDraftDirty} onAreaDraftChange={setAreaDraftDirty} change={changeItem} update={mutateDocument} next={()=>void continueTo('references')} back={()=>changeTab('brief')}/>
      </TabsContent>
      <TabsContent value="references" className="space-y-4"><React.Suspense fallback={<p>Loading visual direction…</p>}><BriefReferenceSelection projectId={projectId} workspaceId={workspaceId} snapshot={history?history.document.referenceSelection:(data.brief?.status==='awaiting_agreement'||data.brief?.status==='agreed')?currentRevision?.document.referenceSelection:undefined}/></React.Suspense><section className={panel}><h2 className="font-semibold">Reference links</h2><p className={help}>These links are visible to project participants. Add inspiration, specifications, site information or other source material here; use reference boards for private team preparation.</p>{shownDocument.references.map(ref=><div key={ref.id} className="space-y-2">{editable?<div className="grid gap-2 sm:grid-cols-2"><label className="text-sm">Reference label<input id={`brief-reference-label-${ref.id}`} className="auth-field mt-1" value={ref.label} maxLength={200} onChange={e=>mutateDocument(d=>({...d,references:d.references.map(r=>r.id===ref.id?{...r,label:e.target.value}:r)}))} /></label><label className="text-sm">Reference URL<input id={`brief-reference-url-${ref.id}`} className="auth-field mt-1" type="url" value={ref.url} onChange={e=>mutateDocument(d=>({...d,references:d.references.map(r=>r.id===ref.id?{...r,url:e.target.value}:r)}))} /></label><Button variant="ghost" size="sm" onClick={()=>mutateDocument(d=>({...d,references:d.references.filter(r=>r.id!==ref.id)}))}>Remove link</Button></div>:<a className="auth-link break-all text-sm" href={ref.url} target="_blank" rel="noopener noreferrer">{ref.label}</a>}</div>)}{editable&&<Button variant="secondary" onClick={()=>mutateDocument(d=>({...d,references:[...d.references,{id:crypto.randomUUID(),label:'',url:''}]}))}>Add a reference link</Button>}</section><section className={panel}><h2 className="font-semibold">Reference files</h2><p className={help}>Visible to project participants. PDF, PNG, JPEG, WebP, TXT, CSV, DOCX and XLSX; up to 10 MB per file. Saved agreement revisions retain their reference files.</p>{files.map(f=><div key={f.id} className="flex flex-wrap items-center justify-between gap-2"><ReferenceDownload file={f} />{editable&&<Button variant="ghost" size="sm" disabled={dirty} onClick={()=>void run('remove_project_brief_file',{p_project_id:projectId,p_expected_version:loadedVersion,p_file_id:f.id})}>Remove reference</Button>}</div>)}{editable&&<label className="block text-sm">Upload reference file<input className="mt-2 block max-w-full text-sm" type="file" disabled={dirty||!data.brief} accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.docx,.xlsx" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void upload(file)}} /></label>}{editable&&(dirty||!data.brief)&&<p className={help}>Save your draft before uploading or removing files.</p>}{uploading&&<p role="status" className="text-sm">Uploading reference…</p>}</section><footer className={panel+' flex flex-wrap items-center justify-between gap-3'}><Button variant="secondary" disabled={busy} onClick={()=>changeTab('requirements')}>Back to requirements</Button><Button disabled={busy||stale||areaDraftDirty} onClick={()=>void continueTo('agreement')}>{editable&&dirty?'Save and continue to review & agree':'Continue to review & agree'}</Button></footer></TabsContent>
      <TabsContent value="agreement" className="space-y-4">{!history&&<BriefAgreementStatus data={data} canPrepareProposal={proposalAccess.data===true&&!proposalAccess.isError} checkingProposal={proposalAccess.isLoading} proposalError={proposalAccess.isError} retryProposal={()=>void proposalAccess.refetch()} workspaceId={workspaceId} projectId={projectId} busy={busy} dirty={dirty} areaDirty={areaDraftDirty} onAction={statusAction}/>}{!history&&data.brief?.status==='agreed'&&handoffState.data&&(!handoffState.data.prepared||handoffState.data.pending>0)&&<aside role="status" className="rounded-lg border border-[#e8c898] bg-[#fff7eb] p-4 text-sm"><strong>{handoffState.data.prepared?'Agreed · requirement updates pending.':'Agreed · requirement handoff needs review.'}</strong> {handoffState.data.prepared?'Complete the requirement handoff before starting another brief revision.':'Prepare and review the requirement handoff. The agreed brief remains fixed.'} <button className="auth-link" onClick={()=>window.document.getElementById('brief-reconciliation')?.scrollIntoView({block:'start',behavior:'smooth'})}>Review requirement changes</button></aside>}{!packageRevision&&<BriefReadiness data={data} document={shownDocument} respondent={respondent} metadata={readinessContext.data} metadataError={readinessContext.isError} checking={readinessContext.isFetching} previewLoading={direction.isFetching} previewError={direction.isError} dirty={dirty} stale={stale} areaDirty={areaDraftDirty} uploading={uploading} loadedVersion={loadedVersion} busy={busy} canEdit={canEditDocument} workspaceId={workspaceId} projectId={projectId} onAction={readinessAction}/>}
<BriefReviewPackage areas={reviewAreas.data?.areas??[]} areaError={reviewAreas.isError} retryAreas={()=>void reviewAreas.refetch()} document={reviewDocument} files={reviewFiles} references={reviewReferences} referenceLoading={!packageRevision&&direction.isLoading} referenceError={!packageRevision&&direction.isError} onRetry={()=>void direction.refetch()} revision={packageRevision} data={data} metadata={readinessContext.data} canEdit={canEditDocument&&!packageRevision&&!busy} dirty={dirty} onEdit={readinessAction} download={file=><ReferenceDownload file={file}/>}/>
<BriefRevisionComparison key={packageRevision?.id??'working'} revisions={data.revisions} revision={packageRevision} owners={data.owners} current={{document:reviewDocument,files:reviewFiles,references:reviewReferences}} loading={!packageRevision&&direction.isFetching} error={!packageRevision&&direction.isError} onRetry={()=>void direction.refetch()} dirty={dirty}/>
{!history&&currentRevision&&<BriefItemAgreements projectId={projectId} revisionId={currentRevision.id} version={loadedVersion} savedReady={!dirty&&!stale&&!areaDraftDirty&&!busy} onChanged={()=>setConfirmedRevision('')}/>}
{!history&&<BriefFeedbackTracker projectId={projectId} data={data} savedReady={!dirty&&!stale&&!areaDraftDirty&&!busy} briefVersion={loadedVersion} canEdit={canEditDocument&&!packageRevision&&!busy} onEdit={readinessAction} onView={id=>{if(dirty||areaDraftDirty)return;setHistoryId(id);setConfirmedRevision('')}}/>}
<section id="brief-review-decision" aria-label="Brief review decision" className={panel}><h2 className="font-semibold">Review and agreement</h2><p className={help}>The assigned approver can complete the draft and agree the exact revision reviewed by project leadership. Requirements agreement is separate from later design approvals.</p>{packageRevision?<p className="text-sm"><strong>Assigned approver:</strong> {data.approvers.find(a=>a.id===packageRevision.respondent_participant_id)?.name??'Recorded approver (no longer in the project directory)'}</p>:<div id="brief-approver-group" tabIndex={-1} className="text-sm"><label htmlFor="brief-approver">Client / brief approver</label><select id="brief-approver" className="auth-field mt-1" value={history?history.respondent_participant_id:respondent} disabled={!editable||!data.canManage} onChange={e=>{setRespondent(e.target.value);setDirty(true)}}><option value="">Choose a project approver</option>{data.approvers.map(a=><option key={a.id} value={a.id}>{a.name}{a.pending?' (invitation pending)':''}</option>)}</select></div>}{!packageRevision&&data.approvers.length===0&&<p className={help}>Add an approver through <Link className="auth-link" to={`/workspace/${workspaceId}/project/${projectId}/people`}>Project people</Link>, then assign them here.</p>}{!packageRevision&&dirty&&<p className={help}>Save your draft before submitting or requesting agreement.</p>}{!packageRevision&&data.canManage&&(direction.isFetching||direction.isError)&&<p role="status" className={help}>{direction.isError?'Load the selected references successfully before requesting agreement.':'Checking the selected reference package before requesting agreement…'}</p>}{!history&&data.brief&&<div className="flex flex-wrap gap-2">{data.brief.status==='draft'&&(data.canEdit||data.canManage)&&<Button variant="secondary" disabled={busy||!readiness.teamReady||readinessContext.data?.canSubmit===false} onClick={()=>void transition('submit')}>Submit for team review</Button>}{data.canManage&&['draft','submitted'].includes(data.brief.status)&&<Button disabled={busy||direction.isFetching||direction.isError||direction.isPending||!readiness.clientReady||!readinessContext.data?.canRequest} onClick={()=>void transition('request_agreement')}>Review and request agreement</Button>}{data.canManage&&data.canRespond&&data.brief.status==='awaiting_agreement'&&<Button variant="secondary" disabled={busy} onClick={()=>void copyAgreementLink()}>Copy agreement link</Button>}{data.canManage&&['submitted','awaiting_agreement'].includes(data.brief.status)&&<Button variant="secondary" disabled={busy} onClick={()=>void transition('return_to_draft')}>{data.brief.status==='submitted'&&readiness.blocking.length?'Return to draft to make changes':'Return to draft'}</Button>}{data.canManage&&data.brief.status==='agreed'&&<Button variant="secondary" disabled={busy||handoffState.isFetching||handoffState.isError||(handoffState.data?.pending??0)>0} onClick={()=>void transition('revise')}>Start a new revision</Button>}</div>}
        {!history&&data.canRespond&&<div className="space-y-3 rounded-lg border border-[--color-border] p-4"><h3 className="font-medium">Your agreement on revision {currentRevision?.number}</h3><p className={help}>Review the complete saved package above before recording your decision. Your agreement applies only to this revision.</p><TextField id="brief-decision-comment" label="Agreement note or changes requested" value={decisionComment} onChange={setDecisionComment} disabled={busy} /><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmedRevision(e.target.checked?confirmationId:'')} />I agree to this brief revision, including its requirements, preferences, assumptions and references.</label><div className="flex flex-wrap gap-2"><Button disabled={!confirmed||busy||dirty||stale||areaDraftDirty} onClick={()=>void respond('agreed')}>Agree this revision</Button><Button variant="secondary" disabled={!decisionComment.trim()||busy} onClick={()=>void respond('changes_requested')}>Request changes</Button></div></div>}
        {shownRevision&&<div className="space-y-2 text-sm"><p>Revision {shownRevision.number} · reviewed by project leadership {relative(shownRevision.created_at)}</p>{shownRevision.decision?<><p><strong>{shownRevision.decision.decision==='agreed'?'Agreed':'Changes requested'}</strong> by {shownRevision.decision.actorName} · {relative(shownRevision.decision.created_at)}</p>{shownRevision.decision.comment&&<p className="whitespace-pre-wrap">{shownRevision.decision.comment}</p>}</>:<p className={help}>{shownRevision.id===data.brief?.current_revision_id&&data.brief.status==='awaiting_agreement'?'Waiting for the assigned approver.':'This request is no longer current.'}</p>}</div>}
      </section>{!history&&data.brief?.status==='agreed'&&shownRevision?.decision?.decision==='agreed'&&data.canManage&&<BriefReconciliation owners={data.owners} projectId={projectId} workspaceId={workspaceId} revision={shownRevision}/>}</TabsContent>
    </Tabs>
    <details className={panel} open={tab!=='brief'&&(tab!=='requirements'||data.notes.length>0)||undefined}><summary className="auth-link cursor-pointer font-medium">Clarification notes ({data.notes.length})</summary>
    <section className="mt-4 space-y-4" aria-label="Brief clarification"><p className={help}>Discuss unknowns here, then record the agreed answer in the brief before requesting agreement.</p>{data.notes.length===0&&<p className={help}>No clarification notes yet.</p>}{data.notes.map(n=><div key={n.id} className="border-t border-[--color-border] pt-3"><p className={help}>{n.authorName} · {relative(n.created_at)}</p><p className="mt-1 whitespace-pre-wrap break-words text-sm">{n.body}</p></div>)}{data.canComment&&<><TextField id="brief-note" label="Add a clarification note" value={note} onChange={setNote} disabled={busy} /><Button variant="secondary" disabled={!note.trim()||busy} onClick={async()=>{const result=await run('add_project_brief_note',{p_project_id:projectId,p_body:note});if(result.ok)setNote('')}}>Post note</Button></>}</section>
    </details>
  </div>
}
