import { parseAmount } from '../lib/amount.ts'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { hasMarks, toggleMark, type Mark } from '../lib/richText.ts'
import Rich from './Rich.tsx'

/** Inline fields: look like plain text until focused, save when you leave the field. */

export function TextField({
  value, onSave, placeholder, className = '', multiline = false, autoFocus = false, onEscape, onEnter, formatting = false, rich = false,
}: {
  /** B and U buttons beside the field (and Ctrl+B / Ctrl+U) that wrap the selection in **bold** or __underline__ marks. */
  formatting?: boolean
  /** Single line (task names): shown bold / underlined where marked until clicked, then edited as text; Ctrl+B / Ctrl+U work. */
  rich?: boolean
  /** Enter in the field: save, then do this (e.g. start the next row, like Asana). Gets what was typed. */
  onEnter?: (v: string) => void
  value: string | null
  onSave: (v: string | null) => void
  placeholder?: string
  className?: string
  multiline?: boolean
  autoFocus?: boolean
  /** Esc in the field: undo the edit, or (when given) do this instead, e.g. cancel a just-added task. */
  onEscape?: () => void
}) {
  const [draft, setDraft] = useState(value ?? '')
  const [shown, setShown] = useState(value)
  if (shown !== value) { setShown(value); setDraft(value ?? '') } // value changed elsewhere
  const input = useRef<HTMLInputElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (autoFocus) { input.current?.focus(); input.current?.select(); area.current?.focus() } }, [autoFocus])
  // Rich names: styled text until clicked; then the input (with its marks) until it's left.
  const [editing, setEditing] = useState(false)
  const wantFocus = useRef(false)
  useEffect(() => { if (editing && wantFocus.current) { wantFocus.current = false; input.current?.focus() } }, [editing])
  const cancelled = useRef(false)
  const commit = () => {
    if (cancelled.current) return
    const next = draft.trim() === '' ? null : draft.trim()
    if (next !== (value ?? null)) onSave(next)
  }
  /** Bold or underline the selection, keeping it selected (the text saves when the field is left, as usual). */
  const mark = (m: Mark) => {
    const el = multiline ? area.current : input.current
    if (!el) return
    const next = toggleMark(el.value, el.selectionStart ?? 0, el.selectionEnd ?? 0, m)
    setDraft(next.value)
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(next.start, next.end) })
  }
  if (multiline) {
    const box = (
      <textarea ref={area} className={`field ${className}`} value={draft} placeholder={placeholder} rows={2}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={formatting ? (e) => {
          if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
          const k = e.key.toLowerCase()
          if (k === 'b' || k === 'u') { e.preventDefault(); mark(k as Mark) }
        } : undefined} />
    )
    if (!formatting) return box
    return (
      <div className="fmt-field">
        {/* mousedown is stopped so the text box keeps its selection (and doesn't save and close). */}
        <div className="fmt-bar" onMouseDown={(e) => e.preventDefault()}>
          <button type="button" className="fmt-btn" title="Bold (Ctrl+B): wraps the selection in **…**" onClick={() => mark('b')}><b>B</b></button>
          <button type="button" className="fmt-btn" title="Underline (Ctrl+U): wraps the selection in __…__" onClick={() => mark('u')}><u>U</u></button>
          <span className="fmt-hint">Shown bold or underlined on the timeline</span>
        </div>
        {box}
      </div>
    )
  }
  const keys = formatting || rich
  if (rich && !editing && !autoFocus && hasMarks(draft)) {
    return (
      <span className={`field rich-view ${className}`} tabIndex={0} role="textbox" title="Click to edit"
        onFocus={() => { wantFocus.current = true; setEditing(true) }}
        onMouseDown={(e) => { e.preventDefault(); wantFocus.current = true; setEditing(true) }}>
        <Rich text={draft} />
      </span>
    )
  }
  const line = (
    <input ref={input} className={`field ${className}`} value={draft} placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)} onFocus={() => setEditing(true)} onBlur={() => { commit(); setEditing(false) }}
      onKeyDown={(e) => {
        if (keys && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'b' || e.key.toLowerCase() === 'u')) {
          e.preventDefault(); mark(e.key.toLowerCase() as Mark); return
        }
        if (e.key === 'Enter') {
          const v = (e.target as HTMLInputElement).value.trim()
          ;(e.target as HTMLInputElement).blur()
          onEnter?.(v)
        }
        if (e.key === 'Escape') {
          e.stopPropagation()
          if (onEscape) { cancelled.current = true; onEscape(); return }
          setDraft(value ?? '') // put back what was there
          cancelled.current = true
          ;(e.target as HTMLInputElement).blur()
          cancelled.current = false
        }
      }} />
  )
  if (!formatting) return line
  return (
    <span className="fmt-line">
      {line}
      {/* mousedown is stopped so the name keeps its selection (and doesn't save and close). */}
      <span className="fmt-bar" onMouseDown={(e) => e.preventDefault()}>
        <button type="button" className="fmt-btn" title="Bold the selected words (Ctrl+B)" onClick={() => mark('b')}><b>B</b></button>
        <button type="button" className="fmt-btn" title="Underline the selected words (Ctrl+U)" onClick={() => mark('u')}><u>U</u></button>
      </span>
    </span>
  )
}

export function NumberField({
  value, onSave, placeholder, className = '',
}: {
  value: number | null
  onSave: (v: number | null) => void
  placeholder?: string
  className?: string
}) {
  const [draft, setDraft] = useState(value?.toString() ?? '')
  const [shown, setShown] = useState(value)
  if (shown !== value) { setShown(value); setDraft(value?.toString() ?? '') } // value changed elsewhere
  const commit = () => {
    const n = draft.trim() === '' ? null : Number(draft)
    if (n !== null && Number.isNaN(n)) return setDraft(value?.toString() ?? '')
    if (n !== value) onSave(n)
  }
  return (
    <input className={`field num ${className}`} inputMode="decimal" value={draft} placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
  )
}

export function DateField({
  value, onSave, required = false,
}: {
  value: string | null
  onSave: (v: string | null) => void
  required?: boolean
}) {
  return (
    <input type="date" className="field date" value={value ?? ''}
      onChange={(e) => {
        const v = e.target.value || null
        if (required && !v) return
        if (v !== value) onSave(v)
      }} />
  )
}

export function SelectField<V extends string>({
  value, onSave, children, className = '',
}: {
  value: V | null
  onSave: (v: V | null) => void
  children: ReactNode
  className?: string
}) {
  return (
    <select className={`field ${className}`} value={value ?? ''}
      onChange={(e) => onSave((e.target.value || null) as V | null)}>
      {children}
    </select>
  )
}

export function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="check" title={label}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="sr">{label}</span>
    </label>
  )
}

/** A number shown formatted (e.g. "$4,250,000" or "12,500 SF") that edits as plain text. */
export function AmountField({ value, onSave, placeholder, format }: {
  value: number | null
  onSave: (v: number | null) => void
  placeholder?: string
  format: (n: number) => string
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const commit = () => {
    setEditing(false)
    const n = parseAmount(draft)
    if (n !== 'bad' && n !== value) onSave(n)
  }
  return (
    <input className="field num amount" inputMode="decimal" placeholder={placeholder}
      value={editing ? draft : value == null ? '' : format(value)}
      onFocus={() => { setEditing(true); setDraft(value == null ? '' : String(value)) }}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        if (e.key === 'Escape') { setDraft(value == null ? '' : String(value)); setEditing(false); (e.target as HTMLInputElement).blur() }
      }} />
  )
}
