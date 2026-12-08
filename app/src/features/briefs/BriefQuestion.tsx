import { useLayoutEffect, useRef } from 'react'
import { GripVertical, MessageCircle, ArrowUp, ArrowDown } from 'lucide-react'
import type { BriefField } from './model'
import { isRequiredQuestion } from './briefPageModel'
export function GrowingAnswer({
  id,
  label,
  hint,
  value,
  disabled,
  onChange,
  onBlur,
}: {
  id: string
  label: string
  hint?: string
  value: string
  disabled?: boolean
  onChange: (value: string) => void
  onBlur?: () => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const resize = () => {
      el.style.height = 'auto'
      el.style.height = Math.max(96, el.scrollHeight) + 'px'
    }
    resize()
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== Number(el.dataset.width)) {
        el.dataset.width = String(el.clientWidth)
        resize()
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [value])
  return (
    <div className="brief-answer">
      <label htmlFor={id}>{label}</label>
      {hint && <p id={id + '-hint'}>{hint}</p>}
      <textarea
        ref={ref}
        id={id}
        aria-describedby={hint ? id + '-hint' : undefined}
        value={value}
        disabled={disabled}
        maxLength={10000}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
      />
    </div>
  )
}
export function BriefQuestion({
  field,
  editable,
  customising,
  count,
  change,
  remove,
  move,
  drop,
  ask,
  save,
  templateOnly = false,
}: {
  field: BriefField
  editable: boolean
  customising: boolean
  count: number
  change: (patch: Partial<BriefField>) => void
  remove: () => void
  move: (direction: number) => void
  drop: (id: string) => void
  ask: () => void
  save: () => void
  templateOnly?: boolean
}) {
  const labels: Record<string, string> = {
    stakeholders: 'Who else should contribute?',
    budget: 'What budget applies?',
    schedule: 'What dates matter?',
  }
  const original: Record<string, string> = {
    stakeholders: 'Who should contribute and decide?',
    budget: 'What budget or cost constraints apply?',
    schedule: 'What timing or milestones matter?',
  }
  const label =
    field.label === original[field.id] ? labels[field.id] : field.label
  return (
    <div
      className="brief-question"
      id={'brief-question-' + field.id}
      onDragOver={customising ? (e) => e.preventDefault() : undefined}
      onDrop={
        customising
          ? (e) => {
              e.preventDefault()
              drop(e.dataTransfer.getData('text/brief-question'))
            }
          : undefined
      }
    >
      {!templateOnly && <div className="brief-question-tools">
        {isRequiredQuestion(field.id, field.required) && (
          <span className="brief-required">Required</span>
        )}
        <button
          type="button"
          className="brief-ask"
          onClick={ask}
          aria-label={'Ask about ' + label}
        >
          <MessageCircle size={14} />
          Ask{count ? ' · ' + count : ''}
        </button>
      </div>}
      {customising ? (
        <div className="brief-question-edit">
          <div className="brief-reorder">
            <button
              draggable
              type="button"
              aria-label={'Drag ' + label}
              onDragStart={(e) =>
                e.dataTransfer.setData('text/brief-question', field.id)
              }
            >
              <GripVertical size={16} />
            </button>
            <button
              type="button"
              aria-label={'Move ' + label + ' up'}
              onClick={() => move(-1)}
            >
              <ArrowUp size={15} />
            </button>
            <button
              type="button"
              aria-label={'Move ' + label + ' down'}
              onClick={() => move(1)}
            >
              <ArrowDown size={15} />
            </button>
            <span>
              {isRequiredQuestion(field.id, field.required) ? 'Required' : 'Optional'}
            </span>
            {!isRequiredQuestion(field.id) && (
              <button type="button" className="brief-link" onClick={remove}>
                Remove
              </button>
            )}
          </div>
          <label>
            Question label
            <input
              value={field.label}
              maxLength={templateOnly ? 160 : 200}
              onChange={(e) => change({ label: e.target.value })}
            />
          </label>
          <label>
            Hint
            <input
              value={field.help}
              maxLength={500}
              onChange={(e) => change({ help: e.target.value })}
            />
          </label>
        </div>
      ) : null}
      {!templateOnly && <GrowingAnswer
        id={'brief-' + field.id}
        label={label}
        hint={
          field.id === 'stakeholders'
            ? 'Team members, consultants and others who should contribute.'
            : field.help
        }
        value={field.answer}
        disabled={!editable}
        onChange={(answer) => change({ answer })}
        onBlur={save}
      />}
    </div>
  )
}
