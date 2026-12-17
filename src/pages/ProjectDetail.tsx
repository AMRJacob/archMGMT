import Rich from '../components/Rich.tsx'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AmountField, SelectField, TextField } from '../components/fields.tsx'
import PersonOptions from '../components/PersonOptions.tsx'
import { MilestoneMark, TaskControls } from '../components/TaskChips.tsx'
import PlanTree, { type PhaseAdd } from '../components/PlanTree.tsx'
import ProjectTeam from '../components/ProjectTeam.tsx'
import { ProjectPeople } from '../components/AccessManager.tsx'
import { BuildingTypeField } from '../components/ProjectDetailsDialog.tsx'
import RowColumnsHeader from '../components/RowColumnsHeader.tsx'
import { useRowLayout } from '../lib/rowColumns.ts'
import ContextMenu, { type MenuItem } from '../components/ContextMenu.tsx'
import PhaseEditor from '../components/PhaseEditor.tsx'
import { usePhone } from '../lib/phone.ts'
import { PhaseClearDialog, PhaseSetupDialog } from '../components/SetupDialogs.tsx'
import { insertMany, removeMany } from '../lib/data.ts'
import { notify } from '../lib/live.ts'
import { deletePhaseQuestion, phaseContents } from '../lib/phaseWork.ts'
import { displayPhases, phaseOrder, shownPhaseId, showsSubphases, spanOf, subphasesOf, topPhases } from '../lib/subphases.ts'
import { buildTree, isWorkLeaf } from '../lib/tree.ts'
import { addDays, daysBetween, formatDate, maxDate, minDate, nextMonday, shortDate, today } from '../lib/dates.ts'
import ColorPicker from '../components/ColorPicker.tsx'
import { phaseColors, phaseSlots, projectAccent, textOn } from '../lib/colors.ts'
import { useProject } from '../lib/projectContext.ts'
import { PROJECT_STATUSES, type Phase, type ProjectStatus, type Task } from '../lib/types.ts'
import { useProjectPlan } from '../lib/useProjectPlan.ts'
import { useAuth } from '../auth/authContext.ts'
import { isAssigned } from '../lib/assignees.ts'
import { useNotes } from '../lib/useNotes.tsx'
import { area, money } from '../lib/amount.ts'
import { isPresented, rulesOf, togglePresented } from '../lib/presentation.ts'

