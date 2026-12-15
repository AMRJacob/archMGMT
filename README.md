# archMGMT

**Live app:** https://amrjacob.github.io/archMGMT/

**Revit add-in:** [Download archMGMT-Revit-Setup.exe](https://github.com/AMRJacob/archMGMT/releases/latest/download/archMGMT-Revit-Setup.exe)
(Revit 2026 · no admin rights · updates itself · [details](revit-plugin/README.md))

Simple project management for a small architecture firm: tasks, schedules and workloads in one place,
with Gantt charts that export ready to hand to a client.

## Stack

| Layer | Choice |
| --- | --- |
| Web app | React + TypeScript (Vite) |
| Hosting | GitHub Pages (static) |
| Shared data and sign-in | Supabase (Postgres + Auth only, no file storage) |
| CI | GitHub Actions (build check on every push, Pages deploy) |

## Data model

- **People**: staff (role, weekly capacity hours, time off) and consultants (company, discipline).
  Consultants can be assigned tasks but aren't counted in staff workload.
- **Projects**: number, name, client, PM, status, dates
- **Phases**: Predesign / SD / DD / CD / Bidding / CA bars on the schedule; can be shown to the client or hidden.
  A phase can hold **subphases**, one level deep (e.g. Predevelopment holding a grant's Mobilization, Procurement and
  Site Investigations): phase menu › *Add subphase*, or *Part of* in a phase's editor. The parent takes its dates from
  its subphases (drag it to move them all). Its **Show subphases** switch (phase editor, shared, followed by the
  presentation view) shows each subphase as its own bar, or the parent as one bar holding all of their work
  (`supabase/migrations/0033`, `src/lib/subphases.ts`).
- **Hierarchy** inside a phase: **sheet → view → task → item**. Sheets have a number and type; views sit under
  sheets; tasks are scheduled work; items are checklist lines / info (never scheduled). Parents take their dates
  from what's under them, and only the bottom scheduled level counts toward workload.
- **Sheet types** (`src/lib/sheetTypes.ts`): adding a sheet creates its checklist. Most lists come from the
  standard per-sheet subtasks in AMR's Asana projects (CAW Watershed Management, UARM Medical Sciences);
  types with no Asana subtasks have short lists marked *suggested*.
- **Milestones** show as diamonds

Workload (no hours: those live in Monograph) = the size of each person's open tasks (light / medium / heavy) over the
weekdays they run, against their availability less time off, shown as a heat map. A full-time person is treated as
carrying about three medium tasks at once.

## Pages

- **Project switcher** (top of the sidebar, as in CAzen): the current project, remembered between visits.
- **Overview**: the current project's heading, a phase strip showing where the project is, and collapsible
  phases (current one open) with one-line summaries. Inside each phase, general tasks come first and sheets after
  (on a light tint), each under a quiet heading (with + to add);
  click a heading to fold that group away. Click a task to edit all of its details.
- **Schedule**, three views of the current project:
  - *Timeline*: drag bars to move them, drag ends to change length; moving a phase moves its tasks.
    Zoom to 12 months (month ticks), 6 months (week ticks) or 3 months (day ticks) for fine moves;
    click and hold empty space to pan. *Working view* shows everything; *Presentation view* shows only
    phases and tasks marked "Show in presentation view". *Export…* opens one dialog for PDF and PNG with a preview.
    *Show*: the whole schedule, just what's on screen (when zoomed), or the whole schedule split into pages at the
    screen's zoom (12, 6 or 3 months to a page; each page repeats the title and names, and the preview shows the
    schedule as one strip with dashed page breaks; the PNG is one long image). Also paper (Letter / Tabloid /
    Arch B 18×12), tall schedules (shrink to the page or continue on the next) and background.
  - *Calendar*: month grid; drag a task to another day.
  - *Board*: columns by status (kanban), by phase, or by week (post-it pull plan; a strip on each note shows its phase);
    drag cards between columns.
  - **Show** All / General Tasks / Sheets on all three (General Tasks hides sheets and their views; milestones always show),
    and **Detail** buttons (Phases / Tasks, Sheets & Sections / + Tasks Inside): a click opens or closes everything to
    that level. On the timeline, small arrows on phases and on anything with something under it then open or close one
    at a time (a closed phase still shows its milestones).
  - *Shade rows* (working view) and *Layout* (presentation view: wrap long task names, shade rows) are saved with the
    project, so everyone's view and exports match.
  - Undo (button or Ctrl+Z) reverses drags and moves.
