import type { ReactNode } from 'react'
import { MILESTONE_TYPES, milestoneTypesFor, type MilestoneType } from '../lib/milestones.ts'
import { useProject } from '../lib/projectContext.ts'
import { SHEET_STOPS, SPEC_STOPS, TASK_STOPS, sameFilter, type Stop, type ViewFilter } from '../lib/viewFilter.ts'

/** A three-stop slider: click a stop (or use the arrow keys). */
function StopSlider({ stops, value, onChange, label, off }: {
  stops: readonly string[]; value: Stop; onChange: (v: Stop) => void; label: string; off?: boolean
}) {
  return (
    <div className={`vf-slider${off ? ' off' : ''}`} role="slider" aria-label={label} aria-valuemin={0} aria-valuemax={2} aria-valuenow={value}
      aria-valuetext={stops[value]} tabIndex={off ? -1 : 0}
      onKeyDown={(e) => {
        if (off) return
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); onChange(Math.min(2, value + 1) as Stop) }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); onChange(Math.max(0, value - 1) as Stop) }
      }}>
      <span className="vf-track"><span className="vf-fill" style={{ width: `${value * 50}%` }} /></span>
      {stops.map((s, i) => (
        <button key={s} type="button" tabIndex={-1} className={`vf-stop${i === value ? ' on' : ''}${i < value ? ' past' : ''}`}
          style={{ left: `calc(22px + (100% - 44px) * ${i / 2})` }} onClick={() => !off && onChange(i as Stop)} title={s}>
          <span className="vf-dot" />
          <span className="vf-name">{s}</span>
        </button>
      ))}
    </div>
  )
}

/**
 * What the schedule shows, as filters in a row (no menus): general work by slider, sheets and specs each switched on
 * with their own slider, milestones by type, and (on the timeline) how rows look. The same in both views; each view
 * keeps its own settings.
 */
export default function ViewFilterBar({ filter, onChange, defaults, display, note }: {
  filter: ViewFilter
  onChange: (f: ViewFilter) => void
  /** This view's starting filters (for "Reset"). */
  defaults: ViewFilter
  /** Timeline only: the row-look checkboxes. */
  display?: { label: string; on: boolean; set: (on: boolean) => void; hint: string }[]
  note?: ReactNode
}) {
  const set = (c: Partial<ViewFilter>) => onChange({ ...filter, ...c })
  const msTypes = milestoneTypesFor(useProject().current)
  const ms = filter.milestones
  const msOn = ms !== 'none' && !(Array.isArray(ms) && ms.length === 0)
  const typeOn = (t: MilestoneType) => ms === 'all' || (Array.isArray(ms) && ms.includes(t))
  const toggleType = (t: MilestoneType) => {
    const cur = ms === 'all' ? MILESTONE_TYPES.map((m) => m.value) : ms === 'none' ? [] : ms
    const next = cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]
    set({ milestones: next.length === MILESTONE_TYPES.length ? 'all' : next.length ? next : 'none' })
  }
  return (
    <div className="vf-bar no-print">
      <div className="vf-group">
        <span className="vf-label" title="General work: phases only, their tasks, or tasks and their subtasks">Work</span>
        <StopSlider label="General work" stops={TASK_STOPS} value={filter.tasks} onChange={(v) => set({ tasks: v })} />
      </div>
      <div className="vf-group">
        <label className="vf-check" title="Drawing sheets, their views, and the tasks in each view">
          <input type="checkbox" checked={filter.sheets} onChange={(e) => set({ sheets: e.target.checked })} />Sheets
        </label>
        {filter.sheets && <StopSlider label="Sheets" stops={SHEET_STOPS} value={filter.sheetLevel} onChange={(v) => set({ sheetLevel: v })} />}
      </div>
      <div className="vf-group">
        <label className="vf-check" title="Project Manual spec sections and the work in them">
          <input type="checkbox" checked={filter.specs} onChange={(e) => set({ specs: e.target.checked })} />Specs
        </label>
        {filter.specs && <StopSlider label="Specs" stops={SPEC_STOPS} value={filter.specLevel} onChange={(v) => set({ specLevel: v })} />}
      </div>
      <div className="vf-group">
        <label className="vf-check" title="Milestones (click the coloured diamonds to choose types)">
          <input type="checkbox" checked={msOn} onChange={(e) => set({ milestones: e.target.checked ? 'all' : 'none' })} />Milestones
        </label>
        {msOn && (
          <span className="vf-types">
            {msTypes.map((m) => (
              <button key={m.value} type="button" className={`vf-type${typeOn(m.value) ? ' on' : ''}`} title={`${m.label}: ${m.hint}`}
                aria-pressed={typeOn(m.value)} onClick={() => toggleType(m.value)}>
                <span className="diamond" style={{ background: m.color }} />
              </button>
            ))}
          </span>
        )}
      </div>
      {display && display.length > 0 && (
        <div className="vf-group vf-display">
          {display.map((d) => (
            <label key={d.label} className="vf-check" title={d.hint}>
              <input type="checkbox" checked={d.on} onChange={(e) => d.set(e.target.checked)} />{d.label}
            </label>
          ))}
        </div>
      )}
      {!sameFilter(filter, defaults) && <button type="button" className="linkbtn vf-reset" onClick={() => onChange(defaults)}>Reset</button>}
      {note && <span className="muted small vf-note">{note}</span>}
    </div>
  )
}
