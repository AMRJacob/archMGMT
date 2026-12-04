import { supabase } from './supabase.ts'

/**
 * CAzen's meeting-notes book, shown inside archMGMT (Jacob, 12/4/2026).
 *
 * The two apps share one database and one sign-in, and they are served from the same address
 * (…github.io/archMGMT/ and …github.io/CAzen/), so CAzen opened in a frame here is already signed
 * in as the same person. Meeting notes are therefore not a second tool: this is CAzen's own book,
 * told to show one project and nothing around it, and a change to it there is a change here.
 * What archMGMT's old notes had — a link to a milestone, the Team as attendees, "Make task" — the
 * book itself offers when framed (CAzen: src/lib/embed.ts, src/components/ArchMgmt.tsx).
 *
 * A meeting page is a row of `site_visits` with kind 'meeting'; `task_id` is the milestone or task
 * it is for.
 */
const CAZEN_URL: string = (import.meta.env.VITE_CAZEN_URL as string | undefined)?.trim()
  || new URL('../CAzen/', window.location.href.split('#')[0]).href

const hex = (c: string): string | null => {
  if (/^#[0-9a-f]{6}$/i.test(c)) return c
  const m = c.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  return m ? '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('') : null
}

/**
 * How the sidebar logo looks in the theme showing: the colour of the A of ARCH, the colour and
 * typeface of the M of MGMT, and the sidebar behind them. Read from a logo set off-screen, so it
 * is whatever the stylesheet says, in any theme and on a phone where the sidebar is not drawn.
 */
function logoLook(): Record<string, string | null> {
  const brand = document.createElement('div')
  brand.className = 'brand'
  brand.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;background:var(--sidebar)'
  brand.innerHTML = '<span class="arch">A</span><span class="mgmt">M</span>'
  document.body.appendChild(brand)
  const a = getComputedStyle(brand.children[0]), m = getComputedStyle(brand.children[1])
  const face = m.fontFamily.split(',')[0].replace(/["']/g, '').trim()
  const look = {
    accent: hex(m.color), a: hex(a.color), bg: hex(getComputedStyle(brand).backgroundColor),
    mf: /^[\w -]{1,40}$/.test(face) ? face : null,
  }
  brand.remove()
  return look
}

/** The address of a project's meeting-notes book, opened at a page when one is named. */
export function notebookUrl(projectId: string, pageId?: string | null): string {
  const q = new URLSearchParams({ embed: 'archmgmt', project: projectId })
  // The book's corner mark is archMGMT's "AM" there, drawn as the logo is in the theme showing.
  for (const [k, v] of Object.entries(logoLook())) if (v) q.set(k, v)
  return `${CAZEN_URL}?${q.toString()}#/field-notes/meetings${pageId ? `?page=${pageId}` : ''}`
}

/** A meeting page, as much of it as archMGMT's own screens show. */
export interface MeetingPage {
  id: string
  project_id: string
  task_id: string | null
  /** The day of the meeting. */
  visited_on: string
  title: string | null
  notes: string | null
  names: string | null
  location: string | null
  /** The page's added blocks (text boxes, checklists, agendas), as CAzen keeps them. */
  widgets?: unknown
  created_at: string
}
const COLS = 'id, project_id, task_id, visited_on, title, notes, names, location, widgets, created_at'

/** What is written in a page's added blocks: text boxes, checklist items, agenda items. For search. */
export function pageWords(widgets: unknown): string[] {
  const out: string[] = []
  const line = (x: unknown) => { const t = (x as { text?: unknown } | null)?.text; if (typeof t === 'string' && t.trim()) out.push(t) }
  for (const w of Object.values((widgets ?? {}) as Record<string, unknown>)) {
    if (!w || typeof w !== 'object') continue
    const b = w as { text?: unknown; items?: unknown; agenda?: { old?: unknown; fresh?: unknown } }
    line(b)
    for (const list of [b.items, b.agenda?.old, b.agenda?.fresh]) if (Array.isArray(list)) list.forEach(line)
  }
  return out
}

const db = () => {
  if (!supabase) throw new Error('Meeting notes are kept in the shared database, which is not connected here.')
  return supabase
}

/** One project's meeting pages, or everyone's the reader can see, newest first. */
export async function listMeetingPages(projectId?: string): Promise<MeetingPage[]> {
  let q = db().from('site_visits').select(COLS).eq('kind', 'meeting')
  if (projectId) q = q.eq('project_id', projectId)
  const { data, error } = await q.order('visited_on', { ascending: false }).order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as MeetingPage[]
}

/** Start a page for a meeting, optionally for a milestone or task, with the people it should start with. */
export async function addMeetingPage(row: { project_id: string; task_id: string | null; visited_on: string; title: string | null; names: string | null }): Promise<MeetingPage> {
  const { data, error } = await db().from('site_visits').insert({ id: crypto.randomUUID(), ...row, kind: 'meeting' }).select(COLS).single()
  if (error) throw error
  return data as MeetingPage
}
