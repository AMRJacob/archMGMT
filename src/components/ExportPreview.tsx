import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import Modal from './Modal.tsx'
import { DEFAULT_BORDER, DEFAULT_LABEL, EXPORT_W, MAX_BORDER, MIN_BORDER, chartX0, drawingWidth } from './ScheduleChart.tsx'
import { clampMargins, DEFAULT_MARGINS, EXPORT_BGS, EXPORT_PAGES, MIN_MARGIN, pageOf, type ExportBg, type ExportFit, type ExportPage, type ExportRange, type Margins } from '../lib/exportLook.ts'

export interface ExportSettings { bg: ExportBg; page: ExportPage; fit: ExportFit; range: ExportRange; margins: Margins }

/** The whole schedule split into pages at the screen's zoom: how many pages across, and where they break. */
export interface ExportPages {
  count: number
  /** Where each page after the first starts, across the long strip drawing (chart units). */
  breaks: number[]
  /** The span each page covers, e.g. "6 months". */
  span: string
}

/** The export drawing as an image URL (what the PNG and the preview are made from). */
export function svgUrl(el: SVGSVGElement): { url: string; x: number; y: number; w: number; h: number; rows: [number, number]; pageH: number | null } {
  const [x, y, w, h] = el.getAttribute('viewBox')!.split(' ').map(Number)
  const markup = new XMLSerializer().serializeToString(el)
  // Where the date header starts and the rows end (the names / timeline line runs between them).
  const [a, b] = (el.getAttribute('data-rows') ?? `0 ${h}`).split(' ').map(Number)
  const pageH = Number(el.getAttribute('data-page')) || null
  return { url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup), x, y, w, h, rows: [a - y, b - y], pageH }
}

/**
 * The PNG: the drawing alone at up to 2× (fit to width), or the whole page (paper proportions, margin, background
 * colour) with the drawing scaled to fit on it.
 */
export async function renderPng(el: SVGSVGElement, s: Pick<ExportSettings, 'page' | 'fit' | 'margins'>, bgColor: string): Promise<Blob> {
  const { url, w, h } = svgUrl(el)
  const img = new Image()
  await new Promise<void>((ok, fail) => { img.onload = () => ok(); img.onerror = () => fail(new Error('Could not draw the schedule')); img.src = url })
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  if (s.fit === 'fit') {
    const p = pageOf(s.page)
    const dpi = 200
    canvas.width = Math.round(p.w * dpi); canvas.height = Math.round(p.h * dpi)
    ctx.fillStyle = bgColor; ctx.fillRect(0, 0, canvas.width, canvas.height)
    const m = clampMargins(s.margins, p)
    const iw = canvas.width - (m.l + m.r) * dpi, ih = canvas.height - (m.t + m.b) * dpi
    const k = Math.min(iw / w, ih / h)
    ctx.drawImage(img, m.l * dpi + (iw - w * k) / 2, m.t * dpi + (ih - h * k) / 2, w * k, h * k)
  } else {
    // A long strip (the whole schedule at a zoom) can be very wide: stay inside what browsers will draw.
    const scale = Math.min(2, 30000 / w, 30000 / h, Math.sqrt(160e6 / (w * h)))
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale)
    ctx.scale(scale, scale)
    ctx.drawImage(img, 0, 0, w, h)
  }
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))
  if (!blob) throw new Error('Could not create the image')
  return blob
}

/**
 * The line between the names and the timeline, over a preview image: drag it to widen or narrow the names column.
 * `drawW` is the drawing's width in chart units; the handle sits inside a box the same size as the shown drawing.
 */
