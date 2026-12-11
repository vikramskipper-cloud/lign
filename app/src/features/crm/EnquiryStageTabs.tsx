import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu'
import { Segments } from './controls'
import type { Stage } from './queries'

type Value = Stage | 'open'
type Option = { value: Value; label: string; count?: number }

export function EnquiryStageTabs({ stage, options, select }: { stage: Value; options: Option[]; select: (value: Value) => void }) {
  const strip = useRef<HTMLDivElement>(null)
  const probe = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)

  useLayoutEffect(() => {
    const viewport = strip.current
    const fullTabs = probe.current
    if (!viewport || !fullTabs) return
    const measure = () => setCompact(fullTabs.offsetWidth > viewport.clientWidth - 4)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    observer.observe(fullTabs)
    return () => observer.disconnect()
  }, [])

  const closedOptions = options.filter(({ value }) => value === 'won' || value === 'lost')
  const closed = stage === 'won' || stage === 'lost'

  return <div ref={strip} className="crm-enquiry-stage-strip">
    <div ref={probe} className="crm-segments crm-enquiry-stage-probe" aria-hidden="true">
      {options.map(({ value, label, count }) => <span key={value} data-current={stage === value}>
        {label}{count ? <small>{count}</small> : null}
      </span>)}
    </div>
    <div className="crm-enquiry-stage-control" data-compact={compact}>
      <Segments label="Enquiry stages" value={stage} select={select}
        options={compact ? options.filter(({ value }) => value !== 'won' && value !== 'lost') : options} />
      {compact && <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="crm-enquiry-closed-trigger" data-selected={closed}
            aria-label={closed ? 'Closed, ' + closedOptions.find(({ value }) => value === stage)?.label : 'Closed'}>
            Closed <ChevronDown size={12} aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="lign-warm shell-menu crm-menu" align="end">
          {closedOptions.map(({ value, label, count }) => <DropdownMenuItem key={value} onSelect={() => select(value)}>
            {label}{count ? <small className="crm-muted">{count}</small> : null}
          </DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>}
    </div>
  </div>
}
