import { plainText } from './richText.ts'
import { useCallback, useEffect, useState } from 'react'
import { NotebookOverlay } from '../components/NotebookFrame.tsx'
import { useAuth } from '../auth/authContext.ts'
import { addMeetingPage, listMeetingPages, type MeetingPage } from './cazen.ts'
import { supabase } from './supabase.ts'
import { notify } from './live.ts'
import { today } from './dates.ts'
import { assigneesOf } from './assignees.ts'
import type { Person, Task } from './types.ts'

/**
 * A project's meeting notes for any page that shows them. The notes are pages of CAzen's
 * meeting-notes book (src/lib/cazen.ts): `add(task?)` starts a page (optionally for a milestone)
 * and opens the book at it, `open(id)` opens one, and `editor` is the book itself, to render.
 */
export function useNotes(projectId: string, people: Person[]) {
  const [rows, setRows] = useState<MeetingPage[]>([])
  const { session } = useAuth()
  const [openId, setOpenId] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!supabase || !projectId) { setRows([]); return }
    try { setRows(await listMeetingPages(projectId)) } catch { /* the counts stay as they were */ }
  }, [projectId])
  // oxlint-disable-next-line react/set-state-in-effect -- loading from the server
  useEffect(() => { void reload() }, [reload])

  const add = async (task: Task | null) => {
    if (!supabase) { notify('Meeting notes are kept in the shared database, which is not connected here.', 'warn'); return }
    // Start with whoever is writing it and, for a milestone or task, the people on it.
    const email = session?.user.email?.toLowerCase()
    const me = email ? people.find((p) => (p.email ?? '').toLowerCase() === email) : undefined
    const ids = [...new Set([...(me ? [me.id] : []), ...(task ? assigneesOf(task) : [])])]
    // A page's names are lines of "Name | Company | Email".
    const names = ids.map((id) => people.find((p) => p.id === id)).filter((p): p is Person => !!p)
      .map((p) => [p.name, p.company ?? (p.kind === 'staff' ? 'AMR Architects' : ''), p.email ?? ''].join(' | ').replace(/( \| )+$/, ''))
    try {
      const page = await addMeetingPage({
        project_id: projectId, task_id: task?.id ?? null,
        visited_on: task?.due_date && task.is_milestone ? task.due_date : today(),
        title: task ? plainText(task.title) : null, names: names.length ? names.join('\n') : null,
      })
      setRows((rs) => [page, ...rs])
      setOpenId(page.id)
    } catch (e) { notify(e instanceof Error ? e.message : String(e), 'warn') }
  }
  const forTask = (t: Task) => rows.filter((n) => n.task_id === t.id)
  const latestFor = (t: Task) => [...forTask(t)].sort((a, b) => b.visited_on.localeCompare(a.visited_on))[0]

  const editor = openId
    ? <NotebookOverlay projectId={projectId} pageId={openId} onClose={() => { setOpenId(null); void reload() }} />
    : null

  return { notes: { rows }, add, open: setOpenId, forTask, latestFor, editor, reload }
}