export default function ProjectDetail() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const isNew = params.get('new') === '1'
  const projects = useProject()
  const project = projects.current
  const id = project?.id ?? ''
  const { phases, tasks, people, patchTask, patchMany } = useProjectPlan(id)
  const rowLayout = useRowLayout()
  const nh = useNotes(id, people.rows)
  // "Only mine": the signed-in person's tasks (matched to the Team list by email), with what they sit under and
  // what's under them. Remembered in this browser.
  const { session } = useAuth()
  const myEmail = session?.user.email?.toLowerCase() ?? null
  const me = myEmail ? people.rows.find((p) => (p.email ?? '').toLowerCase() === myEmail) ?? null : null
  const [onlyMine, setOnlyMine] = useState(() => { try { return localStorage.getItem('archmgmt.onlyMine') === '1' } catch { return false } })
  // Rows added while "Only mine" is on stay in view (so you can name them) even though they aren't yours.
  const [addedHere, setAddedHere] = useState<Set<string>>(new Set())
  const toggleMine = (on: boolean) => { setOnlyMine(on); try { localStorage.setItem('archmgmt.onlyMine', on ? '1' : '0') } catch { /* private mode */ } }
  const [openIds, setOpenIds] = useState<Set<string> | null>(null)
  const [newId, setNewId] = useState<string | null>(null)
  const [openFor, setOpenFor] = useState(id)
  const [phaseMenu, setPhaseMenu] = useState<{ x: number; y: number; phase: Phase } | null>(null)
  // An add picked from a phase header's menu; that phase's tree carries it out (opening the phase first).
  const [phaseAdd, setPhaseAdd] = useState<{ phaseId: string; add: PhaseAdd } | null>(null)
  const [editingPhase, setEditingPhase] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [dragPhase, setDragPhase] = useState<string | null>(null)
  const [dropPhase, setDropPhase] = useState<{ id: string; side: 'before' | 'after' } | null>(null)
  const [setupLocal, setSetupLocal] = useState<string | null>(null)
  const [clearing, setClearing] = useState<string | null>(null)
  const phone = usePhone()
  const [showInfo, setShowInfo] = useState(false)
  // ?setup=<phase id> (from the New project dialog) opens that phase's setup.
  const setupId = setupLocal ?? params.get('setup')
  const closeSetup = () => { setSetupLocal(null); if (params.get('setup')) { params.delete('setup'); setParams(params, { replace: true }) } }

  // Every phase in order (each parent followed by its subphases), and the phases as shown: a parent with
  // "Show subphases" off stands for its subphases (their work shows inside it).
  const sortedPhases = useMemo(() => phaseOrder(phases.rows), [phases.rows])
  const shownList = useMemo(() => displayPhases(phases.rows, tasks.rows), [phases.rows, tasks.rows])
  const t = today()
  // Phases can overlap (e.g. a grant process beside design): every phase running today is current. A parent whose
  // subphases show isn't counted itself (its running subphase is).
  const currentPhases = shownList.filter((p) => p.start_date <= t && t <= p.end_date && !(p._kids && showsSubphases(p)))
  const currentIds = new Set(currentPhases.map((p) => p.id))
    ?? shownList.find((p) => p.start_date > t) ?? shownList[shownList.length - 1]

  // ?find=<task id> (from search): open its phase, scroll to it, flash it.
  const findId = params.get('find')
  // Which phases are expanded: the current one by default, reset when switching projects.
  if (openFor !== id) { setOpenFor(id); setOpenIds(null) }
  // (A task in a hidden subphase shows inside its parent, so open the parent.)
  const findPhase = findId ? shownPhaseId(phases.rows)(tasks.rows.find((x) => x.id === findId)?.phase_id ?? null) : null
  const open = new Set([...(openIds ?? currentPhases.map((p) => p.id)), ...(findPhase ? [findPhase] : [])])
  useEffect(() => {
    if (!findId) return
    const t = tasks.rows.find((x) => x.id === findId)
    if (!t) return
    // Keep its phase open once the search link is gone.
    const shownIn = shownPhaseId(phases.rows)(t.phase_id)
    const opened = setTimeout(() => { if (shownIn) setOpenIds(new Set([...open, shownIn])) }, 0)
    // The phase may take a render or two to open: look for the row for up to two seconds.
    const until = Date.now() + 2000
    const timer = setInterval(() => {
      const el = document.querySelector<HTMLElement>(`[data-row="${findId}"]`)
      if (!el && Date.now() < until) return
      clearInterval(timer)
      if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('found'); el.focus({ preventScroll: true }); setTimeout(() => el.classList.remove('found'), 2200) }
      params.delete('find'); setParams(params, { replace: true })
    }, 100)
    return () => { clearTimeout(opened); clearInterval(timer) }
  }, [findId, tasks.rows]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (pid: string) => {
    const next = new Set(open)
    if (next.has(pid)) next.delete(pid)
    else next.add(pid)
    setOpenIds(next)
  }

  const tasksFor = (phaseId: string | null) =>
    tasks.rows
      .filter((x) => x.phase_id === phaseId)
      .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done')
        || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.sort_order - b.sort_order)
  const unphased = tasksFor(null)
  /** A phase's own phase and, when its subphases are hidden, theirs: everything shown inside it. */
  const heldBy = (p: Phase) => [p, ...(showsSubphases(p) ? [] : subphasesOf(phases.rows, p.id))]
  const shownTasksFor = (p: Phase) => heldBy(p).flatMap((x) => tasksFor(x.id))

  if (projects.loading) return <p className="muted">Loading…</p>
  if (!project) return <p>No project chosen. <Link to="/">See all projects</Link></p>

  const staff = people.rows.filter((p) => p.kind === 'staff')
  const tree = buildTree(tasks.rows)
  const mineOn = onlyMine && Boolean(me)
  const viewTree = (() => {
    if (!mineOn || !me) return tree
    const keep = new Set<string>()
    const down = (pid: string) => { for (const c of tree.children.get(pid) ?? []) { keep.add(c.id); down(c.id) } }
    for (const t of tasks.rows) {
      if (!isAssigned(t, me.id) && !addedHere.has(t.id)) continue
      keep.add(t.id); down(t.id)
      let cur = t.parent_id ? tree.byId.get(t.parent_id) : undefined
      for (let n = 0; cur && n < 12; n++) { keep.add(cur.id); cur = cur.parent_id ? tree.byId.get(cur.parent_id) : undefined }
    }
    return buildTree(tasks.rows.filter((t) => keep.has(t.id)))
  })()
  const work = (rows: Task[]) => rows.filter((x) => !x.is_milestone && isWorkLeaf(tree, x))
  const openTaskRows = work(tasks.rows).filter((x) => x.status !== 'done')
  const start = minDate(phases.rows.map((p) => p.start_date))
  const end = maxDate(phases.rows.map((p) => p.end_date))
  const nextMilestone = tasks.rows.filter((x) => x.is_milestone && x.due_date && x.due_date >= t).sort((a, b) => a.due_date!.localeCompare(b.due_date!))[0]

  async function addPhase() {
    const tops = topPhases(phases.rows)
    const last = tops[tops.length - 1]
    const lastEnd = maxDate(phases.rows.map((p) => p.end_date))
    const s = lastEnd ? addDays(lastEnd, 1) : nextMonday()
    const p = await phases.add({ project_id: id, name: 'New phase', sort_order: (last?.sort_order ?? -1) + 1, start_date: s, end_date: addDays(s, 27), client_visible: true, color_slot: nextSlot() })
    setOpenIds(new Set([...open, p.id]))
  }

  async function archiveProject(on: boolean) {
    await projects.patch(id, { archived_at: on ? new Date().toISOString() : null })
  }

  async function deleteProject() {
    if (!window.confirm(`Permanently delete "${project?.name}" with all its phases and tasks? This can't be undone. Download a backup in Settings first if you might need it.`)) return
    try { await projects.drop(id) } catch (e) { notify(e instanceof Error ? e.message : String(e), 'warn'); return }
    navigate('/')
  }

  async function deletePhase(p: Phase, ask = true) {
    if (ask && !window.confirm(deletePhaseQuestion(p.name, tasks.rows, p.id))) return
    const c = phaseContents(tasks.rows, p.id)
    await removeMany('tasks', [...c.sheets, ...c.sections, ...c.tasks, ...c.milestones].map((t) => t.id))
    await phases.drop(p.id)
    void tasks.reload()
  }

  /** The phases a phase is ordered among: ordinary phases, or the other subphases of its parent. */
  const siblingsOf = (p: Phase) => {
    const par = p.parent_id ? phases.rows.find((x) => x.id === p.parent_id) : undefined
    return par ? subphasesOf(phases.rows, par.id) : topPhases(phases.rows)
  }
  /**
   * Reorder phases (Overview, timeline and exports follow this order; dates don't change). A phase moves among
   * its siblings: a parent takes its subphases along, and a subphase stays inside its parent.
   */
  function movePhaseOrder(id: string, targetId: string, side: 'before' | 'after') {
    if (id === targetId) return
    const moving = phases.rows.find((x) => x.id === id)
    if (!moving) return
    const sibs = siblingsOf(moving)
    // Dropped on a subphase of another parent (or a parent's subphase on a top-level phase): order by that
    // subphase's parent instead, when the moving phase is a top-level one.
    let target = sibs.find((x) => x.id === targetId)
    if (!target && !moving.parent_id) {
      const t0 = phases.rows.find((x) => x.id === targetId)
      target = t0?.parent_id ? sibs.find((x) => x.id === t0.parent_id) : undefined
    }
    if (!target || target.id === id) return
    const order = sibs.filter((x) => x.id !== id)
    const at = order.findIndex((x) => x.id === target!.id) + (side === 'after' ? 1 : 0)
    order.splice(at, 0, moving)
    // Pin every phase's colour first, so the new order doesn't repaint them.
    const slots = phaseSlots(phases.rows)
    order.forEach((x, i) => {
      const c: Partial<Phase> = {}
      if (x.sort_order !== i) c.sort_order = i
      if (x.color_slot == null) c.color_slot = slots.get(x.id)
      if (Object.keys(c).length) void phases.patch(x.id, c)
    })
  }

  function phaseItems(p: Phase): MenuItem[] {
    const filled = tasksFor(p.id).length > 0
    const sibs = siblingsOf(p)
    const ask = (what: PhaseAdd['what']) => () => { setOpenIds(new Set([...open, p.id])); setPhaseAdd({ phaseId: p.id, add: { what, n: Date.now() } }) }
    return [
      { label: 'Add general task', run: ask('task') },
      { label: 'Add milestone', run: ask('milestone') },
      { label: 'Add sheet', run: ask('sheet') },
      { label: 'Add sheets by type…', run: ask('plan') },
      { label: 'Add spec section', run: ask('section') },
      'sep',
      { label: filled ? `Add suggested work to ${p.name}…` : `Set up ${p.name}…`, run: () => setSetupLocal(p.id) },
      ...(filled ? [{ label: `Clear ${p.name}…`, run: () => setClearing(p.id) }] : []),
      { label: 'Rename', run: () => { setOpenIds(new Set(open)); setRenaming(p.id) } },
      { label: 'Change dates…', run: () => setEditingPhase(p.id) },
      { label: p.client_visible ? 'Hide from presentation view' : 'Show in presentation view', run: () => void phases.patch(p.id, { client_visible: !p.client_visible }) },
      'sep',
      { label: 'Move up', disabled: sibs[0]?.id === p.id, run: () => { const i = sibs.findIndex((x) => x.id === p.id); if (i > 0) movePhaseOrder(p.id, sibs[i - 1].id, 'before') } },
      { label: 'Move down', disabled: sibs[sibs.length - 1]?.id === p.id, run: () => { const i = sibs.findIndex((x) => x.id === p.id); if (i < sibs.length - 1) movePhaseOrder(p.id, sibs[i + 1].id, 'after') } },
      'sep',
      { label: p.parent_id ? 'Add subphase after' : 'Add phase after', run: () => void addPhaseAfter(p) },
      ...(!p.parent_id ? [{ label: 'Add subphase', run: () => void addSubphase(p) }] : []),
      ...(subphasesOf(phases.rows, p.id).length ? [{ label: showsSubphases(p) ? 'Hide subphases' : 'Show subphases', run: () => void phases.patch(p.id, { show_subphases: !showsSubphases(p) }) }] : []),
      'sep',
      { label: 'Delete phase', danger: true, run: () => void deletePhase(p) },
    ]
  }

  const nextSlot = () => Math.max(-1, ...phaseSlots(phases.rows).values()) + 1

  /** A new phase right after this one, among its siblings (a subphase's goes in the same parent). */
  async function addPhaseAfter(p: Phase) {
    const later = siblingsOf(p).filter((x) => x.sort_order > p.sort_order)
    for (const x of later) void phases.patch(x.id, { sort_order: x.sort_order + 1 })
    const s = addDays(spanOf(phases.rows, p)[1], 1)
    const n = await phases.add({ project_id: id, name: p.parent_id ? 'New subphase' : 'New phase', sort_order: p.sort_order + 1, start_date: s, end_date: addDays(s, 27), client_visible: true, color_slot: nextSlot(), parent_id: p.parent_id ?? null })
    setEditingPhase(n.id)
  }

  /** A new subphase at the end of a phase's subphases (the first one starts with the phase). */
  async function addSubphase(p: Phase) {
    const kids = subphasesOf(phases.rows, p.id)
    const last = kids[kids.length - 1]
    const s = last ? addDays(last.end_date, 1) : p.start_date
    const n = await phases.add({ project_id: id, name: 'New subphase', sort_order: (last?.sort_order ?? -1) + 1, start_date: s, end_date: addDays(s, 27), client_visible: true, color_slot: nextSlot(), parent_id: p.id })
    if (!showsSubphases(p)) void phases.patch(p.id, { show_subphases: true })
    setEditingPhase(n.id)
  }

  const colorOf = phaseColors(project, phases.rows)
  const phaseColor = (p: Phase) => colorOf.get(p.id)!
  const { accent, soft } = projectAccent(project.color)
  const span = start && end ? Math.max(1, daysBetween(start, end) + 1) : 1
  // Lanes for the phase strip: each phase takes the first lane where it doesn't overlap another.
  const stripLanes = (() => {
    const lane = new Map<string, number>()
    const ends: string[] = []
    for (const p of shownList) {
      let l = ends.findIndex((e) => e < p.start_date)
      if (l < 0) { l = ends.length; ends.push('') }
      ends[l] = p.end_date
      lane.set(p.id, l)
    }
    return { lane, count: Math.max(1, ends.length) }
  })()

  /** The saved phase behind a shown copy (a parent's shown dates are its subphases' span). */
  const realPhase = (p: Phase) => phases.rows.find((x) => x.id === p.id) ?? p
  const planTreeFor = (ph: Phase) => (
                  <PlanTree phase={ph} tree={viewTree} emptyNote={mineOn ? 'Nothing assigned to you in this phase.' : undefined} phases={phases.rows} people={people.rows} projectId={id}
                    onPatch={patchTask} onPatchMany={patchMany}
                    presented={(x) => isPresented(rulesOf(project), x)}
                    onAddNote={(x) => void nh.add(x)}
                    noteCount={(x) => nh.forTask(x).length}
                    onOpenNotes={(x) => { const n = nh.latestFor(x); if (n) nh.open(n.id) }}
                    onTogglePresented={(x) => { const c = togglePresented(rulesOf(project), x); if (c.task) patchTask(x, c.task); if (c.rules) void projects.patch(id, { presentation: c.rules }) }}
                    request={phaseAdd?.phaseId === ph.id ? phaseAdd.add : null} onRequestDone={() => setPhaseAdd(null)}
                    onDrop={(tid) => void tasks.drop(tid)}
                    onAdd={async (row) => { const c = await tasks.add(row); if (mineOn) setAddedHere((s) => new Set(s).add(c.id)); return c }}
                    onAddMany={async (rows) => { await insertMany<Task>('tasks', rows); await tasks.reload() }} />
  )

  const taskRow = (x: Task) => (
    <li key={x.id} className={`trow${x.status === 'done' ? ' done' : ''}`}>
      <button className={`tick ${x.status}`} title={x.status === 'done' ? 'Mark not done' : 'Mark done'}
        onClick={() => patchTask(x, { status: x.status === 'done' ? 'todo' : 'done' })}>
        {x.status === 'done' ? '✓' : ''}
      </button>
      {x.is_milestone && <MilestoneMark task={x} />}
      <div className="trow-title">
        <TextField rich value={x.title} autoFocus={x.id === newId} onSave={(v) => { if (v) patchTask(x, { title: v }, false); if (x.id === newId) setNewId(null) }}
          onEscape={x.id === newId ? () => { setNewId(null); void tasks.drop(x.id) } : undefined} />
      </div>
      <TaskControls columnar task={x} people={people.rows} phases={phases.rows}
        onPatch={(c) => patchTask(x, c)} onDelete={() => void tasks.drop(x.id)} />
    </li>
  )

  return (
    <section className="overview" style={{ ['--p-accent' as string]: accent, ['--p-soft' as string]: soft }}>
      <Link to="/" className="back">← All projects</Link>

      {project.archived_at && (
        <div className="archived-banner">
          <span><strong>Archived</strong> on {formatDate(project.archived_at.slice(0, 10))}. It’s hidden from the project list, the switcher and workload; nothing has been deleted.</span>
          <span className="grow" />
          <button className="btn" onClick={() => void archiveProject(false)}>Restore</button>
          <button className="btn danger" onClick={deleteProject}>Delete permanently</button>
        </div>
      )}
      <header className={`project-head card${phone && !showInfo ? ' folded' : ''}`}>
        <div className="project-title">
          <ColorPicker value={project.color} scheme={project.color_scheme ?? null} phases={sortedPhases}
            onChange={(c) => projects.patch(id, c)} />
          <TextField value={project.number} placeholder="Project no." className="mono number"
            onSave={(v) => projects.patch(id, { number: v })} />
          <TextField value={project.name} className="title" autoFocus={isNew}
            onSave={(v) => v && projects.patch(id, { name: v })} />
        </div>
        {phone && (
          <button className="linkbtn info-toggle" onClick={() => setShowInfo(!showInfo)} aria-expanded={showInfo}>
            {showInfo ? 'Hide project details' : `Project details${project.client ? ` · ${project.client}` : ''}`}
          </button>
        )}
        <div className="meta-grid">
          <label>Owner<TextField value={project.client} placeholder="Owner" onSave={(v) => projects.patch(id, { client: v })} /></label>
          <label>Building type<BuildingTypeField value={project.building_type ?? null} onSave={(v) => projects.patch(id, { building_type: v })} /></label>
          <label>Project manager
            <SelectField value={project.pm_id} onSave={(v) => projects.patch(id, { pm_id: v })}>
              <PersonOptions people={staff} includeConsultants={false} />
            </SelectField>
          </label>
          <label>Status
            <SelectField<ProjectStatus> value={project.status} onSave={(v) => v && projects.patch(id, { status: v })}>
              {PROJECT_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </SelectField>
          </label>
          <label>Budget
            <AmountField value={project.budget ?? null} placeholder="e.g. 4.25m" format={money}
              onSave={(v) => projects.patch(id, { budget: v })} />
          </label>
          <label>Gross area
            <AmountField value={project.gross_area ?? null} placeholder="e.g. 12,500" format={area}
              onSave={(v) => projects.patch(id, { gross_area: v })} />
          </label>
          <div className="stat" title="Budget divided by gross area"><span>Cost per SF</span>
            {project.budget && project.gross_area ? money(project.budget / project.gross_area, 2) : <span className="muted">Add budget and area</span>}
          </div>
          <div className="stat"><span>Schedule</span>{formatDate(start)} – {formatDate(end)}
            <small className="muted">{openTaskRows.length} open task{openTaskRows.length === 1 ? '' : 's'}</small>
          </div>
        </div>
        <div className="team-row"><span className="team-label">Team</span>
          <ProjectTeam project={project} people={people.rows} onChange={(team) => projects.patch(id, { team })} />
        </div>
        {session && (
          <div className="team-row"><span className="team-label">People</span>
            <ProjectPeople project={project} people={people.rows} />
          </div>
        )}
        <label className="notes">Notes<TextField multiline value={project.notes} placeholder="Scope, contract notes…" onSave={(v) => projects.patch(id, { notes: v })} /></label>
      </header>

      {[projects.error, phases.error, tasks.error].filter(Boolean).map((e) => <p key={e} className="error">{e}</p>)}

      {/* Where the project is: all phases at a glance */}
      {shownList.length > 0 && start && (
        <div className="phase-strip">
          {/* Phases placed by their dates; phases that run at the same time (e.g. a grant process beside design) get their own lane. */}
          <div className="strip-bar" style={{ height: stripLanes.count * 30 + (stripLanes.count - 1) * 4 }}>
            {shownList.map((p) => {
              const left = (daysBetween(start!, p.start_date) / span) * 100
              const width = ((daysBetween(p.start_date, p.end_date) + 1) / span) * 100
              return (
                <button key={p.id} className={`strip-seg${currentIds.has(p.id) ? ' now' : ''}${p.end_date < t ? ' past' : ''}`}
                  style={{ left: `calc(${left}% + 1px)`, width: `calc(${width}% - 2px)`, top: (stripLanes.lane.get(p.id) ?? 0) * 34, background: phaseColor(p), color: textOn(phaseColor(p)) }}
                  title={`${p.name}: ${shortDate(p.start_date)} – ${shortDate(p.end_date)}`}
                  onClick={() => { setOpenIds(new Set([...open, p.id])); document.getElementById(`phase-${p.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>
                  <span>{p.name}</span>
                </button>
              )
            })}
            {t >= start! && end && t <= end && <i className="strip-today" title={`Today, ${formatDate(t)}`} style={{ left: `${((daysBetween(start!, t) + 0.5) / span) * 100}%` }} />}
          </div>
          <div className="strip-foot muted small">
            <span>{currentPhases.length ? <>Now in {currentPhases.map((c, i) => <span key={c.id}>{i ? (i === currentPhases.length - 1 ? ' and ' : ', ') : ''}<strong>{c.name}</strong>{currentPhases.length > 1 ? ` (through ${shortDate(c.end_date)})` : `, through ${formatDate(c.end_date)}`}</span>)}</> : ''}</span>
            {nextMilestone && <span>Next milestone: <strong><Rich text={nextMilestone.title} /></strong>, {formatDate(nextMilestone.due_date)}</span>}
          </div>
        </div>
      )}

      <div className="rows-area" style={rowLayout.span ? ({ '--rows-w': `${rowLayout.span}px` } as CSSProperties) : undefined}>
      <div className="mine-bar">
        <label className={`inline-check${mineOn ? ' on' : ''}`} title={me ? `Show only what's assigned to ${me.name} (and what it sits under)` : 'Link your account to the Team list (Settings → Access → Your name) to use this'}>
          <input type="checkbox" checked={mineOn} disabled={!me} onChange={(e) => toggleMine(e.target.checked)} />
          Only mine{me && mineOn ? <span className="muted"> · {me.name}</span> : null}
        </label>
        {mineOn && me && (() => {
          const extra = tasks.rows.filter((t) => addedHere.has(t.id) && !isAssigned(t, me.id)).length
          return extra > 0 ? (
            <span className="mine-note">
              Also showing {extra} item{extra === 1 ? '' : 's'} you just added that {extra === 1 ? 'isn’t' : 'aren’t'} assigned to you; {extra === 1 ? 'it' : 'they'}’ll be filtered out next time.
              <button className="linkbtn" onClick={() => toggleMine(false)}>Show everything</button>
            </span>
          ) : null
        })()}
      </div>
      <RowColumnsHeader />
      <div className="phase-list">
        {shownList.map((p) => {
          const leaves = work(shownTasksFor(p))
          const done = leaves.filter((x) => x.status === 'done').length
          const openCount = leaves.length - done
          const isOpen = open.has(p.id)
          const isNow = currentIds.has(p.id)
          return (
            <div key={p.id} id={`phase-${p.id}`} style={{ '--pc': phaseColor(p) } as CSSProperties}
              className={`phase-sec${p._sub ? ' sub' : ''}${isOpen ? ' open' : ''}${isNow ? ' now' : ''}${p.end_date < t ? ' past' : ''}${dragPhase === p.id ? ' dragging' : ''}${dropPhase?.id === p.id ? ` drop-${dropPhase.side}` : ''}`}
              onDragOver={(e) => {
                if (!dragPhase || dragPhase === p.id) return
                e.preventDefault()
                const r = e.currentTarget.getBoundingClientRect()
                const side = e.clientY < r.top + Math.min(r.height, 60) / 2 ? 'before' : 'after'
                if (dropPhase?.id !== p.id || dropPhase.side !== side) setDropPhase({ id: p.id, side })
              }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropPhase(null) }}
              onDrop={(e) => {
                e.preventDefault()
                if (dragPhase && dropPhase) movePhaseOrder(dragPhase, dropPhase.id, dropPhase.side)
                setDragPhase(null); setDropPhase(null)
              }}>
              <div className="phase-row" role="button" tabIndex={0} onClick={() => toggle(p.id)} aria-expanded={isOpen}
                draggable={renaming !== p.id} title="Drag to reorder phases"
                onDragStart={(e) => { setDragPhase(p.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.name) }}
                onDragEnd={() => { setDragPhase(null); setDropPhase(null) }}
                onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(p.id) } }}
                onContextMenu={(e) => { e.preventDefault(); setPhaseMenu({ x: e.clientX, y: e.clientY, phase: p }) }}>
                <svg className="chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 3l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                <span className="dot" style={{ background: phaseColor(p) }} />
                {renaming === p.id ? (
                  <span className="phase-title" onClick={(e) => e.stopPropagation()}>
                    <TextField value={p.name} autoFocus className="phase-name-edit"
                      onSave={(v) => { if (v) void phases.patch(p.id, { name: v }); setRenaming(null) }}
                      onEscape={() => setRenaming(null)} />
                  </span>
                ) : (
                  <span className="phase-title" title="Double-click to rename" onDoubleClick={(e) => { e.stopPropagation(); setRenaming(p.id) }}>{p.name}</span>
                )}
                {isNow && <span className="chip">Current</span>}
                {p._kids ? <span className="chip sub-chip" title={showsSubphases(p) ? 'Its subphases show below' : 'Its subphases’ work shows inside it'}>{p._kids} subphase{p._kids === 1 ? '' : 's'}{showsSubphases(p) ? '' : ' · hidden'}</span> : null}
                <span className="phase-sum">
                  <span className="muted">{shortDate(p.start_date)} – {shortDate(p.end_date)}</span>
                  <span className="progress" title={`${done} of ${leaves.length} done`}>
                    <i style={{ width: leaves.length ? `${(done / leaves.length) * 100}%` : 0 }} />
                  </span>
                  <span className="muted sum-text">{leaves.length ? (openCount ? `${openCount} open` : 'All done') : 'Nothing yet'}</span>
                </span>
                <span className="phase-more" role="button" tabIndex={0} title="Phase options" aria-label="Phase options"
                  onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setPhaseMenu({ x: r.right - 220, y: r.bottom + 4, phase: p }) }}>⋯</span>
              </div>
              {isOpen && (
<div className="phase-body" onContextMenu={(e) => {
                  // Right-clicking the phase's empty space (around "Set up", or below the list) gives the phase's add menu.
                  if (e.defaultPrevented || (e.target as HTMLElement).closest('input, textarea')) return
                  e.preventDefault(); setPhaseMenu({ x: e.clientX, y: e.clientY, phase: p })
                }}>
                  {shownTasksFor(p).length === 0 && !p._kids && (
                    <div className="phase-empty">
                      <button className="btn primary" onClick={() => setSetupLocal(p.id)}>Set up {p.name}</button>
                      <span className="muted small">Pick the usual tasks, milestones and sheets for this phase in one go, or add one thing at a time below.</span>
                    </div>
                  )}
                  {planTreeFor(realPhase(p))}
                  {/* Subphases hidden: their work shows here, each under its own heading. */}
                  {!showsSubphases(p) && subphasesOf(phases.rows, p.id).map((k) => (
                    <div key={k.id} className="subphase-part" style={{ '--pc': phaseColor(k) } as CSSProperties}>
                      <div className="subphase-head" onContextMenu={(e) => { e.preventDefault(); setPhaseMenu({ x: e.clientX, y: e.clientY, phase: k }) }}>
                        <span className="dot" style={{ background: phaseColor(k) }} />
                        <span>{k.name}</span>
                        <span className="muted small">{shortDate(k.start_date)} – {shortDate(k.end_date)}</span>
                      </div>
                      {planTreeFor(k)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}

        {unphased.length > 0 && (
          <div className="phase-sec open">
            <div className="phase-row static"><span className="phase-title">No phase</span></div>
            <div className="phase-body"><ul className="tlist">{unphased.filter((x) => !x.parent_id).map(taskRow)}</ul></div>
          </div>
        )}
      </div>
      </div>

      <div className="footer-actions">
        <button className="btn" onClick={addPhase}>+ Add phase</button>
        {project.archived_at
          ? <button className="btn danger" onClick={deleteProject}>Delete permanently</button>
          : <button className="btn" onClick={() => void archiveProject(true)} title="Hide it from lists and workload; everything is kept and it can be restored">Archive project</button>}
      </div>

      {nh.editor}
      {phaseMenu && (
        <ContextMenu x={phaseMenu.x} y={phaseMenu.y} onClose={() => setPhaseMenu(null)} items={phaseItems(phaseMenu.phase)} />
      )}
      {editingPhase && (() => {
        const ph = phases.rows.find((x) => x.id === editingPhase)
        return ph ? (
          <PhaseEditor phase={ph} phases={phases.rows} deleteQuestion={deletePhaseQuestion(ph.name, tasks.rows, ph.id)} onPatch={(c) => void phases.patch(ph.id, c)}
            onDelete={() => void deletePhase(ph, false)} onClose={() => setEditingPhase(null)} />
        ) : null
      })()}
      {clearing && (() => {
        const ph = phases.rows.find((x) => x.id === clearing)
        return ph ? (
          <PhaseClearDialog phase={ph} rows={tasks.rows} onClose={() => setClearing(null)}
            onClear={async (ids) => { await removeMany('tasks', ids); await tasks.reload() }} />
        ) : null
      })()}
      {setupId && (() => {
        const ph = phases.rows.find((x) => x.id === setupId)
        if (!ph) return null
        const taken = new Set(tasks.rows.filter((x) => x.kind === 'sheet' && x.sheet_number).map((x) => x.sheet_number!.toUpperCase()))
        const top = tasks.rows.filter((x) => x.phase_id === ph.id && !x.parent_id)
        return (
          <PhaseSetupDialog phase={ph} phases={phases.rows} rows={tasks.rows} projectId={id} takenNumbers={taken}
            startOrder={top.reduce((m, x) => Math.max(m, x.sort_order), top.length - 1) + 1}
            onCreate={async (rows, { clearIds, links }) => {
              await removeMany('tasks', clearIds)
              await Promise.all(links.map((l) => tasks.patch(l.id, { sheet_link: l.link })))
              if (rows.length) await insertMany<Task>('tasks', rows)
              await tasks.reload(); setOpenIds(new Set([...open, ph.id]))
            }}
            onClose={closeSetup} />
        )
      })()}
    </section>
  )
}
