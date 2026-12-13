begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);
create temporary table fixture as select gen_random_uuid() owner, gen_random_uuid() question,
  gen_random_uuid() old_session, gen_random_uuid() new_session;
insert into auth.users(id) select owner from fixture;
create temporary table preview as select (start_template_student_preview(owner,null,null,
  '{"defaults":{"interactionType":"multimodal"},"systemPrompt":"Preview"}',
  '{"title":"Test","language":"en"}','{"total_points":1}','learning','{}')).assignment_id as id from fixture;
create temporary table question as with inserted as (
  insert into submission_questions(submission_id, question_id, question_order)
  select preview.id,fixture.question,0 from preview,fixture returning id
) select id from inserted;
create temporary table original as select a.* from question q,fixture f,
  lateral start_multimodal_preview_attempt(q.id,f.old_session,1,'standard') a;
select is((select conversation_mode from original),'standard','Original preview uses Standard');
select is((select (start_multimodal_preview_attempt(q.id,f.old_session,1,'gemini-4-live')).id from question q, fixture f),
  (select id from original),'Retrying an open preview preserves its attempt');
create temporary table reopened as select a.* from question q,fixture f,
  lateral start_multimodal_preview_attempt(q.id,f.new_session,1,'gemini-4-live') a;
select is((select conversation_mode from reopened),'gemini-4-live','A reopened preview picks up Live');
select is((select attempt_number from reopened),(select attempt_number+1 from original),'Mode change starts one new attempt');
select ok((select stale from submission_attempts where id=(select id from original)),'Old preview evidence is retained');
select is((select (start_multimodal_preview_attempt(q.id,gen_random_uuid(),1,'gemini-4-live')).id from question q),
  (select id from reopened),'Reopening with the same settings resumes the current preview');
create temporary table hands_free as select a.* from question q,
  lateral start_multimodal_preview_attempt(q.id,gen_random_uuid(),1,'gemini-4-live-hands-free') a;
select is((select attempt_number from hands_free),(select attempt_number+1 from reopened),'Switching only Live interaction style starts a new preview');
select is((select (start_multimodal_preview_attempt(q.id,f.new_session,1,'gemini-4-live-hands-free')).id from question q, fixture f),
  (select id from reopened),'An existing Live session keeps record-and-send after the setting changes');
select * from finish();
rollback;
