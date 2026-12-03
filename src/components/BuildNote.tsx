import { useEffect, useState } from 'react'
import { BUILD, buildLabel, NEWER_EVENT } from '../lib/version.ts'

/** The build this copy is: "archMGMT version Dec 3, 2026, 5:20 PM · a85e6de", at the foot of Settings. */
export function BuildLine() {
  return (
    <p className="muted small build-line">
      archMGMT version {buildLabel(BUILD)}
      <button type="button" className="btn ghost small-btn" onClick={() => window.location.reload()}>Refresh app</button>
    </p>
  )
}

/**
 * Says when a newer build is live than the one running, with a reload. It never reloads by
 * itself: something may be half typed.
 */
export function NewerBuildBar() {
  const [live, setLive] = useState<{ sha: string; at: string } | null>(null)
  const [gone, setGone] = useState(false)
  useEffect(() => {
    const on = (e: Event) => setLive((e as CustomEvent<{ sha: string; at: string }>).detail)
    window.addEventListener(NEWER_EVENT, on)
    return () => window.removeEventListener(NEWER_EVENT, on)
  }, [])
  if (!live || gone) return null
  return (
    <div className="newer-build no-print" role="status">
      <span>A newer version of archMGMT is live ({buildLabel(live)}). This copy is {BUILD.sha}.</span>
      <button className="btn primary" onClick={() => window.location.reload()}>Reload</button>
      <button className="linkbtn" aria-label="Not now" onClick={() => setGone(true)}>Not now</button>
    </div>
  )
}
