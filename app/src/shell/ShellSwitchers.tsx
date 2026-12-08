import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Check, ChevronsUpDown, Search, Settings } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/ui/dropdown-menu'
import { profileInitials } from '@/lib/profileInitials'
import { studioLogo } from '@/features/organization/preferences'
import type { MyOrganization } from './orgQueries'

export function SearchableSwitcher({ label, title, leading, badge, footer, options, current, searchable = true }: {
  label: string
  title: string
  leading: ReactNode
  badge?: string
  footer?: ReactNode
  options: { id: string; name: string; keywords?: string; to: string; leading?: ReactNode }[]
  current?: string
  searchable?: boolean
}) {
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const first = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    if (!open || !searchable) return
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [open, searchable])
  const visible = options.filter((option) => (option.name + ' ' + (option.keywords ?? '')).toLowerCase().includes(search.trim().toLowerCase()))
  return <DropdownMenu open={open} onOpenChange={(value) => { setOpen(value); if (!value) setSearch('') }}>
    <DropdownMenuTrigger asChild>
      <button type="button" className="shell-switcher" aria-label={label} aria-description={title} title={title}>
        <span className="shell-switcher-decoration">{leading}</span>
        <span className="shell-switcher-name">{title}</span>
        {badge && <span className="shell-stage shell-switcher-decoration">{badge}</span>}
        <ChevronsUpDown className="shell-switcher-decoration shell-chevron" size={14} aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent className="lign-warm shell-menu shell-switcher-menu" align="start">
      {searchable && <div className="shell-menu-search">
        <Search size={15} aria-hidden="true" />
        <input ref={input} value={search} onChange={(event) => setSearch(event.target.value)} aria-label={'Search ' + label.replace(/ switcher|^Switch /g, '').toLowerCase()}
          placeholder="Search…" onKeyDown={(event) => {
            if (event.key === 'Escape' || event.key === 'Tab') return
            event.stopPropagation()
            if (event.key === 'ArrowDown') { event.preventDefault(); first.current?.focus() }
            if (event.key === 'Enter' && visible.length === 1) { event.preventDefault(); first.current?.click() }
          }} />
      </div>}
      {visible.map((option, index) => <DropdownMenuItem key={option.id} asChild className={option.id === current ? 'is-current' : ''}>
        <Link ref={index === 0 ? first : undefined} to={option.to} aria-current={option.id === current ? 'true' : undefined}>
          {option.leading}<span className="shell-menu-name">{option.name}</span>
          {option.id === current && <Check className="shell-menu-check" size={15} aria-hidden="true" />}
        </Link>
      </DropdownMenuItem>)}
      {!visible.length && <div className="shell-menu-empty">No matches</div>}
      {footer && <><DropdownMenuSeparator />{footer}</>}
    </DropdownMenuContent>
  </DropdownMenu>
}

export function StudioSwitcher({ organizations, organization, name }: {
  organizations: MyOrganization[]
  organization?: string
  name: string
}) {
  const tile = (value: string, logoPath?: string | null) => {
    const url = studioLogo(logoPath)
    return url ? <img className="shell-initial" src={url} alt="" /> :
      <span className="shell-initial" aria-hidden="true">{profileInitials(value).slice(0, 1)}</span>
  }
  if (!organizations.length) return <span className="shell-switcher"><span className="shell-switcher-name">{name}</span></span>
  return <SearchableSwitcher label="Organisation switcher" title={name} leading={tile(name, organizations.find((studio) => studio.id === organization)?.logoPath)} current={organization} searchable={organizations.length > 5}
    options={organizations.map((studio) => ({ id: studio.id, name: studio.name, leading: tile(studio.name, studio.logoPath), to: '/overview?org=' + studio.id }))}
    footer={organization && <DropdownMenuItem asChild className="shell-menu-secondary"><Link to={'/settings/organisation?org=' + organization}><Settings size={16} aria-hidden="true" /> Organisation settings</Link></DropdownMenuItem>} />
}
