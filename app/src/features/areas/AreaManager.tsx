import { useConfirm } from '@/ui/dialog'
import { useEffect, useState } from 'react'
import { useMutation,useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { humanizeError } from '@/features/shared/errors'
import { useProjectAreas,type Area } from './queries'
import { Button } from '@/ui/button'
export default function AreaManager({projectId,embedded=false,disabled=false,onDraftChange}:{projectId:string;embedded?:boolean;disabled?:boolean;onDraftChange?:(dirty:boolean)=>void}){
  const confirmAction = useConfirm()

 const query=useProjectAreas(projectId),qc=useQueryClient()
 const [editing,setEditing]=useState<Area|null>(null),[name,setName]=useState(''),[kind,setKind]=useState('Space'),[description,setDescription]=useState(''),[parent,setParent]=useState(''),[error,setError]=useState('')
 const dirty=editing?name!==editing.name||kind!==editing.kind||description!==editing.description||parent!==(editing.parent_area_id??''):Boolean(name.trim()||description.trim()||parent||kind!=='Space')
 useEffect(()=>{onDraftChange?.(dirty)},[dirty,onDraftChange])
 useEffect(()=>()=>onDraftChange?.(false),[onDraftChange])
 const reset=()=>{setEditing(null);setName('');setKind('Space');setDescription('');setParent('');setError('')}
 const mutation=useMutation({mutationFn:async({rpc,args}:{rpc:string;args:Record<string,unknown>})=>{const r=await supabase.rpc(rpc,args);if(r.error)throw r.error},onSuccess:async()=>{reset();await Promise.all([qc.invalidateQueries({queryKey:['project-areas']}),qc.invalidateQueries({queryKey:['requirement-areas']}),qc.invalidateQueries({queryKey:['area-requirements']})])},onError:e=>setError(humanizeError(e))})
 const busy=mutation.isPending||disabled
 if(query.isLoading)return <p role="status">Loading project areas…</p>
 if(query.isError)return <p role="alert">Could not load project areas. <button className="auth-link" onClick={()=>void query.refetch()}>Retry</button></p>
 const areas=query.data?.areas.filter(a=>!a.archived)??[],canManage=query.data?.canManage
 return <section className={embedded?'mt-4 space-y-3':'space-y-3 rounded-xl border border-[var(--color-border)] p-4'}><h2 className="font-semibold">Project areas</h2><p className="text-sm text-[var(--color-text-muted)]">Start with project-wide needs. Add optional spaces and nested zones, or use labels such as Product, Component, Collection or Look.</p>
 {areas.length>0&&<ul className="space-y-2">{areas.map(a=><li key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2"><div className="min-w-0"><p className="break-words text-sm">{a.path} <span className="text-xs text-[var(--color-text-muted)]">· {a.kind}</span></p>{a.description&&<p className="break-words text-xs text-[var(--color-text-muted)]">{a.description}</p>}</div>{canManage&&<div className="flex gap-3 text-xs"><button className="auth-link" disabled={busy} onClick={()=>{setEditing(a);setName(a.name);setKind(a.kind);setDescription(a.description);setParent(a.parent_area_id??'');setError('')}} aria-label={`Edit ${a.path}`}>Edit</button><button className="auth-link" disabled={busy} onClick={async ()=>{if((await confirmAction({ title: `Archive ${a.path}?`, description: "Active children and assigned requirements must be removed first.", confirmLabel: "Archive area", tone: 'danger' })))mutation.mutate({rpc:'archive_project_area',args:{p_area_id:a.id}})}} aria-label={`Archive ${a.path}`}>Archive</button></div>}</li>)}</ul>}
 {!canManage&&<p className="text-sm">Project leadership manages areas while the brief is a draft. Start a new brief revision to change an agreed structure.</p>}
 {canManage&&<details open={editing?true:undefined}><summary className="auth-link cursor-pointer text-sm">{editing?'Edit area':'Add a space or zone'}</summary><form className="mt-3 space-y-3" onSubmit={e=>{e.preventDefault();mutation.mutate({rpc:'save_project_area',args:{p_project_id:projectId,p_area_id:editing?.id??null,p_parent_id:parent||null,p_name:name,p_kind:kind,p_description:description}})}}>
 <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="text-sm">Area name<input className="auth-field mt-1 w-full" required maxLength={160} value={name} disabled={busy} onChange={e=>setName(e.target.value)} /></label><label className="text-sm">Area label<input className="auth-field mt-1 w-full" required maxLength={60} value={kind} disabled={busy} onChange={e=>setKind(e.target.value)} placeholder="Space, Zone, Product, Component…" /></label><div className="min-w-0 text-sm"><label htmlFor="area-parent">Parent area</label><select id="area-parent" className="auth-field mt-1 w-full max-w-full" value={parent} disabled={Boolean(editing)||busy} onChange={e=>{setParent(e.target.value);if(!editing)setKind(e.target.value?'Zone':'Space')}}><option value="">Project (top level)</option>{areas.filter(a=>a.depth<8).map(a=><option key={a.id} value={a.id}>{a.path}</option>)}</select></div><label className="text-sm">Area description<input className="auth-field mt-1 w-full" maxLength={2000} value={description} disabled={busy} onChange={e=>setDescription(e.target.value)} /></label></div><div className="flex gap-2"><Button size="sm" disabled={busy||!name.trim()||!kind.trim()}>{editing?'Save area':'Add area'}</Button>{(editing||dirty)&&<Button type="button" size="sm" variant="secondary" disabled={busy} onClick={reset}>{editing?'Cancel edit':'Cancel area'}</Button>}</div></form></details>}
 {error&&<p role="alert" className="text-sm text-danger">{error}</p>}
 </section>
}
