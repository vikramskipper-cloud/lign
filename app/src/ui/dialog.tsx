import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { cn } from '@/lib/cn'
import './modal.css'

const OpenerContext =
  React.createContext<React.RefObject<HTMLElement | null> | null>(null)

export function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const opener = React.useRef<HTMLElement | null>(null)
  const wasOpen = React.useRef(false)
  const isOpen = open ?? defaultOpen ?? false
  if (isOpen && !wasOpen.current && typeof document !== 'undefined')
    opener.current = document.activeElement as HTMLElement | null
  wasOpen.current = isOpen
  return (
    <OpenerContext.Provider value={opener}>
      <DialogPrimitive.Root
        {...props}
        open={open}
        defaultOpen={defaultOpen}
        onOpenChange={(next) => {
          if (next)
            opener.current = document.activeElement as HTMLElement | null
          onOpenChange?.(next)
        }}
      />
    </OpenerContext.Provider>
  )
}
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogClose = DialogPrimitive.Close

type ModalSize = 'sm' | 'md' | 'lg' | 'xl'
type FocusRef = React.RefObject<HTMLElement | null>
type Confirmation = {
  title: string
  description: string
  confirmLabel: string
  cancelLabel?: string
  tone?: 'default' | 'danger'
}

const ConfirmContext = React.createContext<
  (options: Confirmation) => Promise<boolean>
>(() => Promise.resolve(false))
const CopyLinkContext = React.createContext<(url: string) => void>(() => {})
export const useCopyLinkDialog = () => React.useContext(CopyLinkContext)

const DialogContainer = React.createContext<HTMLElement | null>(null)

export const useConfirm = () => React.useContext(ConfirmContext)
export const useDialogPortalContainer = () => React.useContext(DialogContainer)

const discard = {
  title: 'Discard changes?',
  description: 'Your unsaved changes will be lost.',
  confirmLabel: 'Discard changes',
  tone: 'danger',
} as const

const fieldSelector =
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([data-dialog-transient]), textarea, select'
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement

function fieldValue(field: Field) {
  if (field instanceof HTMLInputElement) {
    if (field.type === 'checkbox' || field.type === 'radio')
      return String(field.checked)
  }
  if (field instanceof HTMLSelectElement && field.multiple)
    return Array.from(field.selectedOptions, (option) => option.value).join(
      '\n',
    )
  return field.value
}

type SurfaceProps = React.ComponentPropsWithoutRef<
  typeof DialogPrimitive.Content
> & {
  size?: ModalSize
  placement?: 'modal' | 'drawer'
  drawerWidth?: number
  initialFocusRef?: FocusRef
  tone?: 'default' | 'danger'
  confirm?: boolean
  dirty?: boolean
  discardConfirmation?: Confirmation
  dismissDisabled?: boolean
  portalContainer?: HTMLElement | null
  hideClose?: boolean
  overlayClassName?: string
}

