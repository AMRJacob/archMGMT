import { createContext, useContext } from 'react'
import type { Project } from './types.ts'

export interface ProjectState {
  projects: Project[]
  /** The project the project-level pages (Overview, Schedule) are showing. */
  current: Project | null
  select: (id: string | null) => void
  patch: (id: string, changes: Partial<Project>) => Promise<void>
  add: (row: Partial<Project>) => Promise<Project>
  drop: (id: string) => Promise<void>
  reload: () => Promise<void>
  /** Hide a project from this person's archMGMT lists, or bring it back. No one else's lists change. */
  setHidden: (id: string, on: boolean) => Promise<void>
  loading: boolean
  error: string | null
}

export const ProjectContext = createContext<ProjectState | null>(null)

export function useProject(): ProjectState {
  const ctx = useContext(ProjectContext)
  if (!ctx) throw new Error('useProject must be used inside ProjectProvider')
  return ctx
}

/*
 * Hidden in archMGMT until it is needed: out of the lists and workload, not out of reach.
 * Each person's own (Jacob, 12/16): rows in the shared `hidden_projects` table for this person and
 * app 'archmgmt' (migration 0034). projects.hidden_in is no longer read. ProjectProvider loads the
 * set and keeps it here, so isHidden can be asked anywhere without the context.
 */
let mine = new Set<string>()
export const isHidden = (p: Project) => mine.has(p.id)
export function setHiddenSet(ids: Iterable<string>) { mine = new Set(ids) }

/** Newest project numbers first, as in CAzen. */
export function sortProjects(ps: Project[]): Project[] {
  return [...ps].sort((a, b) => (b.number ?? '').localeCompare(a.number ?? '') || a.name.localeCompare(b.name))
}
