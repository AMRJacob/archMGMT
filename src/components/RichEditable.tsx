import { useEffect, useLayoutEffect, useRef } from 'react'
import { parseRuns, type Mark } from '../lib/richText.ts'

/**
 * A text box that shows **bold** and __underline__ as they'll look (no marks on screen), for task names and
 * descriptions. What it saves is the same text with the marks, so everything else reads it as before.
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** Marked text as HTML for the box. */
export function toHtml(text: string): string {
  // An empty box holds a line break, so the caret sits inside it and typing takes the box's own (plain) style.
  if (!text) return '<br>'
  return parseRuns(text).map((r) => {
    let h = esc(r.t).replace(/\n/g, '<br>')
    if (r.u) h = `<u>${h}</u>`
    if (r.b) h = `<b>${h}</b>`
    return h
  }).join('')
}

/** The box's contents back to marked text: bold and underline (however the browser wrote them), line breaks. */
export function fromDom(root: HTMLElement): string {
  const runs: { t: string; b: boolean; u: boolean }[] = []
  const walk = (n: Node, b: boolean, u: boolean, first: boolean) => {
    if (n.nodeType === Node.TEXT_NODE) { runs.push({ t: (n.textContent ?? '').replace(/\u00a0/g, ' '), b, u }); return }
    if (!(n instanceof HTMLElement)) return
    if (n.tagName === 'BR') { runs.push({ t: '\n', b: false, u: false }); return }
    const st = n.style
    const nb = b || n.tagName === 'B' || n.tagName === 'STRONG' || Number(st.fontWeight) >= 600 || st.fontWeight === 'bold'
    const nu = u || n.tagName === 'U' || st.textDecoration.includes('underline') || st.textDecorationLine.includes('underline')
    // A new block (Enter in some browsers) starts a new line.
    if ((n.tagName === 'DIV' || n.tagName === 'P') && !first) runs.push({ t: '\n', b: false, u: false })
    const kids = [...n.childNodes]
    // A block holding only a <br> is one empty line, not two.
    if ((n.tagName === 'DIV' || n.tagName === 'P') && kids.length === 1 && kids[0].nodeName === 'BR') return
    kids.forEach((c, i) => walk(c, nb, nu, i === 0 && first))
  }
  ;[...root.childNodes].forEach((c, i) => walk(c, false, false, i === 0))
  // Back to marks, a run at a time (spaces at a run's ends stay outside its marks).
  let out = ''
  for (const r of runs) {
    if (!r.t) continue
    if (!r.b && !r.u) { out += r.t; continue }
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(r.t)!
    if (!m[2]) { out += r.t; continue }
    let core = m[2]
    if (r.u) core = `__${core}__`
    if (r.b) core = `**${core}**`
    out += m[1] + core + m[3]
  }
  // Marks that meet ("**a****b**") join up; the browser's own line break at the very end isn't text.
  return out.replace(/\*\*\*\*/g, '').replace(/____/g, '').replace(/\n$/, '')
}

export default function RichEditable({ value, onChange, onCommit, onCancel, onEnter, multiline, placeholder, className, autoFocus, buttons }: {
  value: string
  onChange: (v: string) => void
  /** Leaving the box (or Enter in a one-line box). */
  onCommit: () => void
  /** Esc. */
  onCancel: () => void
  /** Enter in a one-line box, after saving. */
  onEnter?: (v: string) => void
  multiline?: boolean
  placeholder?: string
  className?: string
  autoFocus?: boolean
  /** B / U buttons: 'corner' in a description box, 'end' after a name. */
  buttons?: 'corner' | 'end'
}) {
  const box = useRef<HTMLDivElement>(null)
  const typed = useRef(value) // what the box holds now, as marked text
  // Show the value when it's new from outside (not while it's what was just typed).
  useLayoutEffect(() => {
    const el = box.current
    if (!el || value === typed.current) return
    typed.current = value
    el.innerHTML = toHtml(value)
  }, [value])
  useLayoutEffect(() => { if (box.current) box.current.innerHTML = toHtml(value) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = box.current
    if (!autoFocus || !el) return
    el.focus()
    const r = document.createRange(); r.selectNodeContents(el)
    const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(r)
  }, [autoFocus])

  const read = () => { const el = box.current; if (!el) return; const v = fromDom(el); typed.current = v; onChange(v) }
  const mark = (m: Mark) => {
    box.current?.focus()
    document.execCommand('styleWithCSS', false, 'false')
    document.execCommand(m === 'b' ? 'bold' : 'underline')
    read()
  }

  const ed = (
    <div ref={box} contentEditable suppressContentEditableWarning role="textbox" aria-multiline={multiline || undefined}
      className={`field rich-edit${multiline ? ' multi' : ''}${value ? '' : ' empty'} ${className ?? ''}`} data-placeholder={placeholder}
      onInput={read}
      // Inside a <label>, a click would be passed on to the label's first button (Bold); keep it in the box.
      onClick={(e) => e.preventDefault()}
      onBlur={() => { read(); onCommit() }}
      onPaste={(e) => {
        // Plain text only (no outside formatting); one line in a name.
        e.preventDefault()
        let t = e.clipboardData.getData('text/plain')
        if (!multiline) t = t.replace(/\s*\n\s*/g, ' ')
        document.execCommand('insertText', false, t)
      }}
      onKeyDown={(e) => {
        const k = e.key.toLowerCase()
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (k === 'b' || k === 'u')) { e.preventDefault(); mark(k as Mark); return }
        if ((e.ctrlKey || e.metaKey) && k === 'i') { e.preventDefault(); return } // no italics
        if (e.key === 'Enter' && !multiline) {
          e.preventDefault()
          read()
          const v = typed.current.trim()
          box.current?.blur()
          onEnter?.(v)
          return
        }
        if (e.key === 'Enter' && multiline && !e.shiftKey) {
          // A plain line break (not a new block), so it saves as one newline.
          e.preventDefault()
          document.execCommand('insertLineBreak')
          read()
          return
        }
        if (e.key === 'Escape') {
          // Put back what was there, then leave (saving nothing new).
          e.stopPropagation()
          const el = box.current
          if (el) { el.innerHTML = toHtml(value); typed.current = value }
          onChange(value)
          onCancel()
        }
      }} />
  )
  if (!buttons) return ed
  const bar = (
    // mousedown is stopped so the text keeps its selection (and the box doesn't save and close).
    <span className={`fmt-bar${buttons === 'corner' ? ' fmt-corner' : ''}`} onMouseDown={(e) => e.preventDefault()}>
      <button type="button" className="fmt-btn" title="Bold the selected words (Ctrl+B)" onClick={() => mark('b')}><b>B</b></button>
      <button type="button" className="fmt-btn" title="Underline the selected words (Ctrl+U)" onClick={() => mark('u')}><u>U</u></button>
    </span>
  )
  return buttons === 'corner'
    ? <div className="fmt-field">{ed}{bar}</div>
    : <span className={`fmt-line ${className ?? ''}-wrap`}>{ed}{bar}</span>
}