- **Project colours**: each project picks one root colour and a scheme (swatch next to its number on Overview).
  Every phase gets a different hue that harmonises with the root (Balanced, Triad or Complementary), all at one
  soft lightness and chroma (computed in OKLCH). The first phase is the root colour. Or use brand colours: a whole saved palette, or single colours picked
  (from one or several palettes) in the order the phases should use them. Used on every view and export.
- **My To Do** (sidebar, between the project pages and Office): everything assigned to you across all projects,
  filterable by project, kind (general / sheets), due date and search, grouped by project or due date; completed
  optional. Click a task for its details (description included); drag tasks into your own order (saved in your
  browser). Tick tasks off or change status, size and dates in place; ↗ opens the task's project.
- **All projects**: every project with PM, current phase, schedule span and open tasks. Right-click a project to open it,
  edit its details (number, name, owner, type, PM, status, budget, area, team, notes), archive or restore it, or delete it.
- **Team & workload**: 12-week heat map per staff member (Light / Steady / Busy / Overloaded), ◆ for due dates,
  hover for the week's tasks; click a person for their per-project breakdown, open tasks, time off, availability.
- **Editing tasks**: every part of a task row is clickable in place (status, size, dates, assignee, ⋯ for more);
  clicking a task in the timeline, calendar or board opens the same controls in a small panel.
- **Board** (sidebar): by status, phase, week or **person** (post-its; Unassigned on the left to hand out; team
  members keep their column even with nothing assigned). The
  project **team** (Overview → Team, or above the person board) is what the assign list offers first.
- **Meeting notes** are CAzen's meeting-notes book, shown in a frame (`src/lib/cazen.ts`, `src/components/NotebookFrame.tsx`):
  one tool and one set of pages for both apps, so a change to the book in CAzen is a change here. A page is a row of
  `site_visits` (kind `meeting`); `task_id` is the milestone or task it is for. Inside archMGMT the book also offers that
  link, the project's Team as attendees, and *Make task* on a checklist item (CAzen: `src/lib/embed.ts`,
  `src/components/ArchMgmt.tsx`). Right-click a milestone on the Overview or Schedule to start or open its notes. It works
  because both apps are served from the same address and share a sign-in; set `VITE_CAZEN_URL` to point somewhere else.
  The old `meeting_notes` table is kept as it was and is no longer read.
- **Settings & Data**, in sections down the left: *General* (theme), *Branding & Printing* (brand
  palettes, typed in or pulled from a client's website; meeting-notes title block), *Wishlist & Errors* (requests
  and error reports with a green-to-red priority, newest first; admins set status and reply), *Access* (your account, who can sign in), and *Data* (storage, backup / restore,
  sample data).

## Revit add-in

