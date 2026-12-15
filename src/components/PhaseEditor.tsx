import Modal from './Modal.tsx'
import { DateField, SelectField, TextField } from './fields.tsx'
import type { Phase } from '../lib/types.ts'
import { formatDate } from '../lib/dates.ts'
import { parentChoices, showsSubphases, spanOf, subphasesOf } from '../lib/subphases.ts'

export default function PhaseEditor({ phase, phases, deleteQuestion, onPatch, onDelete, onClose }: {
  phase: Phase
  /** The project's phases (real rows), for "Part of" and its subphases. */
  phases: Phase[]
  /** Asked before deleting: says what goes with the phase. */
  deleteQuestion: string
  onPatch: (changes: Partial<Phase>) => void
  onDelete: () => void
  onClose: () => void
}) {
  const kids = subphasesOf(phases, phase.id)
  const choices = parentChoices(phases, phase)
  const parent = phase.parent_id ? phases.find((p) => p.id === phase.parent_id) : undefined
  const [start, end] = spanOf(phases, phase)
  return (
    <Modal
      onClose={onClose}
      title={<TextField value={phase.name} className="big" onSave={(v) => v && onPatch({ name: v })} />}
      footer={
        <>
          <button className="btn danger" onClick={() => {
            if (window.confirm(kids.length ? `${deleteQuestion} Its subphases stay, as ordinary phases.` : deleteQuestion)) { onDelete(); onClose() }
          }}>Delete phase</button>
          <button className="btn primary" onClick={onClose}>Done</button>
        </>
      }
    >
      {kids.length ? (
        <p className="small">
          Runs <strong>{formatDate(start)}</strong> – <strong>{formatDate(end)}</strong>, from its {kids.length} subphase{kids.length === 1 ? '' : 's'}:{' '}
          {kids.map((k) => k.name).join(', ')}. Change a subphase’s dates to change these; drag this phase on the timeline to move them all.
        </p>
      ) : (
        <div className="modal-grid">
          <label>Start<DateField required value={phase.start_date} onSave={(v) => v && onPatch({ start_date: v })} /></label>
          <label>End<DateField required value={phase.end_date} onSave={(v) => v && onPatch({ end_date: v })} /></label>
        </div>
      )}
      {!kids.length && (choices.length > 0 || parent) && (
        <div className="modal-grid">
          <label>Part of
            <SelectField value={phase.parent_id ?? null} onSave={(v) => onPatch({ parent_id: v })}>
              <option value="">— (an ordinary phase)</option>
              {choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </SelectField>
          </label>
        </div>
      )}
      <div className="modal-checks">
        {kids.length > 0 && (
          <label className="inline-check" title="For everyone on the project, and in the presentation view">
            <input type="checkbox" checked={showsSubphases(phase)} onChange={(e) => onPatch({ show_subphases: e.target.checked })} />
            Show subphases
          </label>
        )}
        <label className="inline-check">
          <input type="checkbox" checked={phase.client_visible} onChange={(e) => onPatch({ client_visible: e.target.checked })} />
          Show in presentation view
        </label>
      </div>
      {kids.length > 0 && (
        <p className="muted small">
          {showsSubphases(phase)
            ? 'Each subphase shows as its own bar. Turn this off to show this phase as one bar holding all of their work, for everyone and in the presentation view.'
            : 'This phase shows as one bar holding all of its subphases’ work, for everyone and in the presentation view.'}
        </p>
      )}
      {parent && <p className="muted small">A subphase of {parent.name}.</p>}
      <p className="muted small">Tip: on the Schedule timeline you can drag a phase to move it with all its tasks.</p>
    </Modal>
  )
}
