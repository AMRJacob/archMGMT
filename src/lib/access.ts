import { appUrl, supabase } from './supabase.ts'

/**
 * Who can get into archMGMT, and which projects each of them sees.
 *
 * Sign-ins, the firm and project membership are shared with CAzen (one database; migration 0031), so
 * this is the same list CAzen's own settings show. Firm owners and admins see every project; everyone
 * else sees the projects they have been put on. Making an account, and putting somebody else on a
 * project, is done by CAzen's `invite-user` function, which checks who is asking first.
 */
const db = () => {
  if (!supabase) throw new Error('Not connected to the shared database.')
  return supabase
}

export type FirmRole = 'owner' | 'admin' | 'member'

export interface FirmPerson {
  user_id: string
  email: string
  full_name: string | null
  role: FirmRole
  joined_at: string
  /** Last sign-in to either app. */
  last_seen: string | null
  /** When they last had archMGMT open, and last changed something in it. */
  last_seen_at?: string | null
  last_edit_at?: string | null
}

/** The firm of whoever is signed in (null: signed in, but not in a firm). */
export async function myFirm(): Promise<{ id: string; name: string } | null> {
  const { data, error } = await db().from('firms').select('id, name').order('created_at').limit(1)
  if (error) throw error
  return (data?.[0] as { id: string; name: string } | undefined) ?? null
}

export async function amIAdmin(): Promise<boolean> {
  const { data } = await db().rpc('am_i_admin')
  return Boolean(data)
}

/** Everyone in the firm, with their activity. Firm admins only (the database refuses anyone else). */
export async function listFirmPeople(firmId: string): Promise<FirmPerson[]> {
  const { data, error } = await db().rpc('firm_people', { p_firm: firmId })
  if (error) throw error
  const people = (data ?? []) as FirmPerson[]
  const act = await db().rpc('team_activity')
  const by = new Map(((act.data ?? []) as { user_id: string; last_seen_at: string | null; last_edit_at: string | null }[]).map((a) => [a.user_id, a]))
  return people.map((p) => ({ ...p, last_seen_at: by.get(p.user_id)?.last_seen_at ?? null, last_edit_at: by.get(p.user_id)?.last_edit_at ?? null }))
}

/** Which projects each person is on, as user id → project ids. */
export async function listProjectAccess(projectIds: string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>()
  if (!projectIds.length) return out
  const { data, error } = await db().from('project_members').select('project_id, user_id').in('project_id', projectIds)
  if (error) throw error
  for (const r of (data ?? []) as { project_id: string; user_id: string }[]) {
    if (!out.has(r.user_id)) out.set(r.user_id, new Set())
    out.get(r.user_id)!.add(r.project_id)
  }
  return out
}

/** Someone on a project, as anyone on it sees them. */
export interface ProjectPerson { user_id: string; email: string; full_name: string | null; role: string; last_seen: string | null }

export async function listProjectPeople(projectId: string): Promise<ProjectPerson[]> {
  const { data, error } = await db().rpc('project_people_on', { p_project: projectId })
  if (error) throw error
  return (data ?? []) as ProjectPerson[]
}

/** Put someone who already signs in on a project. Firm admins only. */
export async function addToProject(projectId: string, userId: string): Promise<void> {
  const { error } = await db().from('project_members').upsert({ project_id: projectId, user_id: userId, role: 'architect' }, { onConflict: 'project_id,user_id', ignoreDuplicates: true })
  if (error) throw error
}

/** Firm admins only. */
export async function removeFromProject(projectId: string, userId: string): Promise<void> {
  const { error } = await db().from('project_members').delete().eq('project_id', projectId).eq('user_id', userId)
  if (error) throw error
}

/** Take someone out of the firm altogether: they lose every project with it, in both apps. Their sign-in is kept. */
export async function removeFromFirm(firmId: string, userId: string, projectIds: string[]): Promise<void> {
  if (projectIds.length) {
    const { error } = await db().from('project_members').delete().eq('user_id', userId).in('project_id', projectIds)
    if (error) throw error
  }
  const { error } = await db().from('firm_members').delete().eq('firm_id', firmId).eq('user_id', userId)
  if (error) throw error
}

/**
 * CAzen's function hands back Supabase's own link, which opens CAzen. The same one-time token works
 * here, so it is turned into a link that opens archMGMT (the form Auth.tsx already reads).
 */
function ourLink(actionLink: string | null): string | null {
  if (!actionLink) return null
  try {
    const u = new URL(actionLink)
    const token = u.searchParams.get('token'), type = u.searchParams.get('type')
    if (token && type) return `${appUrl()}?token_hash=${encodeURIComponent(token)}&type=${encodeURIComponent(type)}#/`
  } catch { /* use it as it came */ }
  return actionLink
}

/**
 * Put someone on the firm and the chosen projects. Nothing is emailed: what comes back is a one-time
 * link to send them yourself, or none for someone who already signs in. A firm admin can add anyone
 * to any project; anyone else can add people to projects they are on themselves.
 */
export async function invite(firmId: string, email: string, projectIds: string[]): Promise<{ invited: boolean; link: string | null }> {
  const { data, error } = await db().functions.invoke('invite-user', {
    body: { firm_id: firmId, email, project_ids: projectIds, role: 'architect', redirect_to: appUrl() },
  })
  if (error) {
    let msg = error.message
    try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) msg = b.error } catch { /* keep msg */ }
    throw new Error(msg)
  }
  if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error)
  const d = data as { invited?: boolean; link?: string | null }
  return { invited: !!d?.invited, link: ourLink(d?.link ?? null) }
}
