/**
 * Which build of archMGMT this is, and whether a newer one is live (the same notice CAzen gives).
 *
 * A tab left open, or the pane inside Revit, carries on with the page it already had after a
 * release. So a few seconds after opening, whenever the app's tab or window comes back to the front, and every
 * five minutes while it is open, the live build's version.json is read. Only if the app's own files differ from
 * the ones this page loaded (its code or styles changed) does a bar say so and offer a reload; a release that
 * leaves the app alone asks nothing. Nothing reloads by itself: something may be half typed.
 */
/** This build's commit and time, from the page (written there when built; see vite.config.ts). */
export const BUILD: { sha: string; at: string } = (() => {
  try {
    const v = JSON.parse(document.querySelector('meta[name="archmgmt-build"]')?.getAttribute('content') ?? '') as { sha?: string; at?: string }
    if (v.sha && v.at) return { sha: v.sha, at: v.at }
  } catch { /* not built: development */ }
  return { sha: 'dev', at: new Date().toISOString() }
})()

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
    const live = (await res.json()) as { sha?: string; at?: string; files?: string[] }
    const mine = ownFiles()
    const newer = live.files && mine.length ? live.files.some((f) => !mine.includes(f)) : Boolean(live.at && live.at !== BUILD.at)
    if (newer) {
      told = true
      window.dispatchEvent(new CustomEvent(NEWER_EVENT, { detail: live }))
    }
  } catch { /* no answer: ask again later */ }
}

/** The app files this page loaded: its start-up script and style sheets (file names only). */
function ownFiles(): string[] {
  const names: string[] = []
  document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]').forEach((s) => names.push(s.src))
  document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]').forEach((l) => names.push(l.href))
  return names.map((n) => n.split('?')[0].split('/').pop() ?? '').filter((n) => /\.(js|css)$/.test(n))
}

export function watchForNewerBuild(): void {
  window.setTimeout(() => void look(), 5000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void look() })
  // Clicking back into the window from another app (the tab was showing all along, so the above doesn't fire).
  window.addEventListener('focus', () => void look())
  window.addEventListener('online', () => void look())
  window.setInterval(() => void look(), 5 * 60 * 1000)
}
