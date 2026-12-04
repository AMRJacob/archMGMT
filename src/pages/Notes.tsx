import { useLayoutEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { NotebookFrame } from '../components/NotebookFrame.tsx'
import { useProject } from '../lib/projectContext.ts'
import { supabase } from '../lib/supabase.ts'

/**
 * The project's meeting notes: CAzen's meeting-notes book, in place (src/lib/cazen.ts). The book
 * has its own contents page, new page and search of its pages; `?open=<page id>` (from archMGMT's
 * search, or a milestone) opens it at that page.
 */
export default function Notes() {
  const { current: project } = useProject()
  const [params] = useSearchParams()
  // On a phone the book sits between archMGMT's top bar and its tabs, whatever height they are.
  const box = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const fit = () => {
      const top = document.querySelector<HTMLElement>('.mtop'), tabs = document.querySelector<HTMLElement>('.mtabs')
      box.current?.style.setProperty('--mtop-h', `${top?.offsetHeight ?? 0}px`)
      box.current?.style.setProperty('--mtabs-h', `${tabs?.offsetHeight ?? 0}px`)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  })
  if (!project) return <p>No project chosen. <Link to="/">See all projects</Link></p>
  if (!supabase) {
    return (
      <section>
        <header className="page-head"><div><h1>Meeting Notes</h1><p className="muted">{[project.number, project.name].filter(Boolean).join(' · ')}</p></div></header>
        <p className="card pad muted">Meeting notes are CAzen’s notebook, kept in the shared database. This copy of archMGMT is running on sample data in this browser, so there is no book to open.</p>
      </section>
    )
  }
  return (
    <section className="notebook-page" ref={box}>
      <NotebookFrame projectId={project.id} pageId={params.get('open')} />
    </section>
  )
}
