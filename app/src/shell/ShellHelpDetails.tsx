import type { RefObject } from 'react'
import { Modal } from '@/ui/dialog'

export default function ShellHelpDetails({ dialog, close, trigger }: {
  dialog: 'docs' | 'shortcuts'
  close: () => void
  trigger: RefObject<HTMLButtonElement>
}) {
  return <Modal title={dialog === 'docs' ? 'LIGN quick guide' : 'Keyboard shortcuts'} className="lign-warm" onClose={close}
      onCloseAutoFocus={(event) => { event.preventDefault(); trigger.current?.focus() }}>
      {dialog === 'docs' ? <dl className="shell-help-list">
        <div><dt>Workspaces</dt><dd>Use the workspace switcher to focus on one team’s Overview and Projects.</dd></div>
        <div><dt>Projects</dt><dd>Use the project tabs to follow the brief, proposal, design and delivery.</dd></div>
        <div><dt>Updates</dt><dd>The bell shows notifications for you. Open Messages for team and project chats.</dd></div>
      </dl> : <dl className="shell-help-list">
        <div><dt>Open search</dt><dd><kbd>⌘K</kbd> or <kbd>Ctrl+K</kbd></dd></div>
        <div><dt>Toggle notifications</dt><dd><kbd>N</kbd></dd></div>
        <div><dt>Move through search results</dt><dd><kbd>↑</kbd> <kbd>↓</kbd></dd></div>
        <div><dt>Close a menu or dialog</dt><dd><kbd>Esc</kbd></dd></div>
      </dl>}
  </Modal>
}
