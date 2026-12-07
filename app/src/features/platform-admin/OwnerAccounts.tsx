import { useState } from 'react'
import { toast } from 'sonner'
import {
  useAccessRequests,
  useEmailOutbox,
  useResendAccessWelcome,
  type AccessRequest,
} from '@/features/access/accessRequests'
import { Button } from '@/ui/button'
import { Input } from '@/ui/input'
import { absolute } from '@/lib/formatDate'

export function Component() {
  const [search, setSearch] = useState('')
  const owners = useAccessRequests('approved')
  const outbox = useEmailOutbox('all')
  const resend = useResendAccessWelcome()
  const welcomeByEmail = new Map<string, string>()
  for (const email of outbox.data ?? []) {
    if (
      email.template === 'access_request_approved' &&
      !welcomeByEmail.has(email.toEmail)
    ) {
      welcomeByEmail.set(email.toEmail, email.status)
    }
  }
  const latestByEmail = new Map<string, AccessRequest>()
  for (const owner of owners.data ?? []) {
    const shown = latestByEmail.get(owner.email)
    if (
      !shown ||
      (!shown.foundedOrganizationId && owner.foundedOrganizationId)
    ) {
      latestByEmail.set(owner.email, owner)
    }
  }
  const query = search.trim().toLowerCase()
  const rows = [...latestByEmail.values()].filter(({ name, email, company }) =>
    [name, email, company].some((value) => value.toLowerCase().includes(query)),
  )
  return (
    <section className="platform-admin-owners">
      <div className="platform-admin-toolbar">
        <h1 className="auth-display">Owner accounts</h1>
        <Input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label="Search owners"
          placeholder="Search name, email or studio"
        />
      </div>
      {owners.isPending ? (
        <p role="status">Loading owner accounts…</p>
      ) : owners.isError ? (
        <div role="alert">
          <p>Could not load owner accounts.</p>
          <Button variant="secondary" onClick={() => void owners.refetch()}>
            Retry
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <p>
          {search.trim()
            ? 'No owners match your search.'
            : 'No owners have been approved yet.'}
        </p>
      ) : (
        <div className="platform-admin-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Owner</th>
                <th scope="col">Studio</th>
                <th scope="col">Status</th>
                <th scope="col">Approved</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((owner) => {
                const delivery = welcomeByEmail.get(owner.email)
                const status = owner.foundedOrganizationId
                  ? 'Activated'
                  : delivery === 'failed'
                    ? 'Email failed'
                    : delivery === 'queued'
                      ? 'Email queued'
                      : 'Awaiting setup'
                return (
                  <tr key={owner.id}>
                    <td>
                      <strong>{owner.name}</strong>
                      <div>{owner.email}</div>
                    </td>
                    <td>{owner.company || '—'}</td>
                    <td>{status}</td>
                    <td>{owner.decidedAt ? absolute(owner.decidedAt) : '—'}</td>
                    <td>
                      {!owner.foundedOrganizationId && (
                        <Button
                          variant="secondary"
                          disabled={resend.isPending}
                          onClick={() =>
                            resend.mutate(owner.id, {
                              onSuccess: (result) =>
                                toast.success(
                                  result.deliveryPending
                                    ? 'Welcome email queued'
                                    : 'Welcome email sent',
                                ),
                              onError: () =>
                                toast.error(
                                  'Could not resend the welcome email.',
                                ),
                            })
                          }
                        >
                          Resend welcome email
                        </Button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
