import { plainText } from '../lib/richText.ts'
import { Fragment, useCallback, useRef, useState, type CSSProperties } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import BoardView, { type BoardGroup } from '../components/BoardView.tsx'
import CalendarView from '../components/CalendarView.tsx'
import ScheduleChart, { CHART_RIGHT, DEFAULT_BORDER, DEFAULT_LABEL, EXPORT_W, MAX_BORDER, MIN_BORDER, chartX0, clampLabel, drawingWidth, type ChartMode, type ChartSeam, type ChartSpot } from '../components/ScheduleChart.tsx'
import ContextMenu, { type MenuItem } from '../components/ContextMenu.tsx'
import { kindUnder, moveTo } from '../lib/treeEdit.ts'
import { isPresented, presFilter, ruleMatch, rulesOf, togglePresented, type PresentationRules } from '../lib/presentation.ts'
import ViewFilterBar from '../components/ViewFilterBar.tsx'
import { parseFilter, passes, placeOf, presentedRows, PRESENTATION_DEFAULT, visibleByFilter, WORKING_DEFAULT, type ViewFilter } from '../lib/viewFilter.ts'
import { chartColors, useTheme } from '../lib/theme.ts'
import TaskEditor from '../components/TaskEditor.tsx'
import { useNotes } from '../lib/useNotes.tsx'
import PhaseEditor from '../components/PhaseEditor.tsx'
import ProjectTeam from '../components/ProjectTeam.tsx'
import { FIRM_NAME } from '../lib/brand.ts'
import ExportPreview, { renderPng, type ExportPages, type ExportSettings } from '../components/ExportPreview.tsx'
import { brandOnlyProject, clampMargins, EXPORT_BGS, exportColors, paletteOf, pageOf, parseMargins, type ExportBg, type ExportFit, type ExportPage, type ExportRange } from '../lib/exportLook.ts'
import { phaseColors, phaseSlots } from '../lib/colors.ts'
import { addDays, daysBetween, maxDate, minDate, parseISO, shortDate, toISO, today } from '../lib/dates.ts'
import { useProject } from '../lib/projectContext.ts'
import { MILESTONE_TYPES, milestoneTypesFor, type MilestoneType } from '../lib/milestones.ts'
import { BRAND_ROLES, KIND_RANK, type BrandPalette, type BrandRoles, type Phase, type Task } from '../lib/types.ts'
import { removeMany, useRows } from '../lib/data.ts'
import { usePhone } from '../lib/phone.ts'
import AgendaList from '../components/AgendaList.tsx'
import PhoneTimeline from '../components/PhoneTimeline.tsx'
import { deletePhaseQuestion, phaseContents } from '../lib/phaseWork.ts'
import { useProjectPlan } from '../lib/useProjectPlan.ts'
import { displayPhases, rollUp, shownPhaseId, showsSubphases, subphasesOf, topPhases } from '../lib/subphases.ts'
import { mondayOf } from '../lib/workload.ts'
import { asShown, buildTree, movedBy, workGroupOf, type ShownTask } from '../lib/tree.ts'

type View = 'list' | 'timeline' | 'calendar' | 'board'
type Zoom = 'all' | '12' | '6' | '3'

/** The same day n months later (or earlier). */
function addMonths(iso: string, n: number) {
  const d = parseISO(iso)
  return toISO(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate())))
}

/** Where a zoomed timeline starts by default: two weeks before this week. */
const defaultWindowStart = () => addDays(mondayOf(today()), -14)

function useSaved<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try { return (localStorage.getItem(key) as T) || initial } catch { return initial }
  })
  return [v, (next: T) => { setV(next); try { localStorage.setItem(key, next) } catch { /* ignore */ } }]
}

