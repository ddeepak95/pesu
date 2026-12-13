begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(10);
select set_config('test.owner', gen_random_uuid()::text, true);
select set_config('test.other', gen_random_uuid()::text, true);
insert into auth.users(id) values (current_setting('test.owner')::uuid), (current_setting('test.other')::uuid);

set local role service_role;
select set_config('test.preview', (start_template_student_preview(
  current_setting('test.owner')::uuid, null, null,
  '{"defaults":{"interactionType":"multimodal"},"systemPrompt":"Draft prompt"}',
  '{"title":"Sample","language":"en"}', '{"total_points":1}', 'learning', '{}'
)).assignment_id, true);
reset role;
select is((select bot_prompt_config->>'system_prompt' from assignments where assignment_id=current_setting('test.preview')),
  'Draft prompt', 'The runtime receives the current draft');
select ok((select is_preview from submissions where submission_id=current_setting('test.preview')), 'Submission is a preview');
select ok(not has_function_privilege('authenticated',
  'public.start_template_student_preview(uuid,uuid,uuid,jsonb,jsonb,jsonb,text,uuid[])','execute'), 'Session creation requires the server');
select set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
set local role authenticated;
select is((select count(*) from effective_assignments where assignment_id=current_setting('test.preview')),1::bigint,'Owner can open the activity outside a class');
reset role;
select set_config('request.jwt.claim.sub',current_setting('test.other'),true);
set local role authenticated;
select is((select count(*) from assignments where assignment_id=current_setting('test.preview')),0::bigint,'Another signed-in user cannot read the draft');
select is((select count(*) from submissions where submission_id=current_setting('test.preview')),0::bigint,'Another user cannot read the attempt');
reset role;
select end_template_student_preview(current_setting('test.preview'),current_setting('test.other')::uuid);
select is((select count(*) from assignments where assignment_id=current_setting('test.preview')),1::bigint,'Another user cannot close the session');
update assignments set created_at=now()-interval '3 hours' where assignment_id=current_setting('test.preview');
select set_config('request.jwt.claim.sub',current_setting('test.owner'),true);
set local role authenticated;
select is((select count(*) from assignments where assignment_id=current_setting('test.preview')),0::bigint,'Expired drafts are hidden before scheduled cleanup');
reset role;
select end_template_student_preview(current_setting('test.preview'),current_setting('test.owner')::uuid);
select is((select count(*) from submissions where submission_id=current_setting('test.preview')),0::bigint,'Closing removes the preview submission');
select is((select count(*) from assignments where assignment_id=current_setting('test.preview')),0::bigint,'Closing removes the temporary assignment');
select * from finish();
rollback;
