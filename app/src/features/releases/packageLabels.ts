const types: Record<string, string> = {
  final: 'Final',
  internal: 'Internal',
  preview: 'Preview',
  client: 'Client',
  regulatory: 'Regulatory',
  patch: 'Patch',
  hotfix: 'Hotfix',
}

const states: Record<string, string> = {
  draft: 'draft',
  scheduled: 'scheduled',
  released: 'issued',
  superseded: 'superseded',
  withdrawn: 'withdrawn',
}

export function packageTypeLabel(type: string | null) {
  return type ? types[type] ?? 'Other' : 'Unspecified'
}

export function packageLabel(type: string | null, status: string) {
  const subject = type && types[type] ? types[type] + ' package' : 'Package'
  return states[status] ? subject + ' ' + states[status] : subject
}
