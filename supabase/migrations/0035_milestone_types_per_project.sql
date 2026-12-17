-- Milestone types per project (Jacob, 12/17/2026). Run on the CAzen database (project keoxhzjfhxkgwavorhgk).
--
-- The five milestone types (owner, internal, coordination, agency, contract) stay the same everywhere; a project can
-- give them its own names and colours, e.g. Levi Landing: Owner -> "Levi", Agency / permit -> "City",
-- Bid / construction -> "Grant deliverable". Shape: { "<type>": { "label": "...", "color": "#rrggbb" } }, only the
-- types and fields that differ from the standard ones. Renamed from a milestone's type menu; recoloured by clicking
-- the timeline legend. Add-only: empty means the standard names and colours.

alter table projects add column if not exists milestone_types jsonb not null default '{}'::jsonb;