`revit-plugin/` is a small Revit 2026 add-in (AMR tab › archMGMT, beside Contours to Revit). It shows this app's
`#/revit` page (`src/pages/RevitPanel.tsx`) in a pane docked at the right and, optionally, as a small checklist
floating on the sheet. The page follows the sheet or view open in Revit and shows every task and subtask on that
sheet, whichever phase it's in, with filters (mine, open, phase): tick them off, add tasks, assign people and set dates. Revit sheets are
linked to archMGMT sheets by Revit UniqueId (`tasks.revit_id`; the model's project in `projects.revit_models`), so
nothing is written into the .rvt and the link is the same for everyone in the model. Right-click a sheet in the Project
Browser › **archMGMT** to show its tasks, add or link sheets, or add a task. Because the pane is the web app, changes
to it reach everyone with the next site deploy; only changes under `revit-plugin/src` need a new installer
(bump `revit-plugin/version.txt`). Try the page without Revit: `…/archMGMT/?host=mock#/revit`.

## Keeping data safe while iterating

- Browser data lives under one fixed storage key that never changes.
- When the data shape changes, an upgrade step is added to `UPGRADES` in `src/lib/data.ts`.
  Steps only add or convert, never wipe, and run once.
- Sample rows are tagged, so **Remove sample data** deletes only those.
- Database changes go in new numbered files in `supabase/migrations/` (add columns/tables; never drop
  or rewrite a migration that has been run).
- **Download backup** exports everything as one JSON file; **Restore** adds or updates by id and never deletes.

## Repository layout

```
src/
  lib/supabase.ts       Supabase client (reads .env)
  lib/data.ts           Data layer: Supabase when configured, otherwise sample data in the browser
  lib/sample.ts         Sample data seeds (add-only)
  lib/workload.ts       Hours-by-week and capacity calculations
  lib/types.ts          Record types, statuses, default phases
  components/           Project switcher, schedule chart, inline edit fields
  pages/                Projects, ProjectDetail (Overview), Schedule, Team, Settings
supabase/migrations/    Database schema (run once in Supabase SQL Editor)
.github/workflows/      CI build + GitHub Pages deploy
```

## Roadmap

1. Phase 0: Setup (repo, shell, schema) ✓
2. Phase 1: Projects, phases and tasks (create, edit, assign) ✓ (runs on sample data until Supabase is connected)
3. Phase 2: Schedule: timeline with drag + zoom, calendar, board; working / presentation views ✓
4. Phase 3: Workload per person vs capacity, merged into Team ✓
5. Phase 4: Presentation export, PDF / PNG ✓
6. Shared database (Supabase) and invite-only sign-in ✓
7. Sheets ✓ (hierarchy, types with checklists from Asana). Next: editable templates, sheet list import from a pasted
   sheet index / Revit schedule CSV / PDF set. Original note: per-project sheet list (number, name, discipline, assignee, status), import from a pasted
   sheet index / Revit schedule CSV / PDF set, counted in workload
8. Revit add-in ✓ (`revit-plugin/`): a docked pane and a floating checklist that follow the open sheet or view; link, add,
   assign and tick off from Revit. Next: write assignments back into a sheet parameter
9. Later: consultant logins with access limited to their projects

## Sample data

Without Supabase keys the app runs on clearly-labelled sample data saved in the browser, so it can be
tried right away. **Reset sample data** in the sidebar restores the original set.

## Shared database (live)

- Supabase project **CAzen** (AMR organization), `https://keoxhzjfhxkgwavorhgk.supabase.co`: since 12/3/2026 archMGMT and CAzen share one database (projects, people and sign-ins are the same in both; `supabase/migrations/0031`). The old **archMGMT** project (`foaehycyfaosjipzdvxe`) is kept, read-only, as it stood at the move.
  The publishable key is in `src/lib/supabase.ts`; it is meant for browser code. Access is decided by the
  database rules, and they are CAzen's: a person sees the projects they have been put on (`project_members`);
  firm owners and admins (`firm_members`) see every project. The staff list, brand palettes and wishlist are
  shared across the firm.
- Migrations 0001–0030 describe the old archMGMT database. From 0031 on they are run on the CAzen database
  and only add to it; nothing CAzen uses is changed or removed.
- Project columns with another name in the database: this app's `status` is `pm_status` and its `client` is
  `owner_name` (CAzen's column). `src/lib/data.ts` translates on the way in and out.
- **Adding people:** Settings & data → *Who has access* (firm admins) adds someone to the firm; someone new gets a
  one-time sign-in link to send yourself, and nothing is emailed. Who sees a project is set on the project's
  Overview, in the **People** row: anyone on the project can add a person; firm admins can take one off. Both run
  through CAzen's `invite-user` edge function.
- A project can't be deleted from archMGMT once it has construction records in CAzen; archive it instead.
  For someone outside AMR (e.g. a consultant), also add their email to `app_access` (Table Editor).
- Supabase → Authentication → URL Configuration: Site URL `https://amrjacob.github.io/archMGMT/`
  (so invite and reset links open the app).
- Data from before the database: Settings → **Copy into shared database** (in the browser that has it).
- To work on a local copy without the database, set `VITE_SUPABASE_URL=off` in `.env`.

## Commands

```bash
npm install     # once
npm run dev     # local dev server
npm run build   # production build to dist/
```