export default function Schedule() {
  const onBoardPage = useLocation().pathname === '/board'
  const navigate = useNavigate()
  const { current: project, patch: patchProject } = useProject()
  // Clicking a milestone type in the timeline legend opens a small box to rename it and change its colour, for this project.
  const [legendEdit, setLegendEdit] = useState<{ type: MilestoneType; x: number; y: number; label: string; color: string } | null>(null)
  const editLegendMilestone = (type: MilestoneType, at: { x: number; y: number }) => {
    if (!project) return
    const m = milestoneTypesFor(project).find((t) => t.value === type)
    if (!m) return
    setLegendEdit({ type, x: at.x, y: at.y, label: m.label, color: m.color })
  }
  const saveLegendEdit = () => {
    if (!legendEdit || !project) return
    const { type, color } = legendEdit
    const label = legendEdit.label.trim()
    const std = MILESTONE_TYPES.find((m) => m.value === type)!
    const own = { ...(project.milestone_types ?? {}) }
    const o: { label?: string; color?: string } = {}
    if (label && label !== std.label) o.label = label
    if (color.toLowerCase() !== std.color.toLowerCase()) o.color = color
    if (o.label || o.color) own[type] = o
    else delete own[type]
    void patchProject(project.id, { milestone_types: own })
    setLegendEdit(null)
  }
  const theme = useTheme()
  const plan = useProjectPlan(project?.id ?? '')
  const { phases, tasks, people } = plan
  const nh = useNotes(project?.id ?? '', people.rows)
  const phone = usePhone()
  const [deskView, setDeskView] = useSaved<View>('archmgmt.scheduleView', 'timeline')
  // Phones open on the list (a timeline is hard to read that narrow); their choice is kept separately.
  const [phoneView, setPhoneView] = useSaved<View>('archmgmt.scheduleViewPhone', 'list')
  const savedView = phone ? phoneView : deskView === 'list' ? 'timeline' : deskView
  const setSavedView = phone ? setPhoneView : setDeskView
  // The Board has its own place in the sidebar (/board); Schedule shows the list, timeline or calendar.
  const view: View = onBoardPage ? 'board' : savedView === 'board' ? 'timeline' : savedView
  const setView = (v: View) => { if (v === 'board') navigate('/board'); else { setSavedView(v); if (onBoardPage) navigate('/schedule') } }
  const [mode, setMode] = useSaved<ChartMode>('archmgmt.chartMode', 'working')
  const [group, setGroup] = useSaved<BoardGroup>('archmgmt.boardGroup', 'status')
  const [zoom, setZoom] = useSaved<Zoom>('archmgmt.timelineZoom', 'all')
  const [winStart, setWinStart] = useState(defaultWindowStart)
  // Working view: notes under task names on the timeline (each person's own choice; the presentation view has its own).
  const [notesStr, setNotesStr] = useSaved<'on' | 'off'>('archmgmt.timelineNotes', 'off')
  // Working view: long task names wrap so they can be read in full (each person's own choice).
  const [wrapStr, setWrapStr] = useSaved<'on' | 'off'>('archmgmt.timelineWrap', 'off')
  // The working view's filters (each person's own); the presentation view's are saved on the project.
  const [filterStr, setFilterStr] = useSaved<string>('archmgmt.viewFilter', '')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [newTaskId, setNewTaskId] = useState<string | null>(null)
  const [phaseEdit, setPhaseEdit] = useState<string | null>(null)
  // Timeline folding by hand: ids (phases as "phase:<id>") opened (true) or closed (false) with the little arrows.
  // Choosing a detail level starts again from that level. Kept for this project until switching projects.
  const [folds, setFolds] = useState<{ pid: string; open: Record<string, boolean> }>({ pid: '', open: {} })
  const [seam, setSeam] = useState<ChartSeam | null>(null)
  const [spot, setSpot] = useState<(Omit<ChartSpot, 'phase'> & { phase: Phase | null }) | null>(null)
  // The hidden export drawings: one per printed page (one, unless split into pages at the zoom), plus the long strip
  // the split-into-pages preview and PNG are made from.
  const exportSvgs = useRef<(SVGSVGElement | null)[]>([])
  const stripSvg = useRef<SVGSVGElement | null>(null)
  // What the preview shows: the long strip when split into pages, otherwise the one export chart.
  const [saving, setSaving] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const brandPalettes = useRows<BrandPalette>('brand_palettes')
  const [setup, setSetup] = useSaved<'on' | 'off'>('archmgmt.presSetup', 'off')
  // The last thing added here, so we can say so when the current filters hide it.
  const [justAdded, setJustAdded] = useState<string | null>(null)
  const [dayMarks, setDayMarks] = useSaved<'on' | 'off'>('archmgmt.dayMarks', 'on')
  // The dashed Today line, on the timeline and in exports (each person's own choice).
  const [todayStr, setTodayStr] = useSaved<'on' | 'off'>('archmgmt.todayLine', 'on')
  const [xBg, setXBg] = useSaved<ExportBg>('archmgmt.exportBg', 'white')
  const [xPage, setXPage] = useSaved<ExportPage>('archmgmt.exportPage', 'letter')
  const [xFit, setXFit] = useSaved<ExportFit>('archmgmt.exportFit', 'fit')
  const [xRange, setXRange] = useSaved<ExportRange>('archmgmt.exportRange', 'all')
  // Page margins (inches), set by dragging them in the export preview.
  const [xMarginsStr, setXMarginsStr] = useSaved<string>('archmgmt.exportMargins', '')
  const xMargins = clampMargins(parseMargins(xMarginsStr), pageOf(xPage))
  // The blank border round the exported chart (chart units), for small trims to fit a row on a page.
  const [xBorderStr, setXBorderStr] = useSaved<string>('archmgmt.exportBorder', String(DEFAULT_BORDER))
  const xBorder = Math.max(MIN_BORDER, Math.min(MAX_BORDER, Number(xBorderStr) || DEFAULT_BORDER))
  // Continuing onto more pages: one page's height in chart units, so no row is split between pages.
  const xPageH = xFit === 'width'
    ? ((pageOf(xPage).h - xMargins.t - xMargins.b) / (pageOf(xPage).w - xMargins.l - xMargins.r)) * drawingWidth(EXPORT_W, xBorder)
    : undefined
  const stripping = xRange === 'pages' && zoom !== 'all'
  const previewDrawing = useCallback(() => (stripping ? stripSvg.current : exportSvgs.current[0] ?? null), [stripping])
  const xSettings: ExportSettings = { bg: xBg, page: xPage, fit: xFit, range: xRange, margins: xMargins }
  const setXSettings = (s: ExportSettings) => { setXBg(s.bg); setXPage(s.page); setXFit(s.fit); setXRange(s.range); setXMarginsStr(JSON.stringify(s.margins)) }
  // The names column's width on the timeline and in exports, kept for each project (drag the line beside the names).
  const namesKey = `archmgmt.namesWidth.${project?.id ?? ''}`
  const [namesWs, setNamesWs] = useState<Record<string, number>>({})
  const namesW = namesWs[namesKey] ?? (() => {
    try { const v = Number(localStorage.getItem(namesKey)); return v > 0 ? v : DEFAULT_LABEL } catch { return DEFAULT_LABEL }
  })()
  const setNamesW = (w: number) => {
    const v = clampLabel(w)
    setNamesWs((m) => ({ ...m, [namesKey]: v }))
    try { if (v === DEFAULT_LABEL) localStorage.removeItem(namesKey); else localStorage.setItem(namesKey, String(v)) } catch { /* ignore */ }
  }
  // The on-screen timeline draws at the card's real width, so text stays normal size on wide screens.
  const [chartW, setChartW] = useState<number | undefined>(undefined)
  const [stickyH, setStickyH] = useState(0)
  const stickyBox = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setStickyH(Math.round(e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const chartBox = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const ro = new ResizeObserver(([e]) => setChartW(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  if (!project) return <p>No project chosen. <Link to="/">See all projects</Link></p>

  const editing = tasks.rows.find((t) => t.id === editingId) ?? null

  // What each view shows, by the filters. Parents carry their children's dates.
  const tree = buildTree(tasks.rows)
  const parentOf = (id: string) => tree.byId.get(id)
  const workFilter = parseFilter(filterStr, WORKING_DEFAULT)
  // Subphases: views get the phases as shown (a parent with "Show subphases" off holds its subphases' work), and the
  // rows they draw are copies moved to that phase. Edits go to the real rows (real()), so nothing is saved by this.
  const shownPhases = displayPhases(phases.rows, tasks.rows)
  // Where adds land: phases as shown, minus parents whose subphases show (their subphases take the work).
  const addPhases = shownPhases.filter((p) => !(p._kids && showsSubphases(p)))
  const real = (t: Task) => tree.byId.get(t.id) ?? t

  // Presentation view: its filters plus hand-picked items, minus hidden ones.
  const rules = rulesOf(project)
  const setRules = (r: PresentationRules) => void patchProject(project.id, { presentation: r })
  const presFilt = presFilter(rules)
  const presented = (t: Task) => isPresented(rules, real(t), parentOf)
  const togglePres = (t: Task) => {
    const c = togglePresented(rules, real(t), parentOf)
    if (c.task) plan.patchTask(real(t), c.task)
    if (c.rules) setRules(c.rules)
  }
  // Working view timeline: the filters, then as the arrows have set each phase and branch (until the filters change).
  const foldOpen = folds.pid === project.id ? folds.open : {}
  const toShownPhase = shownPhaseId(phases.rows)
  const anyWork = workFilter.tasks > 0 || workFilter.sheets || workFilter.specs
  // Zones (General Tasks / Sheets / Project Manual) only when more than one kind of work shows.
  const mixed = [workFilter.tasks > 0, workFilter.sheets, workFilter.specs].filter(Boolean).length > 1
  const phaseOwnOpen = (id: string) => foldOpen[`phase:${id}`] ?? anyWork
  // A subphase is open only while its parent is open too: closing a parent closes everything in it.
  const phaseIsOpen = (id: string): boolean => {
    const parent = phases.rows.find((p) => p.id === id)?.parent_id
    return phaseOwnOpen(id) && (!parent || phaseIsOpen(parent))
  }
  const foldedRows: ShownTask[] = rollUp(phases.rows, visibleByFilter(tree, workFilter, (id) => foldOpen[id],
    (pid) => { const sp = toShownPhase(pid); return sp ? phaseIsOpen(sp) : true })
    .map((v) => ({ ...asShown(tree, v.task, v.depth), _fold: v.fold })))
  // Calendar, board and list: the same filters (the lowest shown row of each branch).
  const shown = visibleByFilter(tree, workFilter)
  const treeRows: ShownTask[] = rollUp(phases.rows, shown.map((v) => asShown(tree, v.task, v.depth)))
  const frontierRows: ShownTask[] = rollUp(phases.rows, shown.filter((v) => v.frontier).map((v) => asShown(tree, v.task, v.depth)))
  const setFold = (key: string, open: boolean) =>
    setFolds({ pid: project.id, open: { ...foldOpen, [key]: open } })
  const fold = {
    phaseOpen: phaseOwnOpen,
    shown: phaseIsOpen,
    togglePhase: (id: string) => setFold(`phase:${id}`, !phaseOwnOpen(id)),
    toggleTask: (t: Task) => setFold(t.id, (t as ShownTask)._fold !== 'open'),
  }
  const chartRows: ShownTask[] = mode === 'presentation'
    ? rollUp(phases.rows, presentedRows(tree, presented).map((v) => asShown(tree, v.task, v.depth)))
    : foldedRows
  /** New filters start the arrows over (hand-set folds last only until the filters change). */
  const setWorkFilter = (f: ViewFilter) => { setFilterStr(JSON.stringify(f)); setFolds({ pid: project.id, open: {} }) }
  const setPresFilter = (f: ViewFilter) => setRules({ ...rules, filter: f })
  /**
   * Reorder phases by dragging their names (dates don't change). A phase moves among its own level: a parent takes
   * its subphases along, and a subphase stays inside its parent. Colours are pinned first so nothing repaints.
   */
  const reorderPhase = (moving0: Phase, target0: Phase, side: 'before' | 'after') => {
    const moving = phases.rows.find((x) => x.id === moving0.id)
    if (!moving) return
    const par = moving.parent_id ? phases.rows.find((x) => x.id === moving.parent_id) : undefined
    const sibs = par ? subphasesOf(phases.rows, par.id) : topPhases(phases.rows)
    let target = sibs.find((x) => x.id === target0.id)
    // A top-level phase dropped beside another parent's subphase: order it by that parent.
    if (!target && !moving.parent_id && target0.parent_id) target = sibs.find((x) => x.id === target0.parent_id)
    if (!target || target.id === moving.id) return
    const order = sibs.filter((x) => x.id !== moving.id)
    order.splice(order.findIndex((x) => x.id === target!.id) + (side === 'after' ? 1 : 0), 0, moving)
    const slots = phaseSlots(phases.rows)
    order.forEach((x, i) => {
      const c: Partial<Phase> = {}
      if (x.sort_order !== i) c.sort_order = i
      if (x.color_slot == null) c.color_slot = slots.get(x.id)
      if (Object.keys(c).length) void phases.patch(x.id, c)
    })
  }
  /** A drag on a shown copy: whole branches move together; plain tasks take the new dates. */
  const moveShown = (t: ShownTask, s: string | null, d: string | null) => {
    if (t._rolled) plan.shiftTask(real(t), movedBy(t, s, d))
    else plan.patchTask(real(t), { start_date: s, due_date: d })
  }
  const patchShown = (t: ShownTask, c: Partial<Task>) => {
    if (t._rolled && ('due_date' in c || 'start_date' in c)) {
      const { start_date, due_date, ...rest } = c
      plan.shiftTask(real(t), movedBy(t, start_date ?? t.start_date, due_date ?? t.due_date))
      if (Object.keys(rest).length) plan.patchTask(real(t), rest)
    } else plan.patchTask(real(t), c)
  }
  const openTask = (t: Task) => { setEditingId(t.id); setNewTaskId(null) }

  // The filters, in a row above the schedule (no menus). Same in both timeline views; each keeps its own settings.
  const presNow = view === 'timeline' && mode === 'presentation' && !phone
  const pickedCount = tasks.rows.filter((t) => t.client_visible && !ruleMatch(rules, t, parentOf)).length
  const hiddenPhaseCount = phases.rows.filter((p) => !p.client_visible).length
  const presNote = presNow ? (
    <>
      {[pickedCount ? `${pickedCount} added by hand` : '', rules.hidden.length ? `${rules.hidden.length} hidden by hand` : '',
        hiddenPhaseCount ? `${hiddenPhaseCount} phase${hiddenPhaseCount === 1 ? '' : 's'} hidden` : ''].filter(Boolean).join(' · ')}
      {rules.hidden.length > 0 && <> <button className="linkbtn" onClick={() => setRules({ ...rules, hidden: [] })}>Unhide all</button></>}
    </>
  ) : null
  const display = view !== 'timeline' || phone ? undefined : presNow ? [
    { label: 'Wrap long names', on: Boolean(rules.wrap), set: (v: boolean) => setRules({ ...rules, wrap: v }), hint: 'Long names wrap onto more lines (presentation view, for everyone on the project, and exports)' },
    { label: 'Task descriptions', on: Boolean(rules.notes), set: (v: boolean) => setRules({ ...rules, notes: v }), hint: 'Each task’s description under its name (presentation view, for everyone, and exports)' },
    { label: 'Shade alternate rows', on: Boolean(rules.stripes), set: (v: boolean) => setRules({ ...rules, stripes: v }), hint: 'Very light shading on every other row (for everyone on the project, and in exports)' },
    { label: 'Today line', on: todayStr === 'on', set: (v: boolean) => setTodayStr(v ? 'on' : 'off'), hint: 'The dashed line marking today, on the timeline and in exports. Just for you.' },
  ] : [
    { label: 'Wrap long names', on: wrapStr === 'on', set: (v: boolean) => setWrapStr(v ? 'on' : 'off'), hint: 'Long task names wrap onto more lines so they can be read in full. Just for you.' },
    { label: 'Task descriptions', on: notesStr === 'on', set: (v: boolean) => setNotesStr(v ? 'on' : 'off'), hint: 'Each task’s description under its name. Just for you.' },
    { label: 'Shade alternate rows', on: Boolean(rules.stripes), set: (v: boolean) => setRules({ ...rules, stripes: v }), hint: 'Very light shading on every other row (for everyone on the project, and in exports)' },
    { label: 'Today line', on: todayStr === 'on', set: (v: boolean) => setTodayStr(v ? 'on' : 'off'), hint: 'The dashed line marking today, on the timeline and in exports. Just for you.' },
  ]
  const filterBar = presNow
    ? <ViewFilterBar filter={presFilt} onChange={setPresFilter} defaults={PRESENTATION_DEFAULT} display={display} note={presNote} />
    : <ViewFilterBar filter={workFilter} onChange={setWorkFilter} defaults={WORKING_DEFAULT} display={display} />

  // A just-added item the current view hides: say why, with a one-click way to show it.
  const hiddenNote = (() => {
    const t = justAdded ? tasks.rows.find((x) => x.id === justAdded) : null
    if (!t) return null
    const showing = view === 'timeline' ? chartRows : frontierRows
    const ph = phases.rows.find((p) => p.id === t.phase_id)
    const inView = showing.some((r) => r.id === t.id) && (!presNow || (presented(t) && (!ph || ph.client_visible)))
    if (inView) return null
    const kindWord = t.is_milestone ? 'milestone' : t.kind === 'sheet' ? 'sheet' : t.kind === 'section' ? 'spec section' : 'task'
    let why = '', fix: (() => void) | null = null, fixLabel = 'Show it'
    if (presNow) { why = 'the presentation view only shows what’s chosen for the client'; fix = () => setMode('working'); fixLabel = 'Switch to working view' }
    else if (!passes(workFilter, t, parentOf)) {
      why = 'the filters above leave it out'
      const pl = placeOf(t, parentOf), st = Math.min(2, pl.stop) as 0 | 1 | 2
      fix = () => setWorkFilter(t.is_milestone ? { ...workFilter, milestones: 'all' }
        : pl.group === 'tasks' ? { ...workFilter, tasks: Math.max(workFilter.tasks, st) as 0 | 1 | 2 }
        : pl.group === 'sheets' ? { ...workFilter, sheets: true, sheetLevel: Math.max(workFilter.sheetLevel, st) as 0 | 1 | 2 }
        : { ...workFilter, specs: true, specLevel: Math.max(workFilter.specLevel, st) as 0 | 1 | 2 })
    }
    else if (view !== 'timeline') { why = 'this view shows the lowest level of each branch'; fix = null }
    else if (Object.keys(foldOpen).length) { why = 'it’s inside something closed with the arrows on the timeline'; fix = () => setFolds({ pid: project.id, open: {} }); fixLabel = 'Open everything' }
    else return null
    return (
      <div className="hidden-note no-print" role="status">
        <span>The {kindWord} “{plainText(t.title)}” was added, but it’s hidden because {why}.</span>
        <span className="grow" />
        {fix && <button className="btn small-btn" onClick={() => { fix!(); }}>{fixLabel}</button>}
        <button className="linkbtn" aria-label="Dismiss" onClick={() => setJustAdded(null)}>×</button>
      </div>
    )
  })()

  const fileBase = `${[project.number, project.name].filter(Boolean).join(' ')} schedule ${today()}`.replace(/[\\/:*?"<>|]/g, '')

  const presentingNow = view === 'timeline' && mode === 'presentation' && !phone
  async function addTask(defaults: Partial<Task>, open = true) {
    const t = today()
    const phase = addPhases.find((p) => p.start_date <= t && t <= p.end_date) ?? addPhases[0]
    const start = mondayOf(t)
    const created = await tasks.add({
      project_id: project!.id, phase_id: phase?.id ?? null, title: 'New task', assignee_id: null,
      start_date: start, due_date: addDays(start, 4), estimated_hours: null, effort: 2, status: 'todo',
      is_milestone: false, client_visible: false, sort_order: tasks.rows.length, ...defaults,
      // Added while looking at the presentation view: it's meant for that view, so it's shown there.
      ...(presentingNow ? { client_visible: true } : {}),
    })
    if (open) { setEditingId(created.id); setNewTaskId(created.id) }
    setJustAdded(created.id)
    return created
  }

  /** Where a new task with no date goes: this week if its phase is under way, otherwise the phase's first week. */
  const defaultStart = (phase: Phase | null) => {
    const t0 = today()
    if (!phase) return mondayOf(t0)
    return phase.start_date <= t0 && t0 <= phase.end_date ? mondayOf(t0) : phase.start_date
  }


  /** The phase a day falls in (or the nearest one), for adding from the calendar. */
  const phaseOn = (d: string): Phase | null => {
    const sorted = [...addPhases].sort((a, b) => a.start_date.localeCompare(b.start_date))
    return sorted.find((p) => p.start_date <= d && d <= p.end_date) ?? sorted.filter((p) => p.start_date <= d).pop() ?? sorted[0] ?? null
  }

  /**
   * Add at a spot: a task (a week long) or a milestone on a date, in a phase, optionally under a sheet or
   * view. With no date it starts this week if the phase is under way, otherwise when the phase starts.
   */
  /** A sheet or Project Manual section for a phase: spans the phase, like ones added in the Overview. */
  function addHead(phase: Phase, kind: 'sheet' | 'section') {
    return addTask({
      phase_id: phase.id, parent_id: null, kind, title: kind === 'sheet' ? 'New sheet' : 'New section',
      sheet_type: kind === 'sheet' ? 'other' : null, is_milestone: false, client_visible: false,
      start_date: phase.start_date, due_date: phase.end_date, effort: 2,
    })
  }

  function addHere(phase: Phase | null, date: string | null, opts: { milestone?: boolean; parent?: Task | null } = {}) {
    const parent = opts.parent ? real(opts.parent) : null
    const kind = parent ? kindUnder(parent, 'task') : 'task'
    return addTask({
      phase_id: parent?.phase_id ?? phase?.id ?? null, parent_id: parent?.id ?? null, kind,
      title: opts.milestone ? 'New milestone' : 'New task',
      is_milestone: Boolean(opts.milestone), client_visible: Boolean(opts.milestone),
      // With no date it still gets a place (this week, or the phase's first week), so it shows on the schedule at once.
      start_date: opts.milestone ? null : (date ?? defaultStart(phase)),
      due_date: opts.milestone ? (date ?? addDays(defaultStart(phase), 4)) : addDays(date ?? defaultStart(phase), 4),
      effort: opts.milestone ? null : 2,
      ...(parent ? { assignee_ids: parent.assignee_ids ?? [], assignee_id: parent.assignee_id } : {}),
    })
  }

  /** Put something just added at a seam: right after / before its neighbour, or inside a sheet or section. */
  function placeNew(created: Task, anchor: Task | null, place: 'before' | 'after' | 'inside') {
    if (!anchor) return
    const rows = [...tasks.rows.filter((x) => x.id !== created.id), created]
    const c = moveTo(buildTree(rows), created, real(anchor), place, created.phase_id)
    if (c.length) plan.patchMany(c)
  }

  /** What the hover "+" between rows can add, given what's above and below it (and which zone it's in). */
  function seamItems(sm: ChartSeam): MenuItem[] {
    const above = sm.above ? real(sm.above) : null
    const below = sm.below ? real(sm.below) : null
    const byId = tree.byId
    // Where a sibling goes: inside `above` when the row below is its first child, else next to the row above
    // (or before the row below, right under a heading).
    const firstChild = above && below && below.parent_id === above.id
    const parent = firstChild ? above : above ? (above.parent_id ? byId.get(above.parent_id) ?? null : null) : below?.parent_id ? byId.get(below.parent_id) ?? null : null
    const anchor: Task | null = firstChild ? below : above ?? below
    const place: 'before' | 'after' = firstChild || !above ? 'before' : 'after'
    const at = <T,>(p: Promise<T & Task>) => void p.then((c) => placeNew(c, anchor, place))
    const items: MenuItem[] = []
    if (parent && (parent.kind === 'sheet' || parent.kind === 'section')) {
      items.push({ label: `Task in “${[parent.sheet_number, plainText(parent.title)].filter(Boolean).join(' ').slice(0, 34)}”`, run: () => at(addHere(sm.phase, null, { parent })) })
    } else if (!parent) {
      const z = sm.zone
      if (!z || z === 'general') {
        items.push({ label: 'Task', run: () => at(addHere(sm.phase, null)) })
        items.push({ label: 'Milestone', run: () => at(addHere(sm.phase, null, { milestone: true })) })
      }
      if (!z || z === 'sheets') items.push({ label: 'Sheet', run: () => at(addHead(sm.phase, 'sheet')) })
      if (!z || z === 'manual') items.push({ label: 'Spec section', run: () => at(addHead(sm.phase, 'section')) })
    }
    // Right under a sheet or section with nothing open beneath it: also offer a task inside it.
    if (above && !firstChild && (above.kind === 'sheet' || above.kind === 'section')) {
      items.push({ label: `Task inside “${[above.sheet_number, plainText(above.title)].filter(Boolean).join(' ').slice(0, 30)}”`, run: () => void addHere(sm.phase, null, { parent: above }) })
    }
    if (!items.length) items.push({ label: 'Task', run: () => at(addHere(sm.phase, null)) })
    return items
  }

  /**
   * The right-click menu: a short list, with "Add" and the less common actions in submenus. What's already on screen
   * isn't repeated here: open or edit a row by clicking its name; move it by dragging its name; dates by dragging bars.
   */
  function spotItems(sp: NonNullable<typeof spot>): MenuItem[] {
    const day = sp.date ? parseISO(sp.date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : null
    const task = sp.task ? real(sp.task) : null
    const short = (t: Task, n = 28) => { const s = plainText(t.title); return s.length > n ? `${s.slice(0, n)}…` : s }
    const holds = task && !task.is_milestone && KIND_RANK[task.kind ?? 'task'] < 2
    const add: MenuItem[] = [
      { label: day ? `Task on ${day}` : 'Task', run: () => void addHere(sp.phase, sp.date) },
      { label: day ? `Milestone on ${day}` : 'Milestone', run: () => void addHere(sp.phase, sp.date, { milestone: true }) },
      ...(holds ? [{ label: `Task inside “${short(task)}”`, run: () => void addHere(sp.phase, sp.date, { parent: task }) }] : []),
      ...(sp.phase ? ['sep' as const,
        { label: 'Sheet', run: () => void addHead(sp.phase!, 'sheet') },
        { label: 'Spec section', run: () => void addHead(sp.phase!, 'section') },
      ] : []),
    ]
    const menu: MenuItem[] = [{ label: sp.phase ? `Add to ${sp.phase.name}` : 'Add', items: add }]
    if (task) {
      // A sheet's own checklist line can be filed under one of that sheet's views.
      const sheet = task.kind === 'item' && task.parent_id ? tree.byId.get(task.parent_id) : undefined
      const views = sheet?.kind === 'sheet' ? (tree.children.get(sheet.id)?.filter((v) => v.kind !== 'item') ?? []) : []
      const notes = nh.forTask(task)
      menu.push(
        { label: task.status === 'done' ? 'Mark not done' : 'Mark done', run: () => plan.patchTask(task, { status: task.status === 'done' ? 'todo' : 'done' }) },
        notes.length
          ? { label: 'Notes', items: [
            { label: `Open latest (${notes.length})`, run: () => { const n = nh.latestFor(task); if (n) nh.open(n.id) } },
            { label: task.is_milestone ? 'New meeting notes' : 'New notes', run: () => void nh.add(task) },
          ] }
          : { label: task.is_milestone ? 'Add meeting notes' : 'Add notes', run: () => void nh.add(task) },
        ...(views.length ? [{ label: 'Move to view', items: views.map((v) => ({ label: short(v, 40), run: () => plan.patchTask(task, { parent_id: v.id }) })) }] : []),
        { label: presented(task) ? 'Hide from presentation' : 'Show in presentation', run: () => togglePres(task) },
        'sep',
        { label: 'Delete', danger: true, run: () => { if (window.confirm(`Delete "${plainText(task.title)}"?`)) void tasks.drop(task.id) } },
      )
    } else if (sp.phase) {
      menu.push(
        { label: sp.phase.client_visible ? 'Hide phase from presentation' : 'Show phase in presentation', run: () => void phases.patch(sp.phase!.id, { client_visible: !sp.phase!.client_visible }) },
      )
    }
    return menu
  }

  /** The schedule as a Gantt spreadsheet (Google Sheets / Excel): the rows the timeline shows, one column per week. */
  async function downloadSheet() {
    if (!project) return
    setSaving(true)
    try {
      const { ganttSheet } = await import('../lib/ganttSheet.ts')
      // The same choices as the export drawing, so the spreadsheet looks like it.
      const blob = await ganttSheet({
        project: xProject,
        firmName: FIRM_NAME,
        mode,
        phases: shownPhases,
        tasks: chartRows,
        presented,
        people: people.rows,
        phaseColor: phaseColors(xProject, phases.rows),
        milestoneTypes: milestoneTypesFor(project),
        colors: xColors,
        notes: mode === 'presentation' ? Boolean(rules.notes) : notesStr === 'on',
        wrap: mode === 'presentation' ? Boolean(rules.wrap) : wrapStr === 'on',
        stripes: rules.stripes,
        todayLine: todayStr === 'on',
        namesW: xNamesW,
        page: xPage,
        margins: xMargins,
      })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${fileBase}.xlsx`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } finally {
      setSaving(false)
    }
  }

  /** The PDF, built here and saved straight to Downloads (no print dialog): the pages the preview shows. */
  async function downloadPdf() {
    const els = exportSvgs.current.slice(0, printWins.length).filter((e): e is SVGSVGElement => Boolean(e))
    if (!els.length) return
    setSaving(true)
    try {
      const { renderPdf } = await import('../lib/exportPdf.ts')
      const blob = await renderPdf(els, xSettings, xColors.bg, xPageH)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${fileBase}.pdf`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } finally {
      setSaving(false)
    }
  }

  async function downloadPng() {
    const el = xRangeOn === 'pages' ? stripSvg.current : exportSvgs.current[0]
    if (!el) return
    setSaving(true)
    try {
      // Split into pages, the PNG is the whole schedule at the zoom as one long image.
      const blob = await renderPng(el, xRangeOn === 'pages' ? { page: xPage, fit: 'width', margins: xMargins } : xSettings, xColors.bg)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${fileBase}.png`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } finally {
      setSaving(false)
    }
  }

  /** Print to PDF with this export's paper size; the page margin is drawn by the print area so the background reaches the edge. */
  function printPdf() {
    const pg = pageOf(xPage)
    const style = document.createElement('style')
    style.textContent = `@page { size: ${pg.w}in ${pg.h}in; margin: 0; }`
    document.head.appendChild(style)
    const done = () => { style.remove(); window.removeEventListener('afterprint', done) }
    window.addEventListener('afterprint', done)
    window.print()
  }

  const months = zoom === 'all' ? 0 : Number(zoom)
  const chartWindow: [string, string] | undefined = months
    ? [winStart, addDays(addMonths(winStart, months), -1)]
    : undefined
  const step = Math.round((months * 30) / 4) // arrows move a quarter of the view
  // The whole project's span, for the scroll bar under a zoomed timeline.
  const allDates = [...phases.rows.flatMap((p) => [p.start_date, p.end_date]), ...tasks.rows.flatMap((t) => [t.start_date, t.due_date])].filter((d): d is string => Boolean(d))
  const spanStart = minDate(allDates), spanEnd = maxDate(allDates)
  const winDays = chartWindow ? daysBetween(chartWindow[0], chartWindow[1]) : 0
  const scrollMax = spanStart && spanEnd ? Math.max(0, daysBetween(spanStart, spanEnd) - winDays + 14) : 0

  // ---- What the export covers ----
  // "On screen" and "per page" only mean something when zoomed in; at Whole project it's the whole schedule.
  const xRangeOn: ExportRange = months ? xRange : 'all'
  const zoomLabel = months ? `${months} months` : ''
  const ticks: 'month' | 'week' | 'day' = months === 3 ? 'day' : months === 6 ? 'week' : 'month'
  // Split into pages: from the first of the month the schedule starts in, one zoom's span per page, until the end.
  const shownDates = (() => {
    const out: string[] = []
    const pres0 = mode === 'presentation'
    const visible = new Set(phases.rows.filter((p) => !pres0 || p.client_visible).map((p) => p.id))
    for (const p of phases.rows) if (visible.has(p.id)) out.push(p.start_date, p.end_date)
    for (const t of chartRows) {
      if (t.phase_id ? !visible.has(t.phase_id) : false) continue
      if (pres0 && !presented(t)) continue
      for (const d of [t.start_date, t.due_date]) if (d) out.push(d)
    }
    return out.sort()
  })()
  const pageWins: [string, string][] = []
  if (months && shownDates.length) {
    const last = shownDates[shownDates.length - 1]
    for (let s0 = shownDates[0].slice(0, 8) + '01'; s0 <= last && pageWins.length < 40; s0 = addMonths(s0, months)) {
      pageWins.push([s0, addDays(addMonths(s0, months), -1)])
    }
  }
  const stripWin: [string, string] | undefined = pageWins.length ? [pageWins[0][0], pageWins[pageWins.length - 1][1]] : undefined
  // The strip is as wide as the pages' timelines laid end to end, so it has the same scale as a page.
  // A wider names column leaves each page less room for its timeline, so the same span is drawn narrower.
  const xNamesW = clampLabel(namesW)
  const X0 = chartX0(xNamesW)
  const stripW = X0 + pageWins.length * (EXPORT_W - X0 - CHART_RIGHT) + CHART_RIGHT
  const xPages: ExportPages | null = stripWin ? {
    count: pageWins.length, span: zoomLabel,
    breaks: pageWins.slice(1).map(([b]) => {
      const total = daysBetween(stripWin[0], stripWin[1]) + 1
      return X0 + (daysBetween(stripWin[0], b) / total) * (stripW - X0 - CHART_RIGHT)
    }),
  } : null
  // What the PDF prints: one chart, or one per page across.
  const printWins: ([string, string] | undefined)[] = xRangeOn === 'pages' && pageWins.length ? pageWins
    : [xRangeOn === 'view' ? chartWindow : undefined]
  const year = (d: string) => d.slice(0, 4)
  const viewDates = chartWindow
    ? `${shortDate(chartWindow[0])}${year(chartWindow[0]) !== year(chartWindow[1]) ? `, ${year(chartWindow[0])}` : ''} – ${shortDate(chartWindow[1])}, ${year(chartWindow[1])}`
    : ''

  // One colour per phase, in phase order (each phase keeps its own colour when phases are reordered).
  const colorOf = phaseColors(project, phases.rows)
  const xColors = exportColors(project, xBg, paletteOf(project, brandPalettes.rows))
  // "Brand palette": phases use the brand colours exactly. Presentation view on screen shows the printed look.
  const xProject = xBg === 'brand' ? brandOnlyProject(project) : project
  const pres = mode === 'presentation'
  // Custom presentation colours, kept on the project so everyone's exports match.
  const custom = project.export_colors ?? {}
  const setCustom = (k: keyof BrandRoles, v: string | null) => {
    const next: BrandRoles = { ...custom }
    if (v) next[k] = v; else delete next[k]
    void patchProject(project.id, { export_colors: next })
  }
  const auto: Record<keyof BrandRoles, string> = { background: xColors.bg, band: xColors.band, accent: xColors.accent, text: xColors.ink }
  const customControls = (
    <span className="custom-colors" title="Custom presentation colours for this project">
      {BRAND_ROLES.map((r) => (
        <label key={r.key} className="cc-pick" title={`${r.label}: ${r.hint}${custom[r.key] ? '' : ' (automatic)'}`}>
          <input type="color" value={custom[r.key] ?? auto[r.key]}
            onChange={(e) => setCustom(r.key, e.target.value)} />
          <span>{r.label}</span>
          {custom[r.key] && <button className="icon-btn" title="Back to automatic" onClick={(e) => { e.preventDefault(); setCustom(r.key, null) }}>×</button>}
        </label>
      ))}
    </span>
  )
  // Views that colour by position get the colours of the phases as shown (in their order).
  const palette = shownPhases.map((p) => colorOf.get(p.id)!)


  return (
    <section className="schedule-page">
      <header className="page-head no-print">
        <div>
          <h1>{onBoardPage ? 'Board' : 'Schedule'}</h1>
          <p className="muted">{project.number ? `${project.number} · ` : ''}{project.name}</p>
        </div>
        <div className="toolbar">
          {plan.canUndo && <button className="btn" onClick={plan.undo} title="Undo the last move (Ctrl+Z)">↶ Undo</button>}
          {/* Board has its own place in the sidebar, so the switch here is just Timeline / Calendar. */}
          {view !== 'board' && (
            <div className="segmented" role="tablist" aria-label="Schedule view">
              {phone && <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>List</button>}
              <button className={view === 'timeline' ? 'on' : ''} onClick={() => setView('timeline')}>Timeline</button>
              <button className={view === 'calendar' ? 'on' : ''} onClick={() => setView('calendar')}>Calendar</button>
            </div>
          )}
        </div>
      </header>

      {view === 'timeline' && phone && (
        <>
          <div className="subbar no-print"><span className="grow" />{filterBar}</div>
          <PhoneTimeline phases={shownPhases} rows={treeRows} people={people.rows} colorOf={colorOf} onOpen={(t) => openTask(real(t))} />
        </>
      )}
      {view === 'timeline' && !phone && (
        <>
          {/* The controls and zoom stay at the top of the window while scrolling the chart (the date header sticks just under them). */}
          <div className="sched-sticky no-print" ref={stickyBox}>
          <div className="subbar no-print">
            <div className="segmented small-seg" aria-label="Timeline style">
              <button className={mode === 'working' ? 'on' : ''} onClick={() => setMode('working')}>Working view</button>
              <button className={mode === 'presentation' ? 'on' : ''} onClick={() => setMode('presentation')}>Presentation view</button>
            </div>
            {mode === 'working' && (
              <label className={`inline-check setup-toggle${setup === 'on' ? ' on' : ''}`} title="Grey out what the presentation view won't show; click phases and tasks to add or remove them">
                <input type="checkbox" checked={setup === 'on'} onChange={(e) => setSetup(e.target.checked ? 'on' : 'off')} />
                Presentation setup
              </label>
            )}
            {mode === 'working' ? (
              <span className="muted small grow">
                {setup === 'on' ? null : `Hover between rows to add; right-click for more. Drag bars to change dates; drag names up or down (or into a row) to rearrange.${months ? ' Drag empty space to move through time.' : ''}`}
              </span>
            ) : <span className="grow" />}
            {mode === 'presentation' && (
              <select className="field boxed small-select" value={xBg} title="Colours for the presentation view, PDF and PNG" aria-label="Presentation colours"
                onChange={(e) => setXBg(e.target.value as ExportBg)}>
                {EXPORT_BGS.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}
            {mode === 'presentation' && xBg === 'custom' && customControls}
            <button className="btn primary" onClick={() => setPreviewing(true)}
              title="PDF or PNG: the whole schedule, what’s on screen, or pages at this zoom; paper, background, preview">Export…</button>
          </div>
          <div className="vf-row no-print">{filterBar}</div>
          <div className="zoombar no-print">
            <span className="muted small">Zoom</span>
            <div className="segmented small-seg" aria-label="Zoom">
              {([['all', 'Whole project'], ['12', '12 months'], ['6', '6 months'], ['3', '3 months']] as [Zoom, string][]).map(([z, label]) => (
                <button key={z} className={zoom === z ? 'on' : ''} onClick={() => setZoom(z)}>{label}</button>
              ))}
            </div>
            {months === 3 && (
              <label className="inline-check" title="A line and weekday letter for every day, with weekends shaded. Off: Mondays only.">
                <input type="checkbox" checked={dayMarks === 'on'} onChange={(e) => setDayMarks(e.target.checked ? 'on' : 'off')} />
                Day marks
              </label>
            )}
            {months > 0 && (
              <div className="toolbar">
                <button className="btn small-btn" onClick={() => setWinStart(addDays(winStart, -step))} title="Earlier">‹</button>
                <button className="btn small-btn" onClick={() => setWinStart(defaultWindowStart())}>Today</button>
                <button className="btn small-btn" onClick={() => setWinStart(addDays(winStart, step))} title="Later">›</button>
              </div>
            )}
            {months > 0 && spanStart && scrollMax > 0 && (
              <div className="chart-scroll">
                <span className="muted small">{shortDate(spanStart)}</span>
                <input type="range" min={-7} max={scrollMax} step={1} aria-label="Scroll the timeline"
                  value={Math.min(scrollMax, Math.max(-7, daysBetween(spanStart, winStart)))}
                  onChange={(e) => setWinStart(addDays(spanStart, Number(e.target.value)))} />
                <span className="muted small">{shortDate(spanEnd)}</span>
              </div>
            )}
          </div>
          {hiddenNote}
          </div>
          {legendEdit && (
            <>
              <div className="legend-edit-scrim" onClick={() => setLegendEdit(null)} />
              <div className="legend-edit" role="dialog" aria-label="Milestone type"
                style={{ left: Math.min(legendEdit.x - 12, window.innerWidth - 300), top: Math.max(8, legendEdit.y - 118) }}
                onKeyDown={(e) => { if (e.key === 'Escape') setLegendEdit(null) }}>
                <div className="pm-label">Milestone type for {project?.name}</div>
                <div className="ms-edit-row">
                  <input type="color" value={legendEdit.color} aria-label="Colour"
                    onChange={(e) => setLegendEdit({ ...legendEdit, color: e.target.value })} />
                  <input className="field boxed" autoFocus value={legendEdit.label} aria-label="Name"
                    onChange={(e) => setLegendEdit({ ...legendEdit, label: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter') saveLegendEdit() }} />
                </div>
                <div className="ms-edit-actions">
                  <button className="btn small" title={`Back to “${MILESTONE_TYPES.find((m) => m.value === legendEdit.type)!.label}” and its standard colour`}
                    onClick={() => { const std = MILESTONE_TYPES.find((m) => m.value === legendEdit.type)!; setLegendEdit({ ...legendEdit, label: std.label, color: std.color }) }}>Standard</button>
                  <span className="spacer" />
                  <button className="btn small" onClick={() => setLegendEdit(null)}>Cancel</button>
                  <button className="btn small primary" onClick={saveLegendEdit}>Save</button>
                </div>
              </div>
            </>
          )}
          <div className={`card chart-card no-print${phone ? ' phone-scroll' : ''}`} ref={phone ? undefined : chartBox}>
            <div ref={phone ? chartBox : undefined} style={phone ? { width: 980 } : undefined}>
            <ScheduleChart project={pres ? xProject : project} phases={shownPhases} phaseColorOf={phaseColors(pres ? xProject : project, phases.rows)}
              wrap={pres ? Boolean(rules.wrap) : wrapStr === 'on'} stripes={rules.stripes} fold={pres ? undefined : fold}
              notes={pres ? Boolean(rules.notes) : notesStr === 'on'} tasks={chartRows} people={people.rows} mode={mode} presented={presented}
              onLegendMilestone={pres ? undefined : editLegendMilestone}
              firmName={FIRM_NAME} editable window={chartWindow} dayMarks={dayMarks === 'on'} todayLine={todayStr === 'on'} width={chartW} colors={pres ? xColors : chartColors(theme)} showHeader={false} keepOrder
              onPan={months ? (d) => setWinStart((w) => addDays(w, d)) : undefined}
              onMovePhase={plan.movePhase}
              onMoveTask={(t, s, d) => moveShown(t as ShownTask, s, d)}
              onOpenTask={openTask}
              setup={mode === 'working' && setup === 'on'}
              stickyTop={phone ? undefined : `${stickyH}px`}
              zones={mixed}
              onTogglePresented={(t) => togglePres(t as ShownTask)}
              onTogglePhase={(p) => void phases.patch(p.id, { client_visible: !p.client_visible })}
              onReorder={(t, target, at, pid) => { const c = moveTo(tree, real(t), target ? real(target) : null, at, pid); if (c.length) plan.patchMany(c) }}
              onReorderPhase={reorderPhase}
              onOpenPhase={(p) => setPhaseEdit(p.id)}
              onAddAt={(ph, d) => void addHere(ph, d)}
              onSeam={(sm) => setSeam(sm)}
              onContextAt={(sp) => setSpot(sp)}
              labelW={namesW} onLabelW={setNamesW} />
            </div>
          </div>
        </>
      )}

      {view !== 'timeline' && hiddenNote}
      {view === 'list' && (
        <>
          <div className="subbar no-print"><span className="grow" />{filterBar}</div>
          <AgendaList tasks={rollUp(phases.rows, frontierRows.map(real))} tree={tree} phases={shownPhases} people={people.rows} palette={palette}
            onToggle={(t) => plan.patchTask(t, { status: t.status === 'done' ? 'todo' : 'done' })} onOpen={openTask} />
        </>
      )}
      {view === 'calendar' && (
        <div className="subbar no-print"><span className="grow" />{filterBar}</div>
      )}
      {view === 'calendar' && (
        <div className="card pad no-print">
          <CalendarView phases={shownPhases} tasks={frontierRows} people={people.rows} palette={palette}
            onShiftTask={(t, d) => plan.shiftTask(real(t), d)} onOpenTask={openTask}
            onAddOn={(d) => void addHere(phaseOn(d), d)}
            onContextAt={(sp) => setSpot({ ...sp, phase: sp.task ? phases.rows.find((p) => p.id === sp.task!.phase_id) ?? phaseOn(sp.date) : phaseOn(sp.date) })} />
        </div>
      )}

      {view === 'board' && (
        <>
          <div className="subbar no-print">
            <div className="segmented small-seg" aria-label="Board columns">
              <button className={group === 'status' ? 'on' : ''} onClick={() => setGroup('status')}>By status</button>
              <button className={group === 'phase' ? 'on' : ''} onClick={() => setGroup('phase')}>By phase</button>
              <button className={group === 'week' ? 'on' : ''} onClick={() => setGroup('week')}>By week</button>
              <button className={group === 'person' ? 'on' : ''} onClick={() => setGroup('person')}>By person</button>
            </div>
            <span className="muted small grow">
              {group === 'person'
                ? 'Hand out work: drag a note from Unassigned (or from one person) onto someone.'
                : group === 'week'
                ? 'Pull-plan board: drag a note to another week to move its dates.'
                : `Drag a card to another column to change its ${group}. Click a card to edit it.`}
            </span>
            {filterBar}
          </div>
          <BoardView group={group} phases={shownPhases} tasks={frontierRows} people={people.rows} palette={palette}
            team={project.team ?? []}
            onTeam={(team) => void patchProject(project.id, { team })}
            groupOf={mixed ? (t) => workGroupOf(tree, real(t)) : undefined}
            teamBar={<><span className="team-label">Project team</span><ProjectTeam project={project} people={people.rows} compact onChange={(team) => void patchProject(project.id, { team })} /></>}
            onPatch={(t, c) => patchShown(t as ShownTask, c)} onOpenTask={openTask} onAdd={addTask} />
        </>
      )}

      {/* What PDF and PNG exports use: the timeline, not editable, in the chosen view. */}
      {/* One printed page per chart (several when split into pages at the zoom); each repeats the title and names. */}
      <div className={`print-area export-only sched-export${xFit === 'fit' ? ' fit' : ''}`} aria-hidden="true"
        style={{ '--pbg': xColors.bg, '--ph': `${pageOf(xPage).h}in`, '--pm': `${xMargins.t}in ${xMargins.r}in ${xMargins.b}in ${xMargins.l}in` } as CSSProperties}>
        {printWins.map((win, i) => {
          const chart = (
            <ScheduleChart project={xProject} phases={shownPhases} phaseColorOf={phaseColors(xProject, phases.rows)} wrap={mode === 'presentation' ? Boolean(rules.wrap) : wrapStr === 'on'} stripes={rules.stripes} notes={mode === 'presentation' ? Boolean(rules.notes) : notesStr === 'on'} tasks={chartRows} people={people.rows} mode={mode} presented={presented}
              firmName={FIRM_NAME} svgRef={(el) => { exportSvgs.current[i] = el }} keepOrder colors={xColors} labelW={xNamesW} border={xBorder} pageH={xPageH} sliced={Boolean(xPageH)}
              window={win} dayMarks={dayMarks === 'on'} todayLine={todayStr === 'on'} ticks={xRangeOn === 'pages' ? ticks : undefined}
              pageLabel={printWins.length > 1 ? `Page ${i + 1} of ${printWins.length}` : undefined} />
          )
          // Continuing onto more pages, the chart prints as its own pages (cut between rows); otherwise one page.
          return xPageH
            ? <Fragment key={win ? win[0] : 'all'}>{chart}</Fragment>
            : <div key={win ? win[0] : 'all'} className="xp-print-page">{chart}</div>
        })}
      </div>
      {/* The whole schedule at the zoom as one long drawing: the split-into-pages preview and PNG. Never printed. */}
      {xRangeOn === 'pages' && stripWin && (
        <div className="export-strip" aria-hidden="true">
          <ScheduleChart project={xProject} phases={shownPhases} phaseColorOf={phaseColors(xProject, phases.rows)} wrap={mode === 'presentation' ? Boolean(rules.wrap) : wrapStr === 'on'} stripes={rules.stripes} notes={mode === 'presentation' ? Boolean(rules.notes) : notesStr === 'on'} tasks={chartRows} people={people.rows} mode={mode} presented={presented}
            firmName={FIRM_NAME} svgRef={(el) => { stripSvg.current = el }} keepOrder colors={xColors} window={stripWin} width={stripW} labelW={xNamesW} border={xBorder} pageH={xPageH}
            dayMarks={dayMarks === 'on'} todayLine={todayStr === 'on'} ticks={ticks} />
        </div>
      )}
      {previewing && (
        <ExportPreview drawing={previewDrawing} settings={xSettings} zoom={months ? { label: zoomLabel, dates: viewDates } : null} pages={xPages}
          customControls={xBg === 'custom' ? customControls : undefined} onSettings={setXSettings}
          todayLine={todayStr === 'on'} onTodayLine={(v) => setTodayStr(v ? 'on' : 'off')}
          namesW={xNamesW} onNamesW={setNamesW} border={xBorder} onBorder={(b) => setXBorderStr(String(b))} wrapped={mode === 'presentation' ? Boolean(rules.wrap) : wrapStr === 'on'} bgColor={xColors.bg} saving={saving}
          onClose={() => setPreviewing(false)} onPng={() => void downloadPng()} onSheet={() => void downloadSheet()} onPdf={() => void downloadPdf()} onPrint={() => { setPreviewing(false); setTimeout(printPdf, 50) }} />
      )}

      {phaseEdit && (() => {
        const ph = phases.rows.find((x) => x.id === phaseEdit)
        return ph ? (
          <PhaseEditor phase={ph} phases={phases.rows} deleteQuestion={deletePhaseQuestion(ph.name, tasks.rows, ph.id)}
            onPatch={(c) => void phases.patch(ph.id, c)} onDelete={() => {
              const c = phaseContents(tasks.rows, ph.id)
              void removeMany('tasks', [...c.sheets, ...c.sections, ...c.tasks, ...c.milestones].map((t) => t.id))
                .then(() => phases.drop(ph.id)).then(() => tasks.reload())
            }}
            onClose={() => setPhaseEdit(null)} />
        ) : null
      })()}
      {nh.editor}
      {spot && <ContextMenu x={spot.clientX} y={spot.clientY} items={spotItems(spot)} onClose={() => setSpot(null)} />}
      {seam && <ContextMenu x={seam.clientX} y={seam.clientY + 8} items={seamItems(seam)} onClose={() => setSeam(null)} />}

      {editing && (
        <TaskEditor task={editing} phases={phases.rows} people={people.rows}
          onPatch={(c) => { plan.patchTask(editing, c, false); setNewTaskId(null) }}
          onDelete={() => void tasks.drop(editing.id)}
          isNew={editing.id === newTaskId}
          onClose={() => { setEditingId(null); setNewTaskId(null) }} />
      )}
    </section>
  )
}
