import { useLockedBy } from '../lib/live.ts'
import { useEffect, useRef } from 'react'
import { TextField } from './fields.tsx'
import { MilestoneMark, TaskControls } from './TaskChips.tsx'
import { milestoneType, milestoneTypesFor } from '../lib/milestones.ts'
import { useProject } from '../lib/projectContext.ts'
import type { Person, Phase, Task } from '../lib/types.ts'

/**
 * Quick panel for a task clicked in the timeline, calendar or board: the title plus the same
 * click-to-change chips as an Overview row. Changes save as you go; Esc or clicking away closes it.
 */
export default function TaskEditor({
  task, phases, people, onPatch, onDelete, onClose, isNew = false,
}: {
  task: Task
  phases: Phase[]
  people: Person[]
  onPatch: (changes: Partial<Task>) => void
  onDelete: () => void
  onClose: () => void
  /** Just added from the board: Esc cancels the add. */
  isNew?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const { projects } = useProject()

  // Closing saves whatever is still being typed: blur the field first so it commits, then close.
  const finish = useRef(onClose)
  finish.current = () => { const a = document.activeElement as HTMLElement | null; if (a && box.current?.contains(a)) a.blur(); onClose() }

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (isNew) onDelete(); onClose() } }
    const away = (e: MouseEvent) => {
      const t = e.target as HTMLElement
      // Clicking another task re-targets the panel; anything else outside closes it.
      if (!box.current?.contains(t) && !t.closest('[data-drag], .cal-task, .card-task, .trow, .pop-menu, .ctx-menu')) finish.current()
    }
    document.addEventListener('keydown', esc)
    document.addEventListener('mousedown', away)
    return () => { document.removeEventListener('keydown', esc); document.removeEventListener('mousedown', away) }
  }, [onClose, onDelete, isNew])

  const lockedBy = useLockedBy(task.id)
  const phase = phases.find((p) => p.id === task.phase_id)

  return (
    <div className={`quick-panel${lockedBy ? ' locked' : ''}`} ref={box} role="dialog" aria-label="Task" data-lock={lockedBy ? undefined : task.id} tabIndex={-1}>
      {lockedBy && <p className="lock-banner">{lockedBy} is editing this. It opens for editing when they're done.</p>}
      <div className="qp-head">
        {task.is_milestone && <MilestoneMark task={task} onPatch={onPatch} />}
        <TextField rich formatting value={task.title} className="qp-title" autoFocus={isNew} onSave={(v) => v && onPatch({ title: v })}
          onEscape={isNew ? () => { onDelete(); onClose() } : undefined} />
        <button className="icon-btn close" title="Close" onClick={() => finish.current()}>×</button>
      </div>
      <div className="qp-sub muted small">{phase?.name ?? 'No phase'}{task.is_milestone ? ` · ${milestoneType(task.milestone_type, milestoneTypesFor(projects.find((p) => p.id === task.project_id)))?.label ?? 'Untyped'} milestone` : ''}</div>
      <TaskControls task={task} people={people} phases={phases} onPatch={onPatch} onDelete={() => { onDelete(); onClose() }} />
      {/* A plain box, not a <label>: a click in a label is passed on to the first button in it (here, Bold). */}
      <div className="qp-desc" role="group" aria-label="Description"><span>Description</span>
        <TextField multiline formatting value={task.notes ?? null} placeholder="Add a description or note (can show under the task on the timeline)…" onSave={(v) => onPatch({ notes: v })} />
      </div>
      <div className="qp-foot">
        <button className="btn primary" onClick={() => finish.current()}>Done</button>
      </div>
    </div>
  )
}
