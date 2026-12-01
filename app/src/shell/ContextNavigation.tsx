import {useEffect,useRef} from 'react'
import {Link,useLocation,useNavigate} from 'react-router'
import {Lock,Settings2,ArrowLeft} from 'lucide-react'
import {WorkspaceSwitcher} from './WorkspaceSwitcher'
import {ProjectBreadcrumbSwitcher} from './ProjectBreadcrumbSwitcher'
import type {CapabilityMap,CapabilityKey} from '@/types/capabilities'
interface Item {key:string;label:string;to:string;locked?:string}
function NavigationRow({items,active,label,primary=false}:{items:Item[];active:string;label:string;primary?:boolean}){
 const navigate=useNavigate(),rail=useRef<HTMLElement>(null),signature=items.map(i=>i.key+':'+(i.locked??'')).join('|')
 useEffect(()=>{const reveal=()=>{const nav=rail.current,link=nav?.querySelector<HTMLElement>('[aria-current=page]');if(!nav||!link||!nav.clientWidth)return;const n=nav.getBoundingClientRect(),r=link.getBoundingClientRect();nav.scrollLeft+=r.left<n.left?r.left-n.left:r.right>n.right?r.right-n.right:0};reveal();window.addEventListener('resize',reveal);return()=>window.removeEventListener('resize',reveal)},[active,signature])
 return <><nav ref={rail} className={primary?'context-primary-nav':'context-secondary-nav'} aria-label={label}>{items.map(i=><Link key={i.key} to={i.to} aria-label={i.label} aria-current={i.key===active?'page':undefined} title={i.locked??i.label}><span>{i.label}</span>{i.locked&&<Lock size={12} aria-hidden="true"/>}</Link>)}</nav>{primary&&<div className="context-mobile-section"><label htmlFor="context-section">Section</label><select id="context-section" value={active} onChange={e=>{const item=items.find(i=>i.key===e.target.value);if(item)navigate(item.to)}}>{!items.some(i=>i.key===active)&&<option value={active}>Current page</option>}{items.map(i=><option key={i.key} value={i.key}>{i.label}{i.locked?' · Locked':''}</option>)}</select></div>}</>
}
const groups:{key:string;label:string;items:{path:string;label:string;cap:CapabilityKey;aliases?:string[];gate?:'brief'|'design'}[]}[]=[
 {key:'overview',label:'Overview',items:[{path:'overview',label:'Overview',cap:'project.view'}]},
 {key:'brief',label:'Brief & requirements',items:[{path:'brief',label:'Brief',cap:'project.view'},{path:'requirements/areas',label:'Spaces & zones',cap:'requirement.view'},{path:'references',label:'Reference boards',cap:'project.view'},{path:'requirements',label:'Requirements tracker',cap:'requirement.view',aliases:['requirement']}]},
 {key:'design',label:'Design',items:[{path:'proposal',label:'Proposal',cap:'project.view',gate:'brief'},{path:'designs',label:'Design assets',cap:'asset.view',aliases:['asset'],gate:'design'},{path:'deliverables',label:'Deliverables',cap:'project.view',aliases:['deliverable'],gate:'design'}]},
 {key:'review',label:'Review & delivery',items:[{path:'reviews',label:'Reviews',cap:'review.view',aliases:['review'],gate:'design'},{path:'approvals',label:'Approvals',cap:'approval.view',aliases:['approval'],gate:'design'},{path:'releases',label:'Releases',cap:'release.view',aliases:['release'],gate:'design'}]},
 {key:'people',label:'Team & access',items:[{path:'people',label:'Team & access',cap:'project.view'}]},
]
const pageGuidance: Record<string,string> = {
 'overview': 'Current phase, next steps and decisions for this project.',
 'brief': 'Gather requirements and agree the brief, or proceed with an accepted portion of the scope.',
 'requirements/areas': 'Organise the brief into spaces, zones or other parts of your project.',
 'references': 'Explore mood boards and references, then select what belongs in the brief.',
 'requirements': 'Track the agreed requirements and link them to design evidence.',
 'proposal': 'Prepare the response to the brief, review it internally and request client acceptance.',
 'designs': 'Create design files and versions. Get independent internal sign-off before publishing and sharing an exact version.',
 'deliverables': 'Consultants submit their work here for the project team to review and accept.',
 'reviews': 'Internal sign-off clears a version for sharing. Design reviews collect feedback from assigned reviewers.',
 'approvals': 'Request a decision from assigned approvers on an exact, internally approved design version.',
 'releases': 'Assemble issued design packages and their supporting evidence after review and approval.',
 'people': 'Assign project responsibilities and control internal or external access.',
}
export function ProjectNavigation({workspaceId,projectId,projectName,workspaceName,caps,journey}:{workspaceId:string;projectId:string;projectName:string;workspaceName?:string;caps:CapabilityMap;journey?:{briefReady:boolean;designReady:boolean}}){
 const {pathname}=useLocation(),base=`/workspace/${workspaceId}/project/${projectId}/`,part=pathname.slice(base.length)
 const match=groups.flatMap(g=>g.items.map(i=>({group:g.key,item:i}))).sort((a,b)=>b.item.path.length-a.item.path.length).find(x=>[x.item.path,...x.item.aliases??[]].some(p=>part===p||part.startsWith(p+'/')))
 const available=groups.map(g=>({...g,items:g.items.filter(i=>caps[i.cap])})).filter(g=>g.items.length),active=available.find(g=>g.key===match?.group)??available[0]
 const lock=(gate?:'brief'|'design')=>gate&&journey&&!journey.briefReady?'Agree the project brief first':gate==='design'&&journey&&!journey.designReady?'Accept the design proposal first':undefined
 const primary=available.map(g=>({key:g.key,label:g.label,to:base+g.items[0].path,locked:g.items.every(i=>Boolean(lock(i.gate)))?lock(g.items[0].gate):undefined}))
 return <header className="context-header"><div className="context-breadcrumb"><Link className="context-back-link" to={`/workspace/${workspaceId}/projects`}><ArrowLeft size={14} aria-hidden="true"/>Back to workspace</Link><span aria-hidden="true">·</span><WorkspaceSwitcher currentWorkspaceId={workspaceId} currentName={workspaceName}/></div><div className="context-title-row"><div><p className="context-eyebrow">Project</p><div className="context-entity-title"><h2>{projectName}</h2><ProjectBreadcrumbSwitcher workspaceId={workspaceId} currentProjectId={projectId} currentName={projectName} iconOnly/></div></div><span className="context-phase">{journey?journey.designReady?'Detailed design':journey.briefReady?'Design proposal':'Requirements & references':'Checking phase…'}</span></div><NavigationRow items={primary} active={active?.key??'overview'} label="Project sections" primary/>{active&&active.items.length>1&&<NavigationRow items={active.items.map(i=>({key:i.path,label:i.label,to:base+i.path,locked:lock(i.gate)}))} active={match?.item.path??active.items[0].path} label="Project pages"/>}<p className="context-page-guidance">{pageGuidance[match?.item.path??'overview']}</p></header>
}
export function WorkspaceNavigation({workspaceId,name,canManage,canSeeTeam}:{workspaceId:string;name:string;canManage:boolean;canSeeTeam:boolean}){
 const {pathname}=useLocation(),base=`/workspace/${workspaceId}/`,part=pathname.slice(base.length),queues=['reviews','approvals','requirements','releases'],inQueue=queues.includes(part)
 const items=[...(canManage?[{key:'overview',label:'Overview',to:base+'overview'}]:[]),{key:'projects',label:'Projects',to:base+'projects'},{key:'work',label:'Work queue',to:base+'reviews'},...(canSeeTeam?[{key:'people',label:'Team',to:base+'people'}]:[])]
 return <header className="context-header"><div className="context-breadcrumb"><Link to="/workspaces">Workspaces</Link></div><div className="context-title-row"><div><p className="context-eyebrow">Workspace</p><div className="context-entity-title"><h2>{name}</h2><WorkspaceSwitcher currentWorkspaceId={workspaceId} currentName={name} iconOnly/></div></div>{canManage&&<Link className="context-settings" to={base+'settings'} aria-current={part==='settings'?'page':undefined}><Settings2 size={15}/>Workspace settings</Link>}</div><NavigationRow items={items} active={inQueue?'work':part} label="Workspace sections" primary/>{inQueue&&<NavigationRow items={queues.map(q=>({key:q,label:q[0].toUpperCase()+q.slice(1),to:base+q}))} active={part} label="Workspace work queue"/>}</header>
}
