import { plainText } from '../lib/richText.ts'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useProject } from '../lib/projectContext.ts'
import { createPortal } from 'react-dom'
import { shortDate, today } from '../lib/dates.ts'
import { assigneesOf, assignPatch, initialsOf } from '../lib/assignees.ts'
import { MILESTONE_TYPES, milestoneType, milestoneTypesFor, type MilestoneTypeInfo } from '../lib/milestones.ts'
import { useRowLayout, widthOf, type RowColumn } from '../lib/rowColumns.ts'
import { EFFORTS, TASK_STATUSES, type MilestoneStyles, type Person, type Phase, type Task, type TaskStatus } from '../lib/types.ts'
import { phaseOrder } from '../lib/subphases.ts'

/**
 * Click-to-change controls for a task: each piece of a row opens a small menu right where it is.
 * Used in Overview rows and in the quick panel that opens from the timeline, calendar and board.
 */

/**
 * A button that opens a small floating menu under itself. The menu is drawn at the top of the page
 * (fixed to the button's position), so table cells, panels and cards can never clip it.
 */
export function Pop({ label, title, className = '', children, align = 'left' }: {
  label: ReactNode
  title?: string
  className?: string
  children: (close: () => void) => ReactNode
  align?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<CSSProperties>({})

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => {
      const t = e.target as Node
      if (!box.current?.contains(t) && !menu.current?.contains(t)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    const gone = (e: Event) => { if (!menu.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc, true)
    window.addEventListener('scroll', gone, true)
    window.addEventListener('resize', gone)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc, true)
      window.removeEventListener('scroll', gone, true)
      window.removeEventListener('resize', gone)
    }
  }, [open])

  // Place it under the button (or above, when there isn't room), lined up left or right, inside the window.
  useLayoutEffect(() => {
    if (!open || !box.current || !menu.current) return
    const b = box.current.getBoundingClientRect(), m = menu.current.getBoundingClientRect()
    const below = b.bottom + 4 + m.height <= window.innerHeight - 8
    const top = below ? b.bottom + 4 : Math.max(8, b.top - 4 - m.height)
    let left = align === 'right' ? b.right - m.width : b.left
    left = Math.max(8, Math.min(left, window.innerWidth - m.width - 8))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- measured placement must happen before paint
    setPos({ top, left, visibility: 'visible' })
  }, [open, align])

  return (
    <span className={`pop ${className}`} ref={box} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={`chip-btn${open ? ' open' : ''}`} title={title}
        onClick={() => { setPos({ visibility: 'hidden' }); setOpen(!open) }}>{label}</button>
      {open && createPortal(
        <div ref={menu} className={`pop-menu floating ${className}-menu`} role="menu" style={pos}
          onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
          {children(() => setOpen(false))}
        </div>,
        document.body,
      )}
    </span>
  )
}

const STATUS_LABEL: Record<TaskStatus, string> = { todo: 'To do', in_progress: 'In progress', review: 'In review', done: 'Done' }

export function StatusChip({ task, onPatch }: { task: Task; onPatch: (c: Partial<Task>) => void }) {
  return (
    <Pop className="status-pop" title="Status" label={<span className={`st ${task.status}`}>{STATUS_LABEL[task.status]}</span>}>
      {(close) => TASK_STATUSES.map((s) => (
        <button key={s.value} className={`pm-item${task.status === s.value ? ' on' : ''}`} onClick={() => { onPatch({ status: s.value }); close() }}>
          <span className={`st ${s.value}`}>{s.label}</span>
        </button>
      ))}
    </Pop>
  )
}

export function SizeChip({ task, onPatch }: { task: Task; onPatch: (c: Partial<Task>) => void }) {
  if (task.is_milestone) return <span className="chip-spacer" />
  const e = task.effort ?? 2
  return (
    <Pop title={`Size: ${EFFORTS[e - 1].label}`} label={<span className={`effort e${e}`}><i /><i /><i /></span>}>
      {(close) => EFFORTS.map((x) => (
        <button key={x.value} className={`pm-item${e === x.value ? ' on' : ''}`} onClick={() => { onPatch({ effort: x.value }); close() }}>
          <span className={`effort e${x.value}`}><i /><i /><i /></span>
          <span><strong>{x.label}</strong><span className="pm-hint">{x.hint}</span></span>
        </button>
      ))}
    </Pop>
  )
}

