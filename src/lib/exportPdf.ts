import { clampMargins, pageOf, type ExportFit, type ExportPage, type Margins } from './exportLook.ts'

/*
 * The schedule as a PDF file, saved straight to Downloads (no print dialog) (Jacob, 12/17/2026).
 * Each export drawing is set on the paper exactly as the preview and the print show it: paper size, margins and
 * background from Export. "Shrink to page" scales a drawing into one page; "Continue on next page" cuts it into
 * page-tall pieces (the drawing already leaves the breaks between rows and repeats the date header). Each page is
 * drawn as a sharp image (300 dpi), so it matches the screen exactly, fonts included.
 */

const DPI = 300

async function drawPiece(el: SVGSVGElement, view: [number, number, number, number], wPx: number, hPx: number): Promise<HTMLCanvasElement> {
  const clone = el.cloneNode(true) as SVGSVGElement
  clone.setAttribute('viewBox', view.join(' '))
  clone.setAttribute('width', String(wPx))
  clone.setAttribute('height', String(hPx))
  clone.setAttribute('preserveAspectRatio', 'none')
  clone.removeAttribute('style')
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone))
  const img = new Image()
  await new Promise<void>((ok, fail) => { img.onload = () => ok(); img.onerror = () => fail(new Error('Could not draw the schedule')); img.src = url })
  const canvas = document.createElement('canvas')
  canvas.width = wPx; canvas.height = hPx
  canvas.getContext('2d')!.drawImage(img, 0, 0, wPx, hPx)
  return canvas
}

export async function renderPdf(
  drawings: SVGSVGElement[],
  s: { page: ExportPage; fit: ExportFit; margins: Margins },
  bgColor: string,
  /** Continuing onto more pages: one page's height in chart units. */
  pageH?: number,
): Promise<Blob> {
  const { jsPDF } = await import('jspdf')
  const p = pageOf(s.page)
  const m = clampMargins(s.margins, p)
  const doc = new jsPDF({ orientation: p.w >= p.h ? 'landscape' : 'portrait', unit: 'in', format: [p.w, p.h], compress: true })
  const iw = p.w - m.l - m.r, ih = p.h - m.t - m.b
  let first = true
  for (const el of drawings) {
    const [vx, vy, vw, vh] = el.getAttribute('viewBox')!.split(' ').map(Number)
    const fit = s.fit === 'fit' || !pageH
    const pieces: [number, number][] = fit
      ? [[vy, vh]]
      : Array.from({ length: Math.max(1, Math.ceil(vh / pageH - 0.001)) }, (_, k) => [vy + k * pageH, Math.min(pageH, vh - k * pageH)])
    for (const [py, ph] of pieces) {
      const k = fit ? Math.min(iw / vw, ih / ph) : iw / vw // inches per chart unit
      const dw = vw * k, dh = ph * k
      const x = m.l + (iw - dw) / 2, y = fit ? m.t + (ih - dh) / 2 : m.t
      const canvas = await drawPiece(el, [vx, py, vw, ph], Math.round(dw * DPI), Math.round(dh * DPI))
      if (!first) doc.addPage([p.w, p.h], p.w >= p.h ? 'landscape' : 'portrait')
      first = false
      doc.setFillColor(bgColor)
      doc.rect(0, 0, p.w, p.h, 'F')
      doc.addImage(canvas, 'PNG', x, y, dw, dh, undefined, 'FAST')
    }
  }
  return doc.output('blob')
}
