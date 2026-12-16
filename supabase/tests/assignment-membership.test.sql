begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

select set_config('test.teacher', gen_random_uuid()::text, true);
select set_config('test.student', gen_random_uuid()::text, true);
select set_config('test.class', gen_random_uuid()::text, true);
insert into auth.users(id) values (current_setting('test.teacher')::uuid), (current_setting('test.student')::uuid);
insert into public.classes(id, name, class_id, created_by)
values (current_setting('test.class')::uuid, 'Membership test', gen_random_uuid()::text, current_setting('test.teacher')::uuid);
insert into public.class_students(class_id, student_id)
values (current_setting('test.class')::uuid, current_setting('test.student')::uuid);
select set_config('test.group', (select group_id::text from public.class_group_memberships
  where class_id = current_setting('test.class')::uuid and student_id = current_setting('test.student')::uuid), true);

select set_config('request.jwt.claim.sub', current_setting('test.teacher'), true);
set local role authenticated;
with saved as (
  insert into public.assignments(assignment_id, class_id, created_by, class_group_id, title, total_points, status, is_public)
  values (substr(gen_random_uuid()::text,1,8), current_setting('test.class')::uuid, auth.uid(),
    current_setting('test.group')::uuid, 'Created', 1, 'active', false)
  returning *
)
select is((select public.resolved_assignment(saved::public.assignments)->>'title' from saved),
  'Created', 'Teacher can resolve a newly created private assignment');
with saved as (
  update public.assignments set title = 'Edited' where class_id = current_setting('test.class')::uuid returning *
)
select is((select public.resolved_assignment(saved::public.assignments)->>'title' from saved),
  'Edited', 'Teacher can resolve an edited assignment');

insert into public.content_items(content_item_id, class_id, class_group_id, type, ref_id, created_by)
select substr(gen_random_uuid()::text,1,8), class_id, class_group_id, 'formative_assignment', id, auth.uid()
from public.assignments where class_id = current_setting('test.class')::uuid;
select set_config('request.jwt.claim.sub', current_setting('test.student'), true);
-- Keep pgTAP's own helpers visible while excluding public.
set local search_path = extensions;
select extensions.ok(public.is_class_student(current_setting('test.class')::uuid), 'Student belongs to class');
select extensions.ok(public.is_student_in_group(current_setting('test.class')::uuid,
  current_setting('test.group')::uuid), 'Student belongs to assigned group');
set local search_path = public, extensions;
select is((select public.resolved_assignment(a)->>'title' from public.assignments a
  where class_id = current_setting('test.class')::uuid), 'Edited', 'Group member can read private assignment');
select set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
select is((select count(*) from public.assignments where class_id = current_setting('test.class')::uuid),
  0::bigint, 'Unrelated user cannot read private assignment');
select * from finish();
rollback;