export function DateChip({ task, onPatch, locked = false }: { task: Task; onPatch: (c: Partial<Task>) => void; locked?: boolean }) {
  const late = task.due_date && task.due_date < today() && task.status !== 'done'
  const text = task.is_milestone
    ? (task.due_date ? shortDate(task.due_date) : 'Set date')
    : task.start_date && task.due_date ? `${shortDate(task.start_date)} – ${shortDate(task.due_date)}`
      : task.due_date ? `Due ${shortDate(task.due_date)}` : 'Set dates'
  if (locked) {
    return <span className="chip-btn static" title="Dates come from the tasks under it"><span className="date-chip rolled">{text}</span></span>
  }
  return (
    <Pop title="Dates" align="right" label={<span className={`date-chip${late ? ' late' : ''}${task.due_date ? '' : ' empty'}`}>{text}</span>}>
      {() => (
        <div className="pm-dates">
          {!task.is_milestone && (
            <label>Start<input type="date" className="field" value={task.start_date ?? ''}
              onChange={(e) => onPatch({ start_date: e.target.value || null })} /></label>
          )}
          <label>{task.is_milestone ? 'Date' : 'Due'}<input type="date" className="field" value={task.due_date ?? ''}
            onChange={(e) => onPatch({ due_date: e.target.value || null })} /></label>
        </div>
      )}
    </Pop>
  )
}

/** Overlapping avatars for everyone on a task (up to three, then "+n"). */
export function AvatarStack({ people, max = 3 }: { people: Person[]; max?: number }) {
  const shown = people.slice(0, max)
  return (
    <span className="avatar-stack" title={people.map((p) => p.name).join(', ')}>
      {shown.map((p) => <span key={p.id} className="avatar sm">{initialsOf(p)}</span>)}
      {people.length > max && <span className="avatar sm more">+{people.length - max}</span>}
    </span>
  )
}

