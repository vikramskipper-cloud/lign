import { useRef, type ComponentProps } from 'react'
import { ArrowLeftRight, Eye, Layers } from 'lucide-react'
import { Button } from '@/ui/button'
import { DialogClose, Modal } from '@/ui/dialog'

const guideSteps = [
  {
    icon: Layers,
    title: 'When to add one',
    description: 'Start with one. Add another when separate teams or leads run their own projects, e.g. Residential and Commercial, or London and Bengaluru.',
  },
  {
    icon: Eye,
    title: 'Who can see what',
    description: "Owners and admins see every workspace. A workspace lead oversees its projects. Clients only see projects they're invited to.",
  },
  {
    icon: ArrowLeftRight,
    title: 'How to switch',
    description: 'Pick a workspace in the top bar to focus Overview and Projects. Choose All workspaces to see everything you can access.',
  },
]

export function WorkspaceGuide({
  onClose,
  onCloseAutoFocus,
  onPrimary,
  primaryLabel = 'New workspace',
}: {
  onClose: () => void
  onCloseAutoFocus?: ComponentProps<typeof Modal>['onCloseAutoFocus']
  onPrimary: () => void
  primaryLabel?: string
}) {
  const primary = useRef<HTMLButtonElement>(null)
  return (
    <Modal
      size="md"
      title="How workspaces work"
      subtitle="A workspace groups projects that share a team, a lead, or a part of your practice."
      className="lign-warm workspace-guide"
      initialFocusRef={primary}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={
        <>
          <DialogClose type="button">Close</DialogClose>
          <Button ref={primary} type="button" onClick={onPrimary}>{primaryLabel}</Button>
        </>
      }
    >
      <dl className="workspace-guide-steps">
        {guideSteps.map(({ icon: Icon, title, description }) => (
          <div key={title}>
            <span className="workspace-guide-icon" aria-hidden="true"><Icon size={18} /></span>
            <dt>{title}</dt>
            <dd>{description}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  )
}
