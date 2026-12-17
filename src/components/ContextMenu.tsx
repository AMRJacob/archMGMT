import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'

export type MenuItem = 'sep'
  | { label: string; run: () => void; keys?: string; disabled?: boolean; danger?: boolean; items?: undefined }
  /** A submenu: opens beside the item on hover, click or the right arrow key. */
  | { label: string; items: MenuItem[]; disabled?: boolean; run?: undefined; keys?: undefined; danger?: undefined }

/** A right-click menu at the pointer. Closes on Escape, a click elsewhere, scrolling or picking an item. */
export default function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  // The submenu that's open (its index), and where it sits.
  const [sub, setSub] = useState<{ i: number; left: number; top: number } | null>(null)
  const subBox = useRef<HTMLDivElement>(null)
  const openSub = (i: number, el: HTMLElement, focus = false) => {
    const r = el.getBoundingClientRect()
    setSub({ i, left: r.right - 4, top: r.top - 5 })
    if (focus) requestAnimationFrame(() => subBox.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true }))
  }
  // Keep an open submenu on screen: beside the menu, flipped to the left or nudged up when it would spill over.
  useLayoutEffect(() => {
    const el = subBox.current, m = box.current
    if (!sub || !el || !m) return
    const r = el.getBoundingClientRect(), mr = m.getBoundingClientRect()
    let left = sub.left, top = sub.top
    if (left + r.width > window.innerWidth - 8) left = Math.max(8, mr.left - r.width + 4)
    if (top + r.height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - 8 - r.height)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- measured placement must happen before paint
    if (left !== sub.left || top !== sub.top) setSub({ ...sub, left, top })
  }, [sub])

  useLayoutEffect(() => {
    const r = box.current?.getBoundingClientRect()
    if (!r) return
    const left = Math.min(x, window.innerWidth - r.width - 8)
    const top = y + r.height > window.innerHeight - 8 ? Math.max(8, y - r.height) : y
    // eslint-disable-next-line react-hooks/set-state-in-effect -- measured placement must happen before paint
    if (left !== pos.left || top !== pos.top) setPos({ left, top })
  }, [x, y, pos.left, pos.top])

  useEffect(() => {
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node) && !subBox.current?.contains(e.target as Node)) onClose() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }
    // Listen from the next tick, so the right-click that opened the menu doesn't close it again.
    const start = window.setTimeout(() => {
      document.addEventListener('mousedown', away)
      document.addEventListener('contextmenu', away)
      window.addEventListener('scroll', onClose, true)
      window.addEventListener('resize', onClose)
    }, 0)
    document.addEventListener('keydown', esc)
    box.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    return () => {
      window.clearTimeout(start)
      document.removeEventListener('mousedown', away)
      document.removeEventListener('contextmenu', away)
      document.removeEventListener('keydown', esc)
      window.removeEventListener('scroll', onClose, true)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  const arrows = (el: HTMLDivElement | null) => (e: RKeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const all = [...(el?.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)') ?? [])]
    const i = all.indexOf(document.activeElement as HTMLButtonElement)
    all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus()
  }
  const list = (its: MenuItem[], top: boolean) => its.map((it, i) => it === 'sep'
    ? <div key={i} className="pm-sep" />
    : it.items ? (
      <button key={i} role="menuitem" aria-haspopup="menu" aria-expanded={top && sub?.i === i} disabled={it.disabled || !it.items.length}
        className={`pm-item has-sub${top && sub?.i === i ? ' open' : ''}`}
        onMouseEnter={top ? (e) => openSub(i, e.currentTarget) : undefined}
        onClick={top ? (e) => openSub(i, e.currentTarget, true) : undefined}
        onKeyDown={top ? (e) => { if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); openSub(i, e.currentTarget, true) } } : undefined}>
        <span>{it.label}</span>
        <span className="ctx-keys">▸</span>
      </button>
    ) : (
      <button key={i} role="menuitem" className={`pm-item${it.danger ? ' danger' : ''}`} disabled={it.disabled}
        onMouseEnter={top ? () => setSub(null) : undefined}
        onClick={() => { onClose(); it.run() }}>
        <span>{it.label}</span>
        {it.keys && <span className="ctx-keys">{it.keys}</span>}
      </button>
    ))
  const open = sub ? items[sub.i] : null
  return createPortal(
    <>
      <div ref={box} className="ctx-menu" role="menu" style={pos} onContextMenu={(e) => e.preventDefault()} onKeyDown={arrows(box.current)}>
        {list(items, true)}
      </div>
      {sub && open && open !== 'sep' && open.items && (
        <div ref={subBox} className="ctx-menu ctx-sub" role="menu" style={{ left: sub.left, top: sub.top }} onContextMenu={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'Escape') {
              e.preventDefault(); e.stopPropagation()
              const i = sub.i; setSub(null)
              box.current?.querySelectorAll<HTMLButtonElement>(':scope > button')[items.slice(0, i).filter((x) => x !== 'sep').length]?.focus()
              return
            }
            arrows(subBox.current)(e)
          }}>
          {list(open.items, false)}
        </div>
      )}
    </>,
    document.body,
  )
}
