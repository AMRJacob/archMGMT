-- Subphases (Jacob, 12/14/2026). Run on the CAzen database (project keoxhzjfhxkgwavorhgk), like 0031 and 0032.
--
-- A phase can sit inside another phase, one level deep: e.g. Predevelopment holding a grant's Mobilization,
-- Procurement and Site Investigations, beside the usual Schematic Design / DD / CD phases.
--   * parent_id:      the phase this one sits in; empty for an ordinary (top-level) phase.
--                     Deleting the parent makes its subphases ordinary phases again.
--   * show_subphases: on the parent. On, the schedule shows each subphase as its own bar; off, the parent shows
--                     as one bar holding all of its subphases' work. Shared by everyone, and the presentation
--                     (client) view follows it.
-- Add-only: existing phases keep working unchanged.

alter table phases add column if not exists parent_id uuid references phases(id) on delete set null;
alter table phases add column if not exists show_subphases boolean not null default true;
create index if not exists phases_parent_id_idx on phases (parent_id);

-- One level only: a subphase can't hold subphases, a phase can't sit in itself, and both are in the same project.
create or replace function private.check_phase_parent()
returns trigger language plpgsql set search_path = '' as $$
declare par public.phases;
begin
  if new.parent_id is null then return new; end if;
  if new.parent_id = new.id then raise exception 'A phase can''t sit inside itself'; end if;
  select * into par from public.phases where id = new.parent_id;
  if par.project_id is distinct from new.project_id then raise exception 'A subphase must be in the same project as its phase'; end if;
  if par.parent_id is not null then raise exception 'Subphases can''t have subphases of their own'; end if;
  if exists (select 1 from public.phases c where c.parent_id = new.id) then
    raise exception 'This phase has subphases, so it can''t be a subphase itself';
  end if;
  return new;
end $$;

drop trigger if exists check_phase_parent on phases;
create trigger check_phase_parent before insert or update of parent_id on phases
  for each row execute function private.check_phase_parent();
