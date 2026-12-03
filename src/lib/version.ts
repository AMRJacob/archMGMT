/**
 * Which build of archMGMT this is, and whether a newer one is live (the same notice CAzen gives).
 *
 * A tab left open, or the pane inside Revit, carries on with the page it already had after a
 * release. So a few seconds after opening, whenever the app comes back to the front, and every
 * half hour while it is open, the live build's version.json is read; if it is not this one, a bar
 * says so and offers a reload. Nothing reloads by itself: something may be half typed.
 */
declare const __ARCHMGMT_BUILD__: { sha: string; at: string } | undefined

export const BUILD: { sha: string; at: string } =
  typeof __ARCHMGMT_BUILD__ !== 'undefined' ? __ARCHMGMT_BUILD__ : { sha: 'dev', at: new Date().toISOString() }

/** "Dec 3, 2026, 5:20 PM · a85e6de" */
export function buildLabel(b = BUILD): string {
  const at = new Date(b.at)
  const when = Number.isNaN(at.getTime()) ? b.at
    : at.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  return `${when} · ${b.sha}`
}

export const NEWER_EVENT = 'archmgmt:newer-build'

let told = false
async function look(): Promise<void> {
  if (told || !navigator.onLine || !import.meta.env.PROD) return
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return
    const live = (await res.json()) as { sha?: string; at?: string }
    if (live.at && live.at !== BUILD.at) {
      told = true
      window.dispatchEvent(new CustomEvent(NEWER_EVENT, { detail: live }))
    }
  } catch { /* no answer: ask again later */ }
}

export function watchForNewerBuild(): void {
  window.setTimeout(() => void look(), 5000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void look() })
  window.addEventListener('online', () => void look())
  window.setInterval(() => void look(), 30 * 60 * 1000)
}
