import { lazy, Suspense, useRef, useState } from 'react'
import { BookOpen, CircleHelp, Keyboard, Mail } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu'

// During the beta, the platform admin inbox handles product enquiries.
export const feedbackAddress = 'mailto:admin@lignhq.com?subject=LIGN%20feedback'
const HelpDetails = lazy(() => import('./ShellHelpDetails'))
const supportAddress = 'mailto:admin@lignhq.com?subject=LIGN%20support'

export function ShellHelp() {
  const [dialog, setDialog] = useState<'docs' | 'shortcuts' | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  return <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button ref={trigger} className="shell-icon" type="button" aria-label="Help" title="Help"><CircleHelp size={16} aria-hidden="true" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="lign-warm shell-menu">
        <DropdownMenuItem onSelect={() => setDialog('docs')}><BookOpen size={16} /> Docs</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setDialog('shortcuts')}><Keyboard size={16} /> Keyboard shortcuts</DropdownMenuItem>
        <DropdownMenuItem asChild><a href={supportAddress}><Mail size={16} /> Contact support</a></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {dialog && <Suspense fallback={null}><HelpDetails dialog={dialog} trigger={trigger} close={() => setDialog(null)} /></Suspense>}
  </>
}
