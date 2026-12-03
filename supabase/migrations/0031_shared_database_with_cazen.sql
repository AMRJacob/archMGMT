-- archMGMT moves into CAzen's database (Jacob, 12/3/2026): one database, two apps over it.
--
-- This file is run on the CAZEN database (project keoxhzjfhxkgwavorhgk), not on archMGMT's old one.
-- Migrations 0001–0030 describe the old archMGMT database, which is kept as a read-only fallback.
--
-- What it does, all add-only on the CAzen side:
--   * projects gains archMGMT's columns. Nothing CAzen reads or writes changes.
--   * archMGMT's tables arrive as they were, with access by project (CAzen's rule) instead of
--     "anyone at AMR": project work follows is_member(project_id); the staff list, brand palettes
--     and wishlist follow the firm.
--   * sign-ins are CAzen's. An archMGMT admin is a firm owner or admin.
--
-- Two project columns meant different things in the two apps and so have two names here:
--   archMGMT "status" (pursuit / active / on hold / complete)  →  projects.pm_status
--   archMGMT "client"                                          →  projects.owner_name (CAzen's column)
-- CAzen's own projects.status (active / closed / archived) is untouched.

-- ---------- helpers ----------

create schema if not exists private;
grant usage on schema private to authenticated, service_role;

-- The firm of whoever is signed in. With nobody signed in (the SQL editor, a server job) and
-- exactly one firm in the database, that firm.
create or replace function private.my_firm()
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select fm.firm_id from public.firm_members fm where fm.user_id = (select auth.uid()) order by fm.created_at limit 1),
    (select f.id from public.firms f where (select auth.uid()) is null and (select count(*) from public.firms) = 1))
$$;
revoke all on function private.my_firm() from public, anon;
grant execute on function private.my_firm() to authenticated, service_role;

create or replace function private.touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

