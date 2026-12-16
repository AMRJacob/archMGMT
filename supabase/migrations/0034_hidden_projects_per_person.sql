-- Hiding a project is each person's own (Jacob, 12/16): in CAzen and in archMGMT, hiding a project
-- in the projects view customises that screen for the person who hid it, no one else.
-- Additive: one new table. projects.hidden_in (0063) is left as it was and no longer read by
-- either app. So that no one's list changes today, what is hidden now is copied to a row for every
-- person in the project's firm, in the app it was hidden in.
-- Applied 12/16 from CAzen, where it is supabase/migrations/0066_hidden_projects_per_person.sql (one shared database).
create table if not exists public.hidden_projects (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  app        text not null check (app in ('cazen', 'archmgmt')),
  created_at timestamptz not null default now(),
  primary key (user_id, project_id, app)
);
comment on table public.hidden_projects is
  'Projects a person has hidden from their own project lists, per app. Not access: they can still open them.';

alter table public.hidden_projects enable row level security;
drop policy if exists hidden_own_read on public.hidden_projects;
drop policy if exists hidden_own_add on public.hidden_projects;
drop policy if exists hidden_own_remove on public.hidden_projects;
create policy hidden_own_read   on public.hidden_projects for select using (user_id = auth.uid());
create policy hidden_own_add    on public.hidden_projects for insert with check (user_id = auth.uid());
create policy hidden_own_remove on public.hidden_projects for delete using (user_id = auth.uid());
grant select, insert, delete on public.hidden_projects to authenticated;

insert into public.hidden_projects (user_id, project_id, app)
select fm.user_id, p.id, a.app
from public.projects p
cross join lateral unnest(p.hidden_in) as a(app)
join public.firm_members fm on fm.firm_id = p.firm_id
where a.app in ('cazen', 'archmgmt')
on conflict do nothing;

notify pgrst, 'reload schema';