export const DialogContent = React.forwardRef<HTMLDivElement, SurfaceProps>(
  (
    {
      size = 'md',
      placement = 'modal',
      drawerWidth = 420,
      initialFocusRef,
      tone = 'default',
      confirm = false,
      dirty,
      discardConfirmation = discard,
      dismissDisabled = false,
      portalContainer,
      hideClose,
      overlayClassName,
      className,
      children,
      onOpenAutoFocus,
      onCloseAutoFocus,
      onEscapeKeyDown,
      onPointerDownOutside,
      onInteractOutside,
      onInputCapture,
      onChangeCapture,
      onFocusCapture,
      onClickCapture,
      style,
      ...props
    },
    forwardedRef,
  ) => {
    const [container, setContainer] = React.useState<HTMLDivElement | null>(
      null,
    )
    const [descriptionId, setDescriptionId] = React.useState<string>()
    const descriptionContext = React.useMemo(() => setDescriptionId, [])
    const element = React.useRef<HTMLDivElement | null>(null)
    const previous = React.useRef<HTMLElement | null>(null)
    const values = React.useRef(new Map<Field, string>())
    const edited = React.useRef(new Set<Field>())
    const reviewing = React.useRef(false)
    const closeButton = React.useRef<HTMLButtonElement | null>(null)
    const allowClose = React.useRef(false)
    const request = useConfirm()
    const opener = React.useContext(OpenerContext)
    const modalParent = useDialogPortalContainer()
    const setRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        element.current = node
        setContainer(node)
        if (typeof forwardedRef === 'function') forwardedRef(node)
        else if (forwardedRef) forwardedRef.current = node
      },
      [forwardedRef],
    )

    function track(event: React.SyntheticEvent<HTMLDivElement>) {
      const field = event.target as Field
      if (field.matches?.(fieldSelector)) edited.current.add(field)
    }

    function remember(event: React.FocusEvent<HTMLDivElement>) {
      const field = event.target as Field
      if (field.matches?.(fieldSelector) && !values.current.has(field))
        values.current.set(field, fieldValue(field))
    }

    function guard(
      event: { preventDefault(): void },
      prevent = false,
      button = closeButton.current,
    ) {
      if (dismissDisabled || prevent || reviewing.current) {
        event.preventDefault()
        return
      }
      if (allowClose.current) return
      const unsaved =
        dirty ??
        [...edited.current].some(
          (field) => element.current?.contains(field) && values.current.get(field) !== fieldValue(field),
        )
      if (!unsaved) return
      event.preventDefault()
      reviewing.current = true
      void request(discardConfirmation).then((accepted) => {
        reviewing.current = false
        if (accepted && button?.isConnected) {
          allowClose.current = true
          button.click()
          allowClose.current = false
        }
      })
    }

    const fullScreen =
      typeof document === 'undefined'
        ? null
        : (document.fullscreenElement as HTMLElement | null)
    return (
      <DialogPrimitive.Portal container={portalContainer ?? fullScreen}>
        <DialogPrimitive.Overlay
          className={cn('modal-overlay', overlayClassName)}
          data-placement={placement}
        />
        <DialogPrimitive.Content
          ref={setRef}
          aria-modal="true"
          aria-describedby={descriptionId}
          {...props}
          className={cn('modal-surface', className)}
          data-placement={placement}
          data-size={size}
          data-tone={tone}
          style={
            {
              ...style,
              '--modal-drawer-width': `${drawerWidth}px`,
            } as React.CSSProperties
          }
          onOpenAutoFocus={(event) => {
            const surface = element.current
            previous.current =
              opener?.current ?? (document.activeElement as HTMLElement | null)
            values.current = new Map(
              Array.from(
                surface?.querySelectorAll<Field>(fieldSelector) ?? [],
                (field) => [field, fieldValue(field)],
              ),
            )
            edited.current.clear()
            onOpenAutoFocus?.(event)
            if (event.defaultPrevented) return
            event.preventDefault()
            const initial =
              initialFocusRef?.current ??
              (confirm
                ? surface?.querySelector<HTMLElement>(
                    tone === 'danger'
                      ? '[data-modal-cancel]'
                      : '[data-modal-primary]',
                  )
                : surface?.querySelector<HTMLElement>(
                    `.modal-body :is(${fieldSelector}):enabled`,
                  )) ??
              surface
            initial?.focus({ preventScroll: true })
          }}
          onCloseAutoFocus={(event) => {
            onCloseAutoFocus?.(event)
            if (!event.defaultPrevented && previous.current?.isConnected) {
              event.preventDefault()
              previous.current.focus({ preventScroll: true })
            }
          }}
          onEscapeKeyDown={(event) => {
            onEscapeKeyDown?.(event)
            if (!event.defaultPrevented) guard(event)
          }}
          onPointerDownOutside={onPointerDownOutside}
          onInteractOutside={(event) => {
            onInteractOutside?.(event)
            if (!event.defaultPrevented) guard(event, tone === 'danger')
          }}
          onClickCapture={(event) => {
            onClickCapture?.(event)
            const button = (event.target as Element).closest<HTMLButtonElement>(
              '[data-modal-cancel]',
            )
            if (
              !button ||
              !event.currentTarget.contains(button) ||
              event.defaultPrevented
            )
              return
            guard(event, false, button)
            if (event.defaultPrevented) event.stopPropagation()
          }}
          onInputCapture={(event) => {
            onInputCapture?.(event)
            track(event)
          }}
          onChangeCapture={(event) => {
            onChangeCapture?.(event)
            track(event)
          }}
          onFocusCapture={(event) => {
            onFocusCapture?.(event)
            remember(event)
          }}
        >
          <DialogContainer.Provider value={container ?? modalParent}>
            <DescriptionContext.Provider value={descriptionContext}>
              {children}
              <DialogPrimitive.Close
                ref={closeButton}
                type="button"
                aria-label="Close"
                className="modal-close"
                hidden={hideClose}
                disabled={dismissDisabled}
                onClick={(event) => guard(event)}
              >
                <X size={18} aria-hidden="true" />
              </DialogPrimitive.Close>
            </DescriptionContext.Provider>
          </DialogContainer.Provider>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    )
  },
)
DialogContent.displayName = 'DialogContent'

