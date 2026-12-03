import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  amIAdmin, invite, listFirmPeople, listProjectPeople, myFirm, removeFromFirm, removeFromProject,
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
 * yourself; no email is sent by the app. Who sees a project is set on its Overview (ProjectPeople, below).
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
  const [denied, setDenied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [team, setTeam] = useState<'staff' | 'consultant' | 'none'>('staff')
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState<{ email: string; url: string | null; note: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const people = useRows<Person>('people')
  const { projects: allProjects } = useProject()
  const personFor = (e: string) => people.rows.find((p) => (p.email ?? '').toLowerCase() === e.toLowerCase())

  const load = useCallback(async () => {
    try {
      const f = await myFirm()
      setFirm(f)
      if (!f || !(await amIAdmin())) { setDenied(true); return }
      setRows(await listFirmPeople(f.id))
      setDenied(false)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [])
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
      const r = await invite(firm.id, target, [])
      setLink({
        email: target, url: r.link,
        note: r.link
          ? (r.invited ? `This link creates ${who}’s account and lets them choose a password. The same sign-in works in CAzen.` : `${who} has an account but hasn’t signed in yet; this is a fresh link for them.`)
          : `${who} already signs in (the same account as CAzen), so there is no link to send. They were added to the firm.`,
      })
      setEmail(''); setName('')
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
        <p className="muted">Firm admins add people to the firm. Who sees a project is set on that project’s Overview, under People; you can add someone to any project you are on.</p>
      </div>
    )
  }

  const admin = (u: FirmPerson) => u.role === 'owner' || u.role === 'admin'
  return (
    <div className="card pad access">
      <h2>Who Has Access</h2>
      <p className="muted">
        Sign-ins are shared with CAzen: one account opens both apps. Adding someone new gives you a one-time link to send them yourself
        (Teams, email, text); the app doesn’t send anything. Who sees a project is set on that project’s Overview, under People. Firm
        admins see every project.
      </p>

      <form className="access-add" onSubmit={add}>
        <input className="field boxed" type="email" required placeholder="name@amr-architects.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className="field boxed" placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
        <select className="field boxed" value={team} onChange={(e) => setTeam(e.target.value as typeof team)} title="Also add them to the Team list">
          <option value="staff">Add to Team as staff</option>
          <option value="consultant">Add to Team as consultant</option>
          <option value="none">Sign-in only (not on Team)</option>
        </select>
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
          <tr><th style={{ width: 190 }}>Name</th><th>Email</th><th style={{ width: 160 }}>On Team</th><th style={{ width: 200 }}>Activity</th><th style={{ width: 170 }} /></tr>
        </thead>
        <tbody>
          {(rows ?? []).map((u) => {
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
          {rows === null && !error && <tr><td colSpan={5} className="empty small">Loading…</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

/**
 * The People row on a project's Overview: who can open the project, in archMGMT and in CAzen.
 * Anyone on the project can add someone; taking someone off is for firm admins. Firm admins pick
 * from the firm's people; everyone else adds by email (the firm's list is for admins to see).
 */
export function ProjectPeople({ project, people }: { project: Project; people: Person[] }) {
  const [rows, setRows] = useState<ProjectPerson[] | null>(null)
  const [firm, setFirm] = useState<{ id: string; name: string } | null>(null)
  const [firmPeople, setFirmPeople] = useState<FirmPerson[] | null>(null) // admins only
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; url: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const admin = firmPeople !== null

  const load = useCallback(async () => {
    try {
      setRows(await listProjectPeople(project.id))
      const f = await myFirm()
      setFirm(f)
      setFirmPeople(f && (await amIAdmin()) ? await listFirmPeople(f.id) : null)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [project.id])
  // oxlint-disable-next-line react/set-state-in-effect -- loading from the server
  useEffect(() => { void load() }, [load])

  const nameOf = (u: { email: string; full_name: string | null }) =>
    people.find((p) => (p.email ?? '').toLowerCase() === u.email.toLowerCase() && p.name !== p.email)?.name ?? u.full_name ?? u.email
  const initials = (n: string) => (n.includes('@') ? n[0] : n.split(/\s+/).map((w) => w[0]).join('').slice(0, 2)).toUpperCase()

  async function add(target: string, close?: () => void) {
    if (!target || !firm) return
    setBusy(true); setError(null); setNote(null)
    try {
      const r = await invite(firm.id, target, [project.id])
      if (r.link) setNote({ url: r.link, text: `${target} has not signed in yet. This one-time link lets them choose a password; send it yourself.` })
      setEmail('')
      close?.()
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  async function takeOff(u: ProjectPerson) {
    if (!window.confirm(`Take ${nameOf(u)} off ${project.name}? They will no longer see it in archMGMT or CAzen.`)) return
    setError(null)
    try { await removeFromProject(project.id, u.user_id); await load() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  const on = new Set((rows ?? []).map((r) => r.user_id))
  // Firm admins see every project already, so they are not offered.
  const others = (firmPeople ?? []).filter((u) => !on.has(u.user_id) && u.role === 'member').sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
  return (
    <div className="project-team project-people">
      {(rows ?? []).map((u) => (
        <span key={u.user_id} className="team-chip" title={u.email}>
          <span className="avatar sm">{initials(nameOf(u))}</span>{nameOf(u)}
          {admin && <button className="icon-btn" title={`Take ${nameOf(u)} off this project`} onClick={() => void takeOff(u)}>×</button>}
        </span>
      ))}
      <Pop title="Let someone open this project" label={<span className="btn ghost small-btn">+ Add person</span>}>
        {(close) => (
          <div className="pm-people project-access">
            {others.length > 0 && <div className="pm-label">In the firm</div>}
            {others.map((u) => (
              <button key={u.user_id} className="pm-item pick" disabled={busy} onClick={() => void add(u.email, close)}>
                <span className="avatar sm">{initials(nameOf(u))}</span>
                <span>{nameOf(u)}{nameOf(u) !== u.email ? <span className="pm-hint">{u.email}</span> : null}</span>
              </button>
            ))}
            <div className="pm-label">{admin ? 'Someone new' : 'By email'}</div>
            <form className="pa-add" onSubmit={(e: FormEvent) => { e.preventDefault(); void add(email.trim().toLowerCase(), close) }}>
              <input className="field boxed" type="email" required placeholder="name@amr-architects.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              <button className="btn primary small-btn" disabled={busy || !email.trim()}>{busy ? '…' : 'Add'}</button>
            </form>
          </div>
        )}
      </Pop>
      <span className="muted small">{rows === null ? '' : rows.length === 0 ? 'Only firm admins see this project so far.' : 'Can open this project here and in CAzen. Firm admins always can.'}</span>
      {note && (
        <div className="sl-box">
          <p className="small">{note.text}</p>
          <div className="sl-row">
            <input className="field boxed" readOnly value={note.url ?? ''} onFocus={(e) => e.target.select()} />
            <button className="btn" type="button" onClick={() => { void navigator.clipboard.writeText(note.url ?? ''); setNote(null) }}>Copy link</button>
          </div>
        </div>
      )}
      {error && <span className="error small">{error}</span>}
    </div>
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