function SplitHandle({ namesW, drawX, drawW, drawH, rows, onNamesW }: { namesW: number; drawX: number; drawW: number; drawH: number; rows: [number, number]; onNamesW: (w: number) => void }) {
  const ref = useRef<HTMLSpanElement | null>(null)
  const [on, setOn] = useState(false)
  const frame = useRef(0)
  const at = (clientX: number) => {
    const box = ref.current?.parentElement?.getBoundingClientRect()
    if (!box?.width) return null
    return ((clientX - box.left) / box.width) * drawW + drawX - chartX0(0)
  }
  return (
    <span ref={ref} className={`xp-split${on ? ' on' : ''}`} style={{ left: `${((chartX0(namesW) - drawX) / drawW) * 100}%`, top: `${(rows[0] / drawH) * 100}%`, bottom: `${100 - (rows[1] / drawH) * 100}%` }}
      title="Drag to widen or narrow the names column: long names wrap to fit and the timeline narrows to make room. Double-click to reset."
      onDoubleClick={() => onNamesW(DEFAULT_LABEL)}
      onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setOn(true) }}
      onPointerMove={(e) => {
        if (!on) return
        const w = at(e.clientX)
        if (w === null) return
        cancelAnimationFrame(frame.current)
        frame.current = requestAnimationFrame(() => onNamesW(w))
      }}
      onPointerUp={() => setOn(false)} onPointerCancel={() => setOn(false)}>
      {on && <span className="xp-split-tag">Names {Math.round((namesW / DEFAULT_LABEL) * 100)}%</span>}
    </span>
  )
}

const SIDES: { k: keyof Margins; name: string }[] = [{ k: 't', name: 'Top' }, { k: 'b', name: 'Bottom' }, { k: 'l', name: 'Left' }, { k: 'r', name: 'Right' }]
const inch = (v: number) => `${v.toFixed(2)}″`

/**
 * The page margins drawn on a preview page as dashed lines that can be dragged. They stop at the printable edge
 * (MIN_MARGIN from the paper's edge) and leave the drawing at least part of the page.
 */
function MarginGuides({ margins, page, onChange }: { margins: Margins; page: { w: number; h: number }; onChange: (m: Margins) => void }) {
  const [held, setHeld] = useState<keyof Margins | null>(null)
  const frame = useRef(0)
  const move = (e: RPointerEvent<HTMLSpanElement>, k: keyof Margins) => {
    if (held !== k) return
    const box = e.currentTarget.parentElement!.getBoundingClientRect()
    const fx = ((e.clientX - box.left) / box.width) * page.w, fy = ((e.clientY - box.top) / box.height) * page.h
    const v = k === 'l' ? fx : k === 'r' ? page.w - fx : k === 't' ? fy : page.h - fy
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => onChange(clampMargins({ ...margins, [k]: v }, page)))
  }
  const pct = (v: number, size: number) => `${(v / size) * 100}%`
  return (
    <>
      {/* The printable edge: margins can't go past it. */}
      <span className="xp-printable" style={{ inset: `${pct(MIN_MARGIN, page.h)} ${pct(MIN_MARGIN, page.w)}` }} />
      {SIDES.map(({ k, name }) => {
        const pos: CSSProperties = k === 'l' ? { left: pct(margins.l, page.w) } : k === 'r' ? { right: pct(margins.r, page.w) }
          : k === 't' ? { top: pct(margins.t, page.h) } : { bottom: pct(margins.b, page.h) }
        return (
          <span key={k} className={`xp-margin ${k === 'l' || k === 'r' ? 'v' : 'h'}${held === k ? ' on' : ''}`} style={pos}
            title={`${name} margin ${inch(margins[k])}: drag to change (stops at the printable edge, ${inch(MIN_MARGIN)} from the paper's edge). Double-click to reset.`}
            onDoubleClick={() => onChange({ ...margins, [k]: DEFAULT_MARGINS[k] })}
            onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setHeld(k) }}
            onPointerMove={(e) => move(e, k)} onPointerUp={() => setHeld(null)} onPointerCancel={() => setHeld(null)}>
            {held === k && <span className="xp-margin-tag">{name} {inch(margins[k])}</span>}
          </span>
        )
      })}
    </>
  )
}

/**
 * Export: choose what to export (whole schedule, what's on screen, or the whole schedule over several pages at the
 * screen's zoom), paper, how tall schedules fit, and background; see the pages; then save a PDF or PNG.
 */
