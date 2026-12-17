import type { MilestoneStyles } from './types.ts'

/**
 * Kinds of milestone, named by whose milestone it is, each with its own colour on the schedule. The legend only lists
 * the kinds in use. A project can rename and recolour them (projects.milestone_types).
 */
export type MilestoneType = 'owner' | 'internal' | 'coordination' | 'agency' | 'contract'

export const MILESTONE_TYPES: { value: MilestoneType; label: string; color: string; hint: string }[] = [
  { value: 'owner', label: 'Owner', color: '#d9480f', hint: 'Owner reviews, approvals and meetings' },
  { value: 'internal', label: 'Architect', color: '#495057', hint: 'Our own deadlines and reviews' },
  { value: 'coordination', label: 'Consultants', color: '#1c7ed6', hint: 'Consultant hand-offs and deadlines' },
  { value: 'agency', label: 'Authorities (AHJ)', color: '#7048e8', hint: 'Code officials, permits and approvals' },
  { value: 'contract', label: 'Contract', color: '#2b8a3e', hint: 'Bids, award, completion dates' },
]

export type MilestoneTypeInfo = (typeof MILESTONE_TYPES)[number]

/**
 * The milestone types as a project shows them: the standard five, with any names and colours the project has given
 * them (projects.milestone_types). Without a project, the standard ones.
 */
export function milestoneTypesFor(project?: { milestone_types?: MilestoneStyles | null } | null): MilestoneTypeInfo[] {
  const own = project?.milestone_types ?? {}
  return MILESTONE_TYPES.map((m) => {
    const o = own[m.value]
    return { ...m, label: o?.label?.trim() || m.label, color: o?.color || m.color }
  })
}

export const milestoneType = (v: string | null | undefined, types: MilestoneTypeInfo[] = MILESTONE_TYPES) =>
  types.find((m) => m.value === v) ?? null
/** Colour for a milestone diamond; untyped milestones keep the plain ink colour. */
export const milestoneColor = (v: string | null | undefined, fallback: string, types: MilestoneTypeInfo[] = MILESTONE_TYPES) =>
  milestoneType(v, types)?.color ?? fallback