/** Who's on it: tick as many people as you like; the first ticked is the lead. */
export function AssigneeChip({ task, people, onPatch }: { task: Task; people: Person[]; onPatch: (c: Partial<Task>) => void }) {
  const ids = assigneesOf(task)
  const crew = ids.map((id) => people.find((p) => p.id === id)).filter((p): p is Person => Boolean(p))
  // With a project team, the list is the team (plus anyone already on the task); "Everyone" shows the rest.
  const team = useProject().projects.find((p) => p.id === task.project_id)?.team ?? []
  const [everyone, setEveryone] = useState(false)
  const onTeam = (p: Person) => !team.length || everyone || team.includes(p.id) || ids.includes(p.id)
  const active = people.filter((p) => (p.active || ids.includes(p.id)) && onTeam(p)).sort((a, b) => a.name.localeCompare(b.name))
  const hiddenCount = team.length && !everyone ? people.filter((p) => p.active && !onTeam(p)).length : 0
  const group = (kind: Person['kind']) => active.filter((p) => p.kind === kind)
  const toggle = (id: string) => onPatch(assignPatch(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  return (
    <Pop title={crew.length ? `Assigned to ${crew.map((p) => p.name).join(', ')}` : 'Assign'} align="right"
      label={crew.length ? <AvatarStack people={crew} /> : <span className="avatar sm empty">+</span>}>
      {(close) => (
        <div className="pm-people">
          {(['staff', 'consultant'] as const).map((k) => group(k).length > 0 && (
            <div key={k}>
              <div className="pm-label">{k === 'staff' ? 'Staff' : 'Consultants'}</div>
              {group(k).map((p) => {
                const on = ids.includes(p.id)
                return (
                  <button key={p.id} className={`pm-item pick${on ? ' on' : ''}`} onClick={() => toggle(p.id)} aria-pressed={on}>
                    <span className="pick-box" aria-hidden="true">{on ? '✓' : ''}</span>
                    <span className="avatar sm">{initialsOf(p)}</span>
                    <span>{p.name}{ids[0] === p.id && ids.length > 1 ? <span className="pm-hint">lead</span> : p.company ? <span className="pm-hint">{p.company}</span> : null}</span>
                  </button>
                )
              })}
            </div>
          ))}
          {team.length > 0 && (
            <button className="pm-item muted" onClick={() => setEveryone(!everyone)}>
              {everyone ? 'Only the project team' : `Everyone else (${hiddenCount})…`}
            </button>
          )}
          <div className="pm-sep" />
          <div className="pm-row">
            {ids.length > 0 && <button className="pm-item muted" onClick={() => { onPatch(assignPatch([])); close() }}>Clear</button>}
            <button className="pm-item" onClick={close}>Done</button>
          </div>
        </div>
      )}
    </Pop>
  )
}

export function MoreMenu({ task, phases, onPatch, onDelete }: {
  task: Task; phases: Phase[]; onPatch: (c: Partial<Task>) => void; onDelete: () => void
}) {
  // Each phase followed by its subphases (indented).
  const sorted = phaseOrder(phases)
  return (
    <Pop title="More" align="right" className="more-pop" label={<span className="more-dots">⋯</span>}>
      {(close) => (
        <>
          <label className="pm-item check">
            <input type="checkbox" checked={task.is_milestone}
              onChange={(e) => onPatch(e.target.checked ? { is_milestone: true, start_date: null } : { is_milestone: false, start_date: task.due_date })} />
            Milestone (a single date)
          </label>
          <div className="pm-sep" />
          <div className="pm-label">Phase</div>
          {sorted.map((p) => (
            <button key={p.id} className={`pm-item${task.phase_id === p.id ? ' on' : ''}`} onClick={() => { onPatch({ phase_id: p.id }); close() }}>{p.parent_id && sorted.some((x) => x.id === p.parent_id) ? <span className="pm-sub">{p.name}</span> : p.name}</button>
          ))}
          <div className="pm-sep" />
          <button className="pm-item danger" onClick={() => { if (window.confirm(`Delete "${plainText(task.title)}"?`)) { onDelete(); close() } }}>Delete task</button>
        </>
      )}
    </Pop>
  )
}

/** The milestone types for a task's project (its own names and colours, if it has any). */
function useTypesFor(task: Task) {
  const { projects, patch } = useProject()
  const project = projects.find((p) => p.id === task.project_id) ?? null
  return { project, types: milestoneTypesFor(project), patch }
}

/**
 * The milestone type menu: pick a type, or switch to editing this project's names and colours for the types.
 * Edits are kept for the project (everyone sees them, and exports use them).
 */
function MilestoneTypeMenu({ task, onPatch, close }: { task: Task; onPatch: (c: Partial<Task>) => void; close: () => void }) {
  const { project, types, patch } = useTypesFor(task)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<MilestoneStyles>({})
  const mt = milestoneType(task.milestone_type, types)
  if (editing && project) {
    const valueOf = (m: MilestoneTypeInfo) => ({ label: draft[m.value]?.label ?? m.label, color: draft[m.value]?.color ?? m.color })
    const save = () => {
      // Keep only what differs from the standard name and colour.
      const next: MilestoneStyles = {}
      for (const m of types) {
        const std = MILESTONE_TYPES.find((x) => x.value === m.value)!
        const v = valueOf(m)
        const label = v.label.trim()
        const o: { label?: string; color?: string } = {}
        if (label && label !== std.label) o.label = label
        if (v.color.toLowerCase() !== std.color.toLowerCase()) o.color = v.color
        if (o.label || o.color) next[m.value] = o
      }
      void patch(project.id, { milestone_types: next })
      setEditing(false)
    }
    return (
      <div className="ms-edit">
        <div className="pm-label">Milestone types for {project.name}</div>
        {types.map((m) => {
          const v = valueOf(m)
          return (
            <div key={m.value} className="ms-edit-row">
              <input type="color" value={v.color} aria-label={`${v.label} colour`}
                onChange={(e) => setDraft({ ...draft, [m.value]: { ...draft[m.value], color: e.target.value } })} />
              <input className="field boxed" value={v.label} aria-label={`Name for ${MILESTONE_TYPES.find((x) => x.value === m.value)!.label}`}
                onChange={(e) => setDraft({ ...draft, [m.value]: { ...draft[m.value], label: e.target.value } })}
                onKeyDown={(e) => { if (e.key === 'Enter') save() }} />
            </div>
          )
        })}
        <div className="ms-edit-actions">
          <button className="btn small" onClick={() => { void patch(project.id, { milestone_types: {} }); setDraft({}); setEditing(false) }}
            title="Back to the standard names and colours">Reset</button>
          <span className="spacer" />
          <button className="btn small" onClick={() => { setDraft({}); setEditing(false) }}>Cancel</button>
          <button className="btn small primary" onClick={save}>Save</button>
        </div>
      </div>
    )
  }
  return (
    <>
      <div className="pm-label">Milestone type</div>
      {types.map((m) => (
        <button key={m.value} className={`pm-item${task.milestone_type === m.value ? ' on' : ''}`} onClick={() => { onPatch({ milestone_type: m.value }); close() }}>
          <span className="diamond" style={{ background: m.color }} />
          <span>{m.label}<span className="pm-hint">{m.hint}</span></span>
        </button>
      ))}
      <div className="pm-sep" />
      {mt && <button className="pm-item muted" onClick={() => { onPatch({ milestone_type: null }); close() }}>No type</button>}
      {project && <button className="pm-item muted" onClick={() => setEditing(true)} title="Rename the types and change their colours for this project">Edit names and colours…</button>}
    </>
  )
}

/** A milestone's diamond, coloured by its type. With onPatch it opens a menu to pick the type. */
export function MilestoneMark({ task, onPatch }: { task: Task; onPatch?: (c: Partial<Task>) => void }) {
  const { types } = useTypesFor(task)
  const mt = milestoneType(task.milestone_type, types)
  const mark = <span className="diamond" style={{ background: mt ? mt.color : 'var(--ink)' }} title={mt ? `${mt.label} milestone` : 'Milestone'} />
  if (!onPatch) return mark
  return (
    <Pop className="ms-pop" title={mt ? `${mt.label} milestone: change type` : 'Milestone: set a type'} label={mark}>
      {(close) => <MilestoneTypeMenu task={task} onPatch={onPatch} close={close} />}
    </Pop>
  )
}

/** A milestone's type as a chip (diamond in the type's colour + its name); click to pick or change it. */
export function MilestoneTypeChip({ task, onPatch, compact = false }: { task: Task; onPatch: (c: Partial<Task>) => void; compact?: boolean }) {
  const { types } = useTypesFor(task)
  const mt = milestoneType(task.milestone_type, types)
  return (
    <Pop className="ms-pop" title={mt ? `${mt.label} milestone: change type` : 'Pick the milestone type'}
      label={<span className={`chip ms-chip${mt ? '' : ' unset'}${compact ? ' compact' : ''}`} style={mt ? { '--mc': mt.color } as CSSProperties : undefined}>
        <span className="diamond" style={{ background: mt ? mt.color : 'var(--faint)' }} />{compact ? (mt ? '' : '?') : mt ? mt.label : 'Type…'}
      </span>}>
      {(close) => <MilestoneTypeMenu task={task} onPatch={onPatch} close={close} />}
    </Pop>
  )
}

/** The full set of chips for one task, in reading order. `columnar` lays them out in the Overview's columns. */
export function TaskControls({ task, people, phases, onPatch, onDelete, isParent = false, columnar = false }: {
  task: Task; people: Person[]; phases: Phase[]; onPatch: (c: Partial<Task>) => void; onDelete: () => void
  /** Has scheduled work under it: dates roll up and its size doesn't count. */
  isParent?: boolean
  columnar?: boolean
}) {
  const layout = useRowLayout()
  const chip = (k: RowColumn) => {
    if (k === 'status') return <StatusChip task={task} onPatch={onPatch} />
    // Milestones have no size; their slot holds the milestone type instead.
    if (k === 'size') return task.is_milestone ? <MilestoneTypeChip task={task} onPatch={onPatch} compact={columnar} /> : isParent ? <span className="chip-spacer" /> : <SizeChip task={task} onPatch={onPatch} />
    if (k === 'dates') return <DateChip task={task} onPatch={onPatch} locked={isParent} />
    return <AssigneeChip task={task} people={people} onPatch={onPatch} />
  }
  const keys: RowColumn[] = columnar ? layout.order.filter((k) => !layout.hidden.includes(k)) : ['status', 'size', 'dates', 'people']
  return (
    <span className={`task-controls${columnar ? ' columnar' : ''}`}>
      {keys.map((k) => (
        <span key={k} className={`tc-cell tc-${k}`} style={columnar ? { width: widthOf(layout, k) } : undefined}>{chip(k)}</span>
      ))}
      <MoreMenu task={task} phases={phases} onPatch={onPatch} onDelete={onDelete} />
    </span>
  )
}
