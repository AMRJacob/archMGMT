import { useEffect } from 'react'
import { notebookUrl } from '../lib/cazen.ts'

/** CAzen's meeting-notes book for a project, in a frame (src/lib/cazen.ts). */
export function NotebookFrame({ projectId, pageId, className = '' }: { projectId: string; pageId?: string | null; className?: string }) {
  return (
    <iframe key={`${projectId}:${pageId ?? ''}`} className={`notebook-frame ${className}`} title="Meeting notes"
      src={notebookUrl(projectId, pageId)} allow="clipboard-write; geolocation; camera; microphone; fullscreen" />
  )
}

/** The book over the page it was opened from (a milestone's notes, from Overview or the Schedule). */
export function NotebookOverlay({ projectId, pageId, onClose }: { projectId: string; pageId: string | null; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="notebook-overlay no-print" role="dialog" aria-label="Meeting notes">
      <div className="notebook-overlay-bar">
        <strong>Meeting Notes</strong>
        <span className="muted small">Saved as you go. This is the same book as in CAzen.</span>
        <span className="grow" />
        <button className="btn primary" onClick={onClose}>Done</button>
      </div>
      <NotebookFrame projectId={projectId} pageId={pageId} />
    </div>
  )
}