export default function ExportPreview({ drawing, settings, onSettings, zoom, pages, bgColor, onClose, onPdf, onPrint, onPng, onSheet, saving, customControls, namesW, onNamesW, wrapped, border, onBorder, todayLine, onTodayLine }: {
  /** Whether the Today line is drawn (the same setting as the View menu's). */
  todayLine: boolean
  onTodayLine: (v: boolean) => void
  /** The blank border round the chart (chart units), and setting it. */
  border: number
  onBorder: (b: number) => void
  /** The names column's width (chart units); dragging the line in the preview changes it. */
  namesW: number
  onNamesW: (w: number) => void
  /** Whether long names wrap (on) or are cut short (off), as set in the View menu. */
  wrapped: boolean
  /** The drawing to preview: the long strip when split into pages, otherwise the one export chart. */
  drawing: () => SVGSVGElement | null
  settings: ExportSettings
  onSettings: (s: ExportSettings) => void
  /** When the timeline is zoomed in: its name ("6 months") and the dates on screen. Null at "Whole project". */
  zoom: { label: string; dates: string } | null
  pages: ExportPages | null
  bgColor: string
  /** Colour pickers for the Custom background. */
  customControls?: ReactNode
  onClose: () => void
  /** Save the PDF file (built in the app, straight to Downloads). */
  onPdf: () => void
  /** Open the print dialog, for printing on paper. */
  onPrint?: () => void
  onPng: () => void
  /** The schedule as a Gantt spreadsheet (.xlsx) for Google Sheets or Excel. */
  onSheet?: () => void
  saving: boolean
}) {
  const range: ExportRange = zoom ? settings.range : 'all'
  const [img, setImg] = useState<ReturnType<typeof svgUrl> | null>(null)
  // Re-read the drawing after every change (the hidden export charts re-render with the new settings first).
  useEffect(() => {
    const id = requestAnimationFrame(() => { const el = drawing(); setImg(el ? svgUrl(el) : null) })
    return () => cancelAnimationFrame(id)
  }, [drawing, settings, bgColor, customControls, pages?.count, range, namesW, wrapped, border, todayLine])

  const p = pageOf(settings.page)
  const set = (c: Partial<ExportSettings>) => onSettings({ ...settings, ...c })
  const mg = clampMargins(settings.margins, p)
  const setMargins = (m: Margins) => set({ margins: clampMargins(m, p) })

  // One drawing on paper (whole schedule, or what's on screen).
  const PW = 760 // preview paper width, px
  const ppi = PW / p.w
  const PH = p.h * ppi
  const innerW = PW - (mg.l + mg.r) * ppi, innerH = PH - (mg.t + mg.b) * ppi
  const drawH = img ? (innerW * img.h) / img.w : 0
  const downPages = settings.fit === 'fit' ? 1 : Math.max(1, Math.ceil(drawH / innerH - 0.01))

  // Split into pages: each page is one export chart (EXPORT_W wide) set on the paper's printable width, so a
  // page holds this many chart units of height; taller schedules continue onto pages below when not shrunk.
  const pageHU = img?.pageH ?? ((p.h - mg.t - mg.b) / (p.w - mg.l - mg.r)) * drawingWidth(EXPORT_W, border)
  const rowsPer = range === 'pages' && settings.fit === 'width' && img ? Math.max(1, Math.ceil(img.h / pageHU - 0.01)) : 1
  const across = pages?.count ?? 1

  const fitText = settings.fit === 'fit'
    ? 'scaled to fit one page'
    : downPages === 1 ? 'at full width; fits on one page' : `at full width; runs onto ${downPages} pages`
  const summary = range === 'pages'
    ? `${across} page${across === 1 ? '' : 's'} across, each covering ${pages?.span ?? ''}${rowsPer > 1 ? `, each continuing onto ${rowsPer} pages down (${across * rowsPer} pages in all)` : ''}. Dashed lines show the page breaks (numbers bottom left of each page); every page repeats the title and the names column.`
    : range === 'view' ? `What’s on screen (${zoom?.dates}), ${fitText}.` : `The whole schedule, ${fitText}.`

  return (
    <Modal title="Export" size="fill" onClose={onClose}
      footer={<>
        <span className="muted small grow">
          “Save PDF” saves the file to your Downloads, with the paper size, margins and pages shown here.
          {range === 'pages' ? ' The PNG is one long image.' : ''}
        </span>
        {onPrint && <button className="btn" onClick={onPrint} disabled={saving} title="Open the print dialog to print on paper">Print…</button>}
        {onSheet && <button className="btn" onClick={onSheet} disabled={saving}
          title="A Gantt chart in a spreadsheet: one row per item, one column per week, with each description. Open it in Google Drive to make it a Google Sheet.">Gantt spreadsheet (.xlsx)</button>}
        <button className="btn" onClick={onPng} disabled={saving}>Download PNG</button>
        <button className="btn primary" onClick={onPdf} disabled={saving}>{saving ? 'Saving…' : 'Save PDF'}</button>
      </>}>
      <div className="xp-controls">
        <div className="xp-group">
          <span>Show</span>
          <div className="segmented small-seg">
            <button className={range === 'all' ? 'on' : ''} onClick={() => set({ range: 'all' })}>Whole schedule</button>
            <button className={range === 'view' ? 'on' : ''} disabled={!zoom} onClick={() => set({ range: 'view' })}
              title={zoom ? `Just ${zoom.dates}, as on screen` : 'Zoom the timeline in (12, 6 or 3 months) to export just what’s on screen'}>
              On screen
            </button>
            <button className={range === 'pages' ? 'on' : ''} disabled={!zoom} onClick={() => set({ range: 'pages' })}
              title={zoom ? `The whole schedule at the screen’s zoom, ${zoom.label} to a page` : 'Zoom the timeline in (12, 6 or 3 months) to split the schedule into pages at that zoom'}>
              {zoom ? `${zoom.label} per page` : 'Pages at zoom'}
            </button>
          </div>
        </div>
        <label>Paper
          <select className="field boxed" value={settings.page} onChange={(e) => set({ page: e.target.value as ExportPage })}>
            {EXPORT_PAGES.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <div className="xp-group xp-margins" title={`Page margins in inches (at least ${inch(MIN_MARGIN)}, the printable edge). Or drag the dashed lines on the page.`}>
          <span>Margins</span>
          <div className="xp-margin-fields">
            {SIDES.map(({ k, name }) => (
              <label key={k} title={`${name} margin, inches`}>
                <small>{name[0]}</small>
                <input type="number" className="field boxed" step={0.05} min={MIN_MARGIN} value={mg[k]}
                  onChange={(e) => { const v = Number(e.target.value); if (!Number.isNaN(v)) setMargins({ ...mg, [k]: v }) }} />
              </label>
            ))}
            {(['t', 'r', 'b', 'l'] as const).some((k) => mg[k] !== DEFAULT_MARGINS[k]) && (
              <button className="btn small-btn" title="Back to the usual margins" onClick={() => setMargins(DEFAULT_MARGINS)}>Reset</button>
            )}
          </div>
        </div>
        <div className="xp-group xp-border" title="The blank space round the chart, inside the page margins. Trim it a little to fit one more row on a page.">
          <span>Space round chart</span>
          <div className="xp-border-row">
            <input type="range" min={MIN_BORDER} max={MAX_BORDER} step={2} value={border} aria-label="Space round the chart"
              onChange={(e) => onBorder(Number(e.target.value))} onDoubleClick={() => onBorder(DEFAULT_BORDER)} />
            <span className="xp-border-val">{border === DEFAULT_BORDER ? 'Usual' : `${border > DEFAULT_BORDER ? '+' : '−'}${Math.round((Math.abs(border - DEFAULT_BORDER) / DEFAULT_BORDER) * 100)}%`}</span>
            {border !== DEFAULT_BORDER && <button className="btn small-btn" onClick={() => onBorder(DEFAULT_BORDER)}>Reset</button>}
          </div>
        </div>
        <label className="inline-check xp-today" title="The dashed line marking today (also in the View menu)">
          <input type="checkbox" checked={todayLine} onChange={(e) => onTodayLine(e.target.checked)} />
          Today line
        </label>
        <div className="xp-group" title="When a schedule is taller than a page">
          <span>Tall schedules</span>
          <div className="segmented small-seg">
            <button className={settings.fit === 'fit' ? 'on' : ''} onClick={() => set({ fit: 'fit' })}>Shrink to page</button>
            <button className={settings.fit === 'width' ? 'on' : ''} onClick={() => set({ fit: 'width' })}>Continue on next page</button>
          </div>
        </div>
        <div className="xp-group" title="Brand tint and Brand dark come from the project’s colour (the dot next to its number on Overview)">
          <span>Background</span>
          <div className="segmented small-seg">
            {EXPORT_BGS.map((b) => <button key={b.id} title={b.hint} className={settings.bg === b.id ? 'on' : ''} onClick={() => set({ bg: b.id })}>{b.name}</button>)}
          </div>
        </div>
      </div>
      {customControls && <div className="xp-custom">{customControls}</div>}
      <p className="muted small">{summary}</p>
      <p className="muted small xp-split-hint">
        Drag the line between the names and the timeline to set the names column{namesW !== DEFAULT_LABEL ? ` (now ${Math.round((namesW / DEFAULT_LABEL) * 100)}% of the usual width)` : ''}:
        {wrapped ? ' long names wrap to fit, rows grow or shrink, and the timeline narrows or widens to match. Use it to move where pages break.' : ' long names are cut short to fit (turn on “Wrap long names” in View to wrap them instead).'}
        {namesW !== DEFAULT_LABEL && <> <button className="btn small-btn" onClick={() => onNamesW(DEFAULT_LABEL)}>Reset</button></>}
      </p>
      <p className="muted small xp-split-hint">
        {range === 'pages'
          ? 'Set the page margins above: a smaller page area fits fewer rows on each page.'
          : 'Drag the dashed blue lines on the page to change the margins (they stop at the printable edge). Moving the top or bottom changes where pages break.'}
        {settings.fit === 'width' ? ' Rows are never split between pages: one that won’t fit moves to the next page, under a repeated date header.' : ''}
      </p>

      {range === 'pages' ? (
        <div className="xp-pages xp-strip-scroll">
          {img && (
            <div className="xp-strip" style={{ width: `max(100%, ${across * 420}px)`, background: bgColor }}>
              <img src={img.url} alt="" />
              <SplitHandle namesW={namesW} drawX={img.x} drawW={img.w} drawH={img.h} rows={img.rows} onNamesW={onNamesW} />
              {(pages?.breaks ?? []).map((bx) => (
                <span key={bx} className="xp-break v" style={{ left: `${((bx - img.x) / img.w) * 100}%` }} />
              ))}
              {Array.from({ length: rowsPer - 1 }, (_, j) => (
                <span key={j} className="xp-break h" style={{ top: `${(((j + 1) * pageHU) / img.h) * 100}%` }} />
              ))}
              {Array.from({ length: across }, (_, c) => Array.from({ length: rowsPer }, (_, r) => (
                <span key={`${c}-${r}`} className="xp-pnum"
                  style={{ left: `calc(${((c === 0 ? 0 : pages!.breaks[c - 1] - img.x) / img.w) * 100}% + 6px)`, top: `calc(${(Math.min((r + 1) * pageHU, img.h) / img.h) * 100}% - 24px)` }}>
                  {c * rowsPer + r + 1}
                </span>
              )))}
            </div>
          )}
        </div>
      ) : (
        <div className="xp-pages">
          {img && Array.from({ length: downPages }, (_, i) => (
            <div key={i} className="xp-paper" style={{ width: PW, height: PH, background: bgColor, padding: `${mg.t * ppi}px ${mg.r * ppi}px ${mg.b * ppi}px ${mg.l * ppi}px` }}>
              <div className="xp-inner" style={{ width: innerW, height: innerH }}>
                {(() => {
                  // The drawing as placed on the page (shrunk and centred, or full width and running on), with the handle on it.
                  const k = Math.min(innerW / img.w, innerH / img.h)
                  const box = settings.fit === 'fit'
                    ? { width: img.w * k, height: img.h * k, margin: `${(innerH - img.h * k) / 2}px auto 0` }
                    : { width: innerW, height: drawH, marginTop: -i * innerH }
                  return (
                    <div className="xp-draw" style={box}>
                      <img src={img.url} alt="" style={{ width: '100%', height: '100%' }} />
                      <SplitHandle namesW={namesW} drawX={img.x} drawW={img.w} drawH={img.h} rows={img.rows} onNamesW={onNamesW} />
                    </div>
                  )
                })()}
              </div>
              {downPages > 1 && <span className="xp-num">{i + 1} / {downPages}</span>}
              <MarginGuides margins={mg} page={p} onChange={setMargins} />
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}