-- ---------- people (the firm's staff and consultants, for assigning work) ----------

create table if not exists people (
  id              uuid primary key default gen_random_uuid(),
  auth_user_id    uuid unique references auth.users(id) on delete set null,
  name            text not null,
  initials        text,
  role            text,
  kind            text not null default 'staff' check (kind in ('staff','consultant')),
  company         text,
  discipline      text,
  weekly_hours    numeric not null default 40,
  color           text,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  availability    smallint not null default 100 check (availability >= 0 and availability <= 100),
  email           text,
  updated_at      timestamptz not null default now(),
  updated_by      uuid default auth.uid(),
  firm_id         uuid not null default private.my_firm() references firms(id) on delete cascade
);
create index if not exists people_firm_idx on people (firm_id);

-- ---------- projects: archMGMT's columns on CAzen's table ----------

alter table projects add column if not exists pm_status     text not null default 'active';
alter table projects add column if not exists pm_id         uuid references people(id) on delete set null;
alter table projects add column if not exists color         text;
alter table projects add column if not exists color_scheme  text;
alter table projects add column if not exists start_date    date;
alter table projects add column if not exists end_date      date;
alter table projects add column if not exists notes         text;
alter table projects add column if not exists presentation  jsonb;
alter table projects add column if not exists budget        numeric;
alter table projects add column if not exists gross_area    numeric;
alter table projects add column if not exists building_type text;
alter table projects add column if not exists archived_at   timestamptz;
alter table projects add column if not exists updated_at    timestamptz not null default now();
alter table projects add column if not exists updated_by    uuid default auth.uid();
alter table projects add column if not exists team          uuid[] not null default '{}';
alter table projects add column if not exists export_colors jsonb not null default '{}';
alter table projects add column if not exists revit_models  text[] not null default '{}';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'projects_pm_status_check') then
    alter table projects add constraint projects_pm_status_check
      check (pm_status in ('pursuit','active','on_hold','complete'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'projects_color_scheme_check') then
    alter table projects add constraint projects_color_scheme_check
      check (color_scheme is null or color_scheme in ('balanced','triad','complementary') or color_scheme like 'brand:%');
  end if;
end $$;

-- ---------- project work ----------

create table if not exists phases (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references projects(id) on delete cascade,
  name            text not null,
  sort_order      int not null default 0,
  start_date      date not null,
  end_date        date not null,
  client_visible  boolean not null default true,
  color_slot      int,
  updated_at      timestamptz not null default now(),
  updated_by      uuid default auth.uid(),
  constraint phases_check check (end_date >= start_date)
);
create index if not exists phases_project_id_idx on phases (project_id);

create table if not exists tasks (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references projects(id) on delete cascade,
  phase_id        uuid references phases(id) on delete set null,
  title           text not null,
  assignee_id     uuid references people(id) on delete set null,
  start_date      date,
  due_date        date,
  estimated_hours numeric,
  status          text not null default 'todo' check (status in ('todo','in_progress','review','done')),
  is_milestone    boolean not null default false,
  client_visible  boolean not null default false,
  sort_order      int not null default 0,
  created_at      timestamptz not null default now(),
  effort          smallint default 2 check (effort >= 1 and effort <= 3),
  parent_id       uuid references tasks(id) on delete cascade,
  kind            text not null default 'task' check (kind in ('sheet','section','task','item')),
  sheet_number    text,
  sheet_type      text,
  notes           text,
  assignee_ids    uuid[] not null default '{}',
  milestone_type  text,
  updated_at      timestamptz not null default now(),
  updated_by      uuid default auth.uid(),
  sheet_link      uuid,
  revit_id        text
);
create index if not exists tasks_project_id_idx   on tasks (project_id);
create index if not exists tasks_assignee_id_idx  on tasks (assignee_id);
create index if not exists tasks_parent_id_idx    on tasks (parent_id);
create index if not exists tasks_assignee_ids_idx on tasks using gin (assignee_ids);
create index if not exists tasks_sheet_link_idx   on tasks (sheet_link) where sheet_link is not null;
create index if not exists tasks_revit_id_idx     on tasks (project_id, revit_id) where revit_id is not null;

create table if not exists time_off (
  id              uuid primary key default gen_random_uuid(),
  person_id       uuid not null references people(id) on delete cascade,
  start_date      date not null,
  end_date        date not null,
  note            text,
  constraint time_off_check check (end_date >= start_date)
);
create index if not exists time_off_person_id_idx on time_off (person_id);

-- archMGMT's own meeting notes, as they were. CAzen's notebook (site_visits, kind 'meeting')
-- takes over from these in a later step; until then they are kept working and whole.
create table if not exists meeting_notes (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references projects(id) on delete cascade,
  task_id       uuid references tasks(id) on delete set null,
  meeting_date  date not null default current_date,
  title         text not null default '',
  attendees     text,
  body          text,
  author        text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  attendee_ids  uuid[] not null default '{}',
  meeting_type  text,
  location      text,
  decisions     text,
  actions       jsonb not null default '[]'::jsonb,
  updated_by    uuid default auth.uid()
);
create index if not exists meeting_notes_project_idx on meeting_notes (project_id);
create index if not exists meeting_notes_task_idx    on meeting_notes (task_id);

-- ---------- firm-wide things ----------

create table if not exists brand_palettes (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  colors      text[] not null default '{}',
  notes       text,
  created_at  timestamptz not null default now(),
  roles       jsonb not null default '{}'::jsonb,
  firm_id     uuid not null default private.my_firm() references firms(id) on delete cascade
);

create table if not exists wishlist (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null default 'wish' check (kind in ('wish','problem')),
  title         text not null,
  details       text,
  status        text not null default 'new'
                check (status in ('new','under_review','approved','planned','in_progress','complete','infeasible','duplicate')),
  response      text,
  submitted_by  text,
  sort_order    int not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  priority      smallint check (priority >= 1 and priority <= 4),
  firm_id       uuid not null default private.my_firm() references firms(id) on delete cascade
);

-- When each person last had archMGMT open (Settings → Who has access).
create table if not exists user_activity (
  email         text primary key,
  last_seen_at  timestamptz not null default now()
);

-- ---------- access ----------

alter table people         enable row level security;
alter table phases         enable row level security;
alter table tasks          enable row level security;
alter table time_off       enable row level security;
alter table meeting_notes  enable row level security;
alter table brand_palettes enable row level security;
alter table wishlist       enable row level security;
alter table user_activity  enable row level security;  -- no policies: reached through functions only

drop policy if exists member_rows on phases;
create policy member_rows on phases for all to authenticated
  using (is_member(project_id)) with check (is_member(project_id));
drop policy if exists member_rows on tasks;
create policy member_rows on tasks for all to authenticated
  using (is_member(project_id)) with check (is_member(project_id));
drop policy if exists member_rows on meeting_notes;
create policy member_rows on meeting_notes for all to authenticated
  using (is_member(project_id)) with check (is_member(project_id));

drop policy if exists firm_rows on people;
create policy firm_rows on people for all to authenticated
  using (is_firm_member(firm_id)) with check (is_firm_member(firm_id));
drop policy if exists firm_rows on brand_palettes;
create policy firm_rows on brand_palettes for all to authenticated
  using (is_firm_member(firm_id)) with check (is_firm_member(firm_id));
drop policy if exists firm_rows on time_off;
create policy firm_rows on time_off for all to authenticated
  using (exists (select 1 from people p where p.id = person_id and is_firm_member(p.firm_id)))
  with check (exists (select 1 from people p where p.id = person_id and is_firm_member(p.firm_id)));

drop policy if exists firm_read on wishlist;
create policy firm_read on wishlist for select to authenticated using (is_firm_member(firm_id));
drop policy if exists firm_add on wishlist;
create policy firm_add on wishlist for insert to authenticated with check (is_firm_member(firm_id));
drop policy if exists author_or_admin_edits on wishlist;
create policy author_or_admin_edits on wishlist for update to authenticated
  using (is_firm_admin(firm_id) or (is_firm_member(firm_id) and submitted_by = lower(auth.jwt() ->> 'email')))
  with check (is_firm_member(firm_id));
drop policy if exists admin_deletes on wishlist;
create policy admin_deletes on wishlist for delete to authenticated using (is_firm_admin(firm_id));

revoke all on people, phases, tasks, time_off, meeting_notes, brand_palettes, wishlist, user_activity from anon;

-- ---------- functions the app calls ----------

-- A new project from archMGMT. CAzen's projects table has no insert rule of its own (projects are
-- made through a function so the maker is put on the project); this is the same, with the id the
-- app chose and a stand-in number when none was typed (CAzen needs every project to have one).
create or replace function public.new_project(p_name text, p_number text default null, p_id uuid default null)
returns public.projects language plpgsql security definer set search_path = 'public' as $$
declare
  f uuid := private.my_firm();
  n text := nullif(trim(coalesce(p_number, '')), '');
  i int := 1;
  r projects;
