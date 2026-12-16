import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useAuth } from '../auth/authContext.ts'
import { useRows } from '../lib/data.ts'
import { isHidden, ProjectContext, setHiddenSet, sortProjects } from '../lib/projectContext.ts'
import { supabase } from '../lib/supabase.ts'
import type { Project } from '../lib/types.ts'

const KEY = 'archmgmt.currentProject'
const HIDDEN_KEY = (userId: string) => `archmgmt.hiddenProjects.${userId}`

function readIds(key: string): string[] {
  try { const v = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}
function writeIds(key: string, ids: string[]) {
  try { localStorage.setItem(key, JSON.stringify(ids)) } catch { /* private mode */ }
}

function readSaved(): string | null {
  try { return localStorage.getItem(KEY) } catch { return null }
}
function writeSaved(id: string | null) {
  try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY) } catch { /* private mode */ }
}

export default function ProjectProvider({ children }: { children: ReactNode }) {
  const rows = useRows<Project>('projects')
  const [currentId, setCurrentId] = useState<string | null>(readSaved())
  const { session } = useAuth()
  const userId = session?.user.id ?? null
  // This person's hidden projects (shared hidden_projects table, app 'archmgmt'); remembered on
  // the device so the list is right before the network answers.
  const [hidden, setHiddenIds] = useState<string[]>(() => (userId ? readIds(HIDDEN_KEY(userId)) : []))
  setHiddenSet(hidden)

  useEffect(() => {
    if (!userId || !supabase) return
    let live = true
    setHiddenIds(readIds(HIDDEN_KEY(userId)))
    supabase.from('hidden_projects').select('project_id').eq('user_id', userId).eq('app', 'archmgmt')
      .then(({ data, error }) => {
        if (!live || error || !data) return
        const ids = (data as { project_id: string }[]).map((r) => r.project_id)
        setHiddenIds(ids); writeIds(HIDDEN_KEY(userId), ids)
      })
    return () => { live = false }
  }, [userId])

  const setHidden = useCallback(async (id: string, on: boolean) => {
    if (!userId || !supabase) return
    const q = supabase.from('hidden_projects')
    const { error } = on
      ? await q.upsert({ user_id: userId, project_id: id, app: 'archmgmt' }, { onConflict: 'user_id,project_id,app', ignoreDuplicates: true })
      : await q.delete().eq('user_id', userId).eq('project_id', id).eq('app', 'archmgmt')
    if (error) throw new Error(error.message)
    setHiddenIds((was) => {
      const next = on ? [...new Set([...was, id])] : was.filter((x) => x !== id)
      writeIds(HIDDEN_KEY(userId), next)
      return next
    })
  }, [userId])

  // A new list whenever the hidden set changes, so anything worked out from the projects
  // (workload, the switcher) is worked out again.
  const projects = useMemo(() => sortProjects(rows.rows), [rows.rows, hidden]) // eslint-disable-line react-hooks/exhaustive-deps

  const select = useCallback((id: string | null) => {
    setCurrentId(id)
    writeSaved(id)
  }, [])

  // Remembered project if it still exists; otherwise the newest active one.
  const current =
    projects.find((p) => p.id === currentId) ??
    projects.find((p) => p.status === 'active' && !p.archived_at && !isHidden(p)) ??
    projects.find((p) => !p.archived_at && !isHidden(p)) ??
    projects[0] ??
    null

  const drop = useCallback(async (id: string) => {
    await rows.drop(id)
    if (id === currentId) select(null)
  }, [rows, currentId, select])

  return (
    <ProjectContext.Provider
      value={{
        projects, current, select, drop,
        patch: rows.patch, add: rows.add, reload: rows.reload, setHidden,
        loading: rows.loading, error: rows.error,
      }}
    >
      {children}
    </ProjectContext.Provider>
  )
}