const DescriptionContext = React.createContext<(id?: string) => void>(() => {})

export function DialogHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLElement>) {
  return <header className={cn('modal-header', className)} {...props} />
}

export const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn('modal-title', className)}
    {...props}
  />
))
DialogTitle.displayName = 'DialogTitle'

export const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, id, ...props }, ref) => {
  const generatedId = React.useId()
  const register = React.useContext(DescriptionContext)
  const descriptionId = id ?? generatedId
  React.useLayoutEffect(() => {
    register(descriptionId)
    return () => register(undefined)
  }, [descriptionId, register])
  return (
    <DialogPrimitive.Description
      ref={ref}
      id={descriptionId}
      className={cn('modal-description', className)}
      {...props}
    />
  )
})
DialogDescription.displayName = 'DialogDescription'

export function DialogBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('modal-body', className)} {...props} />
}

export function DialogFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('modal-footer', className)} {...props} />
}

export function DialogCloseFooter() {
  return (
    <DialogFooter>
      <DialogClose type="button" aria-label="Close dialog" data-modal-cancel>
        Close
      </DialogClose>
    </DialogFooter>
  )
}

type ModalProps = Omit<SurfaceProps, 'title'> & {
  title: React.ReactNode
  subtitle?: React.ReactNode
  headerActions?: React.ReactNode
  footer?: React.ReactNode
  onClose: () => void
  open?: boolean
}

export function Modal({
  title,
  subtitle,
  headerActions,
  footer,
  onClose,
  open = true,
  children,
  ...surface
}: ModalProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent {...surface}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {subtitle && <DialogDescription>{subtitle}</DialogDescription>}
          {headerActions}
        </DialogHeader>
        {children != null && <DialogBody>{children}</DialogBody>}
        {footer ? <DialogFooter>{footer}</DialogFooter> : <DialogCloseFooter />}
      </DialogContent>
    </Dialog>
  )
}

export function Drawer({
  side = 'right',
  width = 420,
  ...props
}: ModalProps & { side?: 'right'; width?: number }) {
  return (
    <Modal {...props} placement="drawer" drawerWidth={width} data-side={side} />
  )
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  onConfirm,
  onClose,
}: Confirmation & { onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal
      size="sm"
      title={title}
      subtitle={description}
      onClose={onClose}
      confirm
      tone={tone}
      footer={
        <>
          <button type="button" data-modal-cancel onClick={onClose}>
            {cancelLabel}
          </button>
          <button type="button" data-modal-primary onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      }
    />
  )
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [prompt, setPrompt] = React.useState<
    (Confirmation & { settle: (value: boolean) => void }) | null
  >(null)
  const current = React.useRef<typeof prompt>(null)
  const [copyLink, setCopyLink] = React.useState('')
  const ask = React.useCallback((options: Confirmation) => {
    if (current.current) return Promise.resolve(false)
    return new Promise<boolean>((settle) => {
      const next = { ...options, settle }
      current.current = next
      setPrompt(next)
    })
  }, [])
  function finish(value: boolean) {
    const request = current.current
    current.current = null
    setPrompt(null)
    request?.settle(value)
  }
  return (
    <ConfirmContext.Provider value={ask}>
      <CopyLinkContext.Provider value={setCopyLink}>
        {children}
        {copyLink && (
          <Modal
            size="sm"
            title="Copy link"
            subtitle="Select and copy this link."
            onClose={() => setCopyLink('')}
          >
            <input
              aria-label="Link"
              readOnly
              value={copyLink}
              onFocus={(event) => event.currentTarget.select()}
            />
          </Modal>
        )}
        {prompt && (
          <ConfirmDialog
            {...prompt}
            onClose={() => finish(false)}
            onConfirm={() => finish(true)}
          />
        )}
      </CopyLinkContext.Provider>
    </ConfirmContext.Provider>
  )
}
