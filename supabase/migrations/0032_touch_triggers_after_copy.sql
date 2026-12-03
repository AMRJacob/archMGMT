-- Run on the CAzen database after archMGMT's rows were copied in (see 0031): from here on, every
-- change to these tables records who made it and when. archMGMT's "someone else changed this just
-- before you" check reads these stamps. Added after the copy so the copy kept each row's own stamp.
create or replace trigger touch_projects before insert or update on projects for each row execute function private.touch();
create or replace trigger touch_phases before insert or update on phases for each row execute function private.touch();
create or replace trigger touch_tasks before insert or update on tasks for each row execute function private.touch();
create or replace trigger touch_people before insert or update on people for each row execute function private.touch();
create or replace trigger touch_meeting_notes before insert or update on meeting_notes for each row execute function private.touch();
