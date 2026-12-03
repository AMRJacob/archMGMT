import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  addToProject, amIAdmin, invite, listFirmPeople, listProjectAccess, listProjectPeople, myFirm, removeFromFirm, removeFromProject,
  type FirmPerson, type ProjectPerson,
} from '../lib/access.ts'
import { insert, list, useRows } from '../lib/data.ts'
import { useProject } from '../lib/projectContext.ts'
import { TextField } from './fields.tsx'
import { Pop } from './TaskChips.tsx'
import type { Person, Project } from '../lib/types.ts'

/**
 * Settings → Who has access (firm admins only). Sign-ins, the firm and project membership are shared
 * with CAzen (src/lib/access.ts). Add someone by email to get a one-time sign-in link to send them
 * yourself; no email is sent by the app. Tick the projects each person can open.
 */
/** "Today, 2:41 PM", "Yesterday, 9:05 AM" or "Nov 3, 2026, 2:41 PM", in this computer's time zone. */
function signedIn(iso: string): string {
  const d = new Date(iso)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const day = (x: Date) => x.toDateString()
  const now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1)
  if (day(d) === day(now)) return `today, ${time}`
  if (day(d) === day(y)) return `yesterday, ${time}`
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}, ${time}`
}

export default function AccessManager({ myEmail }: { myEmail: string | undefined }) {
  const [firm, setFirm] = useState<{ id: string; name: string } | null>(null)
  const [rows, setRows] = useState<FirmPerson[] | null>(null)
  const [onProjects, setOnProjects] = useState<Map<string, Set<string>>>(new Map())
  const [denied, setDenied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [team, setTeam] = useState<'staff' | 'consultant' | 'none'>('staff')
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState<{ email: string; url: string | null; note: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const people = useRows<Person>('people')
  const { projects: allProjects } = useProject()
  const projects = allProjects.filter((p) => !p.archived_at)
  const projectKey = allProjects.map((p) => p.id).join(',')
  const personFor = (e: string) => people.rows.find((p) => (p.email ?? '').toLowerCase() === e.toLowerCase())

  const load = useCallback(async () => {
    try {
      const f = await myFirm()
      setFirm(f)
      if (!f || !(await amIAdmin())) { setDenied(true); return }
      setRows(await listFirmPeople(f.id))
      setOnProjects(await listProjectAccess(projectKey ? projectKey.split(',') : []))
      setDenied(false)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [projectKey])
  // oxlint-disable-next-line react/set-state-in-effect -- loading from the server
  useEffect(() => { void load() }, [load])

  async function add(e: FormEvent) {
    e.preventDefault()
    const target = email.trim().toLowerCase()
    if (!target || !firm) return
    const who = name.trim() || target
    setBusy(true); setError(null); setCopied(false)
    try {
      // Also put them on the Team list (once), so they can be assigned work.
      if (team !== 'none') {
        const everyone = await list<Person>('people')
        if (!everyone.some((p) => (p.email ?? '').toLowerCase() === target)) {
          await insert<Person>('people', {
            name: who, email: target, kind: team, weekly_hours: team === 'staff' ? 40 : 0, availability: 100, active: true,
            initials: who.includes('@') ? null : who.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase(),
          })
        }
      }
      const r = await invite(firm.id, target, picked)
      const on = picked.length ? ` and put on ${picked.length} project${picked.length === 1 ? '' : 's'}` : ''
      setLink({
        email: target, url: r.link,
        note: r.link
          ? (r.invited ? `This link creates ${who}’s account and lets them choose a password. The same sign-in works in CAzen.` : `${who} has an account but hasn’t signed in yet; this is a fresh link for them.`)
          : `${who} already signs in (the same account as CAzen), so there is no link to send. They were added to the firm${on}.`,
      })
      setEmail(''); setName(''); setPicked([])
      await load()
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) } finally { setBusy(false) }
  }

  /** A fresh link for someone who was added but has never signed in. */
  async function newLink(u: FirmPerson) {
    if (!firm) return
    setBusy(true); setError(null); setCopied(false)
    try {
      const r = await invite(firm.id, u.email, [])
      setLink({ email: u.email, url: r.link, note: r.link ? 'A fresh one-time link.' : 'They have signed in since; no link is needed.' })
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  /** A name for an account lives on its Team entry; one is created if there isn't one yet. */
  async function saveName(target: string, n: string | null) {
    const name = (n ?? '').trim()
    if (!name) return
    const p = personFor(target)
    const initials = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase()
    try {
      if (p) await people.patch(p.id, { name, initials: p.initials && p.name !== p.email ? p.initials : initials })
      else await people.add({ name, email: target, initials, kind: 'staff', weekly_hours: 40, availability: 100, active: true })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  async function setTeamKind(target: string, kind: 'staff' | 'consultant' | 'none') {
    const p = personFor(target)
    try {
      if (kind === 'none') { if (p) await people.patch(p.id, { active: false }); return }
      if (p) await people.patch(p.id, { kind, active: true })
      else await people.add({ name: target.split('@')[0], email: target, kind, weekly_hours: kind === 'staff' ? 40 : 0, availability: 100, active: true })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  async function toggleProject(u: FirmPerson, projectId: string, on: boolean) {
    setError(null)
    // Show it straight away; the list is re-read if the database says no.
    setOnProjects((m) => {
      const next = new Map(m), set = new Set(next.get(u.user_id) ?? [])
      if (on) set.add(projectId); else set.delete(projectId)
      next.set(u.user_id, set)
      return next
    })
    try { if (on) await addToProject(projectId, u.user_id); else await removeFromProject(projectId, u.user_id) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); void load() }
  }

  async function removeAccess(u: FirmPerson) {
    if (!firm) return
    if (!window.confirm(`Remove ${u.email} from ${firm.name}? They lose every project in archMGMT and in CAzen. Their tasks and Team entry stay.`)) return
    setBusy(true); setError(null)
    try { await removeFromFirm(firm.id, u.user_id, allProjects.map((p) => p.id)); if (link?.email === u.email) setLink(null); await load() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  async function copy() {
    if (!link?.url) return
    try { await navigator.clipboard.writeText(link.url); setCopied(true) } catch { setCopied(false) }
  }

  if (denied) {
    return (
      <div className="card pad">
        <h2>Who Has Access</h2>
        <p className="muted">Firm admins add people and choose who sees each project. You can add someone to a project you are on from that project’s Overview, under “Who can open this project”.</p>
      </div>
    )
  }

  const admin = (u: FirmPerson) => u.role === 'owner' || u.role === 'admin'
  return (
    <div className="card pad access">
      <h2>Who Has Access</h2>
      <p className="muted">
        Sign-ins are shared with CAzen: one account opens both apps. Each person sees the projects they are on; firm admins see every
        project. Adding someone new gives you a one-time link to send them yourself (Teams, email, text). The app doesn’t send anything.
      </p>

      <form className="access-add" onSubmit={add}>
        <input className="field boxed" type="email" required placeholder="name@amr-architects.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className="field boxed" placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
        <select className="field boxed" value={team} onChange={(e) => setTeam(e.target.value as typeof team)} title="Also add them to the Team list">
          <option value="staff">Add to Team as staff</option>
          <option value="consultant">Add to Team as consultant</option>
          <option value="none">Sign-in only (not on Team)</option>
        </select>
        <ProjectChecks label={picked.length ? `${picked.length} project${picked.length === 1 ? '' : 's'}` : 'Choose projects'} projects={projects} on={new Set(picked)}
          onToggle={(id, on) => setPicked((ps) => (on ? [...ps, id] : ps.filter((x) => x !== id)))} />
        <button className="btn primary" disabled={busy || !email.trim()}>{busy ? 'Working…' : 'Add'}</button>
      </form>

      {link && (
        <div className="sl-box">
          <p className="small"><strong>{link.email}.</strong> {link.note}{link.url ? ' Send it now; it works once.' : ''}</p>
          {link.url && (
            <div className="sl-row">
              <input className="field boxed" readOnly value={link.url} onFocus={(e) => e.target.select()} />
              <button className="btn primary" type="button" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
            </div>
          )}
        </div>
      )}
      {error && <p className="error small">{error}</p>}

      <table className="table access-table">
        <thead>
          <tr><th style={{ width: 170 }}>Name</th><th>Email</th><th style={{ width: 160 }}>On Team</th><th style={{ width: 130 }}>Projects</th><th style={{ width: 180 }}>Activity</th><th style={{ width: 160 }} /></tr>
        </thead>
        <tbody>
          {(rows ?? []).map((u) => {
            const theirs = onProjects.get(u.user_id) ?? new Set<string>()
            return (
              <tr key={u.user_id}>
                <td><AccountName email={u.email} person={personFor(u.email)} onSave={(n) => saveName(u.email, n)} /></td>
                <td>{u.email}{admin(u) && <span className="chip admin-chip">Admin</span>}{u.email === myEmail && <span className="muted small"> (you)</span>}</td>
                <td>
                  <select className="field" value={personFor(u.email)?.active ? personFor(u.email)!.kind : 'none'} title="Whether they're on the Team list (to be assigned work)"
                    onChange={(e) => void setTeamKind(u.email, e.target.value as 'staff' | 'consultant' | 'none')}>
                    <option value="staff">Staff</option>
                    <option value="consultant">Consultant</option>
                    <option value="none">Not on Team</option>
                  </select>
                </td>
                <td>
                  {admin(u)
                    ? <span className="muted small" title="Firm admins see every project">All projects</span>
                    : <ProjectChecks label={`${projects.filter((p) => theirs.has(p.id)).length} of ${projects.length}`} projects={projects} on={theirs}
                        onToggle={(id, on) => void toggleProject(u, id, on)} />}
                </td>
                <td className="small">
                  {u.last_seen ? (() => {
                    // Most recent sign of life: opening the app, an edit, or signing in (to either app).
                    const last = [u.last_seen_at, u.last_edit_at, u.last_seen].filter((x): x is string => Boolean(x)).sort().pop()!
                    const tip = [
                      u.last_seen_at && `Last opened archMGMT: ${new Date(u.last_seen_at).toLocaleString()}`,
                      `Last edit in archMGMT: ${u.last_edit_at ? new Date(u.last_edit_at).toLocaleString() : 'none recorded yet'}`,
                      `Last signed in (either app): ${new Date(u.last_seen).toLocaleString()}`,
                    ].filter(Boolean).join('\n')
                    return (
                      <span className="access-activity" title={tip}>
                        <span className="muted">Active {signedIn(last)}</span>
                        <span className="faint">{u.last_edit_at ? `Last edit ${signedIn(u.last_edit_at)}` : 'No edits here yet'}</span>
                      </span>
                    )
                  })() : <span className="pending">Not signed in yet</span>}
                </td>
                <td className="right-actions">
                  {!u.last_seen && <button className="btn ghost" disabled={busy} onClick={() => void newLink(u)}>New link</button>}
                  {u.email !== myEmail && u.role !== 'owner' && <button className="btn ghost danger" disabled={busy} onClick={() => void removeAccess(u)}>Remove</button>}
                </td>
              </tr>
            )
          })}
          {rows === null && !error && <tr><td colSpan={6} className="empty small">Loading…</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

/** A button that opens a tick list of projects. */
function ProjectChecks({ label, projects, on, onToggle }: {
  label: string
  projects: Project[]
  on: Set<string>
  onToggle: (projectId: string, on: boolean) => void
}) {
  return (
    <Pop title="Which projects they can open" label={<span className="btn ghost small-btn">{label}</span>}>
      {() => (
        <div className="pm-people access-projects">
          {projects.map((p) => (
            <label key={p.id} className="inline-check pm-item">
              <input type="checkbox" checked={on.has(p.id)} onChange={(e) => onToggle(p.id, e.target.checked)} />
              <span>{[p.number, p.name].filter(Boolean).join(' · ')}</span>
            </label>
          ))}
          {projects.length === 0 && <p className="muted small" style={{ padding: '4px 8px' }}>No projects yet.</p>}
        </div>
      )}
    </Pop>
  )
}

/**
 * On a project's Overview: who can open it, in archMGMT and in CAzen. Anyone on the project can add
 * someone by email; taking someone off is for firm admins.
 */
export function ProjectAccess({ project }: { project: Project }) {
  const [rows, setRows] = useState<ProjectPerson[] | null>(null)
  const [admin, setAdmin] = useState(false)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; url: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    try { setRows(await listProjectPeople(project.id)); setAdmin(await amIAdmin()) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [project.id])
  // oxlint-disable-next-line react/set-state-in-effect -- loading from the server
  useEffect(() => { void load() }, [load])

  async function add(e: FormEvent) {
    e.preventDefault()
    const target = email.trim().toLowerCase()
    if (!target) return
    setBusy(true); setError(null); setNote(null)
    try {
      const firm = await myFirm()
      if (!firm) throw new Error('You are not in a firm yet.')
      const r = await invite(firm.id, target, [project.id])
      setNote({ url: r.link, text: r.link ? `${target} is new: send them this one-time link to choose a password.` : `${target} can now open this project.` })
      setEmail('')
      await load()
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) } finally { setBusy(false) }
  }

  async function takeOff(u: ProjectPerson) {
    if (!window.confirm(`Take ${u.email} off ${project.name}? They will no longer see it in archMGMT or CAzen.`)) return
    try { await removeFromProject(project.id, u.user_id); await load() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  return (
    <Pop title="Who can open this project (in archMGMT and CAzen)" label={<span className="btn ghost small-btn">Who can open this{rows ? ` · ${rows.length}` : ''}</span>}>
      {() => (
        <div className="pm-people project-access">
          <p className="muted small">People who see this project, here and in CAzen. Firm admins see every project.</p>
          {(rows ?? []).map((u) => (
            <div key={u.user_id} className="pa-row">
              <span>{u.full_name || u.email}{u.full_name ? <span className="pm-hint">{u.email}</span> : null}</span>
              {admin && <button className="icon-btn" title={`Take ${u.email} off this project`} onClick={() => void takeOff(u)}>×</button>}
            </div>
          ))}
          {rows?.length === 0 && <p className="muted small">Nobody but the firm’s admins yet.</p>}
          <form className="pa-add" onSubmit={add}>
            <input className="field boxed" type="email" required placeholder="name@amr-architects.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button className="btn primary small-btn" disabled={busy || !email.trim()}>{busy ? '…' : 'Add'}</button>
          </form>
          {note && <p className="small">{note.text}{note.url && <input className="field boxed" readOnly value={note.url} onFocus={(e) => e.target.select()} />}</p>}
          {error && <p className="error small">{error}</p>}
        </div>
      )}
    </Pop>
  )
}

/** The editable name for one account. */
function AccountName({ email, person, onSave }: { email: string; person: Person | undefined; onSave: (n: string | null) => void }) {
  const name = person && person.name !== email ? person.name : null
  return <TextField value={name} placeholder="Add name" onSave={onSave} />
}

/** "Your name" in Settings → Your account: kept on your Team entry (created if needed). */
export function MyName({ email }: { email: string }) {
  const people = useRows<Person>('people')
  const me = people.rows.find((p) => (p.email ?? '').toLowerCase() === email.toLowerCase())
  return (
    <label className="my-name">
      <span className="muted small">Your name</span>
      <TextField value={me && me.name !== email ? me.name : null} placeholder="Add your name"
        onSave={(n) => {
          const name = (n ?? '').trim()
          if (!name) return
          const initials = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase()
          if (me) void people.patch(me.id, { name, initials })
          else void people.add({ name, email, initials, kind: 'staff', weekly_hours: 40, availability: 100, active: true })
        }} />
    </label>
  )
}
