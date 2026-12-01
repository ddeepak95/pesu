begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);
select set_config('test.teacher', gen_random_uuid()::text, true);
select set_config('test.student', gen_random_uuid()::text, true);
select set_config('test.class', gen_random_uuid()::text, true);
select set_config('test.assignment', gen_random_uuid()::text, true);
insert into auth.users(id) values(current_setting('test.teacher')::uuid), (current_setting('test.student')::uuid);
insert into classes(id, name, class_id, created_by)
values(current_setting('test.class')::uuid, 'Authoring test', gen_random_uuid()::text, current_setting('test.teacher')::uuid);
insert into class_students(class_id, student_id) values(current_setting('test.class')::uuid, current_setting('test.student')::uuid);
select set_config('test.turn', jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'prompt','Six questions','reply','Generated six questions'))::text,true);
select set_config('request.jwt.claim.sub',current_setting('test.teacher'),true);
set local role authenticated;
insert into assignments(id, assignment_id, class_id, created_by, class_group_id, title, total_points, status, authoring_turns_input)
select current_setting('test.assignment')::uuid, substr(gen_random_uuid()::text,1,8), class_id, current_setting('test.teacher')::uuid,
  id, 'Draft', 12, 'draft',current_setting('test.turn')::jsonb from class_groups where class_id=current_setting('test.class')::uuid limit 1;
set constraints all immediate;
select is((select count(*) from activity_authoring_turns where assignment_id=current_setting('test.assignment')::uuid),1::bigint,'Author can resume saved turn');
select ok((select authoring_turns_input is null from assignments where id=current_setting('test.assignment')::uuid),'Assignment reads exclude history');
update assignments set authoring_turns_input=current_setting('test.turn')::jsonb where id=current_setting('test.assignment')::uuid;
select is((select count(*) from activity_authoring_turns),1::bigint,'Repeat preview is idempotent');
select throws_like($$update assignments set title='Invalid',authoring_turns_input='[{"id":"invalid"}]' where id=current_setting('test.assignment')::uuid$$,'%uuid%','Malformed history rejected');
select is((select title from assignments where id=current_setting('test.assignment')::uuid),'Draft','Failed history write rolls back form');
update assignments set status='active' where id=current_setting('test.assignment')::uuid;
select set_config('request.jwt.claim.sub',current_setting('test.student'),true);
select is((select count(*) from activity_authoring_turns),0::bigint,'Student cannot read published authoring history');
select ok(not has_table_privilege('authenticated','activity_authoring_turns','INSERT'),'Direct client insert denied');
select ok(not has_table_privilege('anon','activity_authoring_turns','SELECT'),'Anonymous reads denied');
select * from finish();
rollback;