begin
  if auth.uid() is null or f is null then raise exception 'You are not in a firm yet.'; end if;
  if n is null then
    loop
      n := 'TBD-' || lpad(i::text, 2, '0');
      exit when not exists (select 1 from projects where firm_id = f and number = n);
      i := i + 1;
    end loop;
  end if;
  insert into projects (id, firm_id, number, name)
    values (coalesce(p_id, gen_random_uuid()), f, n, p_name) returning * into r;
  insert into project_members (project_id, user_id, role) values (r.id, auth.uid(), 'architect')
    on conflict (project_id, user_id) do nothing;
  return r;
end $$;
revoke all on function public.new_project(text, text, uuid) from public, anon;
grant execute on function public.new_project(text, text, uuid) to authenticated;

-- How many construction records (CAzen's tables) hang off a project. archMGMT asks before it
-- deletes a project, because deleting the project deletes these with it.
create or replace function public.project_ca_records(p_project uuid)
returns bigint language plpgsql stable security definer set search_path = 'public' as $$
declare t text; n bigint := 0; c bigint;
begin
  if not is_member(p_project) then return 0; end if;
  for t in
    select c2.table_name from information_schema.columns c2
    join information_schema.tables t2 on t2.table_schema = c2.table_schema and t2.table_name = c2.table_name and t2.table_type = 'BASE TABLE'
    where c2.table_schema = 'public' and c2.column_name = 'project_id'
      and c2.table_name not in ('project_members','phases','tasks','meeting_notes')
  loop
    execute format('select count(*) from %I where project_id = $1', t) into c using p_project;
    n := n + c;
  end loop;
  return n;
end $$;
revoke all on function public.project_ca_records(uuid) from public, anon;
grant execute on function public.project_ca_records(uuid) to authenticated;

create or replace function public.am_i_admin()
returns boolean language sql stable security definer set search_path = 'public' as $$
  select coalesce(is_firm_admin(private.my_firm()), false)
$$;
revoke all on function public.am_i_admin() from public, anon;
grant execute on function public.am_i_admin() to authenticated;

create or replace function public.note_activity()
returns void language plpgsql security definer set search_path = '' as $$
declare e text := lower(auth.jwt() ->> 'email');
begin
  if e is null or private.my_firm() is null then return; end if;
  insert into public.user_activity (email, last_seen_at) values (e, now())
  on conflict (email) do update set last_seen_at = excluded.last_seen_at;
end $$;
revoke all on function public.note_activity() from public, anon;
grant execute on function public.note_activity() to authenticated;

-- For firm admins: when each person last had archMGMT open and last changed something in it.
create or replace function public.team_activity()
returns table (user_id uuid, email text, last_seen_at timestamptz, last_edit_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare f uuid := private.my_firm();
begin
  if not coalesce(public.is_firm_admin(f), false) then raise exception 'Only firm admins can see this'; end if;
  return query
    select fm.user_id, u.email::text, a.last_seen_at, e.last_edit_at
    from public.firm_members fm
    join auth.users u on u.id = fm.user_id
    left join public.user_activity a on a.email = lower(u.email)
    left join (
      select x.updated_by, max(x.updated_at) as last_edit_at from (
        select p.updated_by, p.updated_at from public.projects p union all
        select p.updated_by, p.updated_at from public.phases p union all
        select p.updated_by, p.updated_at from public.tasks p union all
        select p.updated_by, p.updated_at from public.people p union all
        select p.updated_by, p.updated_at from public.meeting_notes p
      ) x where x.updated_by is not null group by x.updated_by
    ) e on e.updated_by = fm.user_id
    where fm.firm_id = f;
end $$;
revoke all on function public.team_activity() from public, anon;
grant execute on function public.team_activity() to authenticated;

-- Settings → Data: how much of the database is used. (Was storage_usage() in the old archMGMT
-- database; CAzen already has a table of that name, for its file storage.)
create or replace function public.database_usage()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  if private.my_firm() is null then raise exception 'not allowed'; end if;
  select jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'tables', coalesce(jsonb_agg(jsonb_build_object('name', c.relname, 'bytes', pg_total_relation_size(c.oid), 'rows', c.reltuples::bigint) order by pg_total_relation_size(c.oid) desc), '[]'::jsonb)
  ) into r
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r';
  return r;
end $$;
revoke all on function public.database_usage() from public, anon;
grant execute on function public.database_usage() to authenticated;

-- Taking someone off the Team list takes them off every task they were on.
create or replace function private.unassign_removed_person()
returns trigger language plpgsql security definer set search_path = 'public' as $$
begin
  update tasks set assignee_ids = array_remove(assignee_ids, old.id) where old.id = any(assignee_ids);
  return old;
end $$;
drop trigger if exists people_unassign on people;
create trigger people_unassign after delete on people for each row execute function private.unassign_removed_person();

-- ---------- live updates ----------

do $$
declare t text;
begin
  foreach t in array array['people','projects','phases','tasks','meeting_notes'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- The "touch" triggers (who changed a row, and when) are added in 0032, after the rows have been
-- copied across, so the copy keeps each row's own last-changed stamp.
