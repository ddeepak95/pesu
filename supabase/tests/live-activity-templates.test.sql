begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('test.teacher', gen_random_uuid()::text, true);
select set_config('test.student', gen_random_uuid()::text, true);
select set_config('test.class', gen_random_uuid()::text, true);
select set_config('test.template', gen_random_uuid()::text, true);
select set_config('test.definition', jsonb_build_object(
  'systemPrompt','Original', 'evaluationPrompt','Grade', 'conversationStart',jsonb_build_object('first_question','Hello'),
  'defaultFeedbackFocusAreas','[]'::jsonb, 'defaults','{"interactionType":"multimodal","display":{"useStarDisplay":true}}'::jsonb
)::text, true);
insert into auth.users(id) values(current_setting('test.teacher')::uuid),(current_setting('test.student')::uuid);
insert into classes(id,name,class_id,created_by) values
  (current_setting('test.class')::uuid,'Live template test',gen_random_uuid()::text,current_setting('test.teacher')::uuid);
select set_config('request.jwt.claim.sub',current_setting('test.teacher'),true);
set local role authenticated;
insert into activity_templates(id,name,definition,owner_scope,owner_user_id,created_by)
values(current_setting('test.template')::uuid,'Original name',current_setting('test.definition')::jsonb,
  'user',auth.uid(),auth.uid());

insert into assignments(assignment_id, class_id, created_by, class_group_id, title, total_points, status, is_public,
  activity_template_id,activity_definition_snapshot,assessment_mode,use_star_display,bot_prompt_config,evaluation_prompt,feedback_focus)
select substr(gen_random_uuid()::text,1,8),g.class_id,auth.uid(),g.id,'Test '||s.status,1,s.status,true,
  current_setting('test.template')::uuid,current_setting('test.definition')::jsonb,'multimodal',true,
  '{"system_prompt":"Original","conversation_start":{"first_question":"Hello"}}',
  case when s.status='draft' then 'Teacher override' else 'Grade' end,'[]'
from (select * from class_groups where class_id=current_setting('test.class')::uuid limit 1) g
cross join (values ('draft'),('active')) s(status);
set constraints all immediate;
select is((select count(*) from assignments where activity_template_id=current_setting('test.template')::uuid
  and activity_definition_snapshot is null and bot_prompt_config is null),2::bigint,'Both linked assignments omit copied content');
select is((select template_overrides from assignments where class_id=current_setting('test.class')::uuid and status='active'),
  '{}'::jsonb,'Uncustomized assignments store no overrides');
create temp table original_rows as select id,ctid::text row_location from assignments where class_id=current_setting('test.class')::uuid;
update activity_templates set name='Revised',definition=definition || '{"systemPrompt":"New","evaluationPrompt":"Teacher override"}'
where id=current_setting('test.template')::uuid;
select is((select count(*) from assignments a join original_rows o on o.id=a.id and o.row_location=a.ctid::text),
  2::bigint,'Editing the parent does not rewrite draft or published assignments');
select is((select count(*) from effective_assignments where class_id=current_setting('test.class')::uuid and
  bot_prompt_config->>'system_prompt'='New' and evaluation_prompt='Teacher override'),2::bigint,'Both readers resolve current content');
update activity_templates set definition=definition,status='archived' where id=current_setting('test.template')::uuid;
select is((select count(*) from activity_template_history where template_id=current_setting('test.template')::uuid),
  2::bigint,'Archiving and an identical save add no revision');
select is((select name from activity_template_history where template_id=current_setting('test.template')::uuid and version=1),
  'Original name','The outgoing revision retains its name');
select is((select version_author from activity_template_history where template_id=current_setting('test.template')::uuid and version=1),
  auth.uid(),'The original editor is recorded');

-- Simulate a title-only save from a form still displaying version 1.
update assignments set title='Stale form save',activity_definition_snapshot=current_setting('test.definition')::jsonb,
  assessment_mode='multimodal',use_star_display=true,feedback_focus='[]',evaluation_prompt='Grade',
  bot_prompt_config='{"system_prompt":"Original","conversation_start":{"first_question":"Hello"}}'
where class_id=current_setting('test.class')::uuid and status='active';
select is((select template_overrides from assignments where class_id=current_setting('test.class')::uuid and status='active'),
  '{}'::jsonb,'A stale form does not pin obsolete inherited values');

-- An existing override can temporarily equal the new template default.
update assignments a set activity_definition_snapshot=e.activity_definition_snapshot,assessment_mode=e.assessment_mode,
  use_star_display=e.use_star_display,bot_prompt_config=e.bot_prompt_config,evaluation_prompt=e.evaluation_prompt,feedback_focus=e.feedback_focus
from effective_assignments e where a.id=e.id and a.class_id=current_setting('test.class')::uuid and a.status='draft';
select is((select template_overrides->>'evaluation_prompt' from assignments where class_id=current_setting('test.class')::uuid and status='draft'),
  'Teacher override','An unrelated edit preserves a customization even when the parent now matches');
update assignments a set template_reset_paths=array['evaluation_prompt'],activity_definition_snapshot=e.activity_definition_snapshot,
  assessment_mode=e.assessment_mode,use_star_display=e.use_star_display,bot_prompt_config=e.bot_prompt_config,
  evaluation_prompt=e.evaluation_prompt,feedback_focus=e.feedback_focus
from effective_assignments e where a.id=e.id and a.class_id=current_setting('test.class')::uuid and a.status='draft';
select is((select template_overrides from assignments where class_id=current_setting('test.class')::uuid and status='draft'),
  '{}'::jsonb,'Use template default explicitly clears the override');
select throws_like($$delete from activity_templates where id=current_setting('test.template')::uuid$$,
  '%foreign key constraint%','Referenced templates cannot be deleted');

select set_config('request.jwt.claim.sub',current_setting('test.student'),true);
select is((select count(*) from activity_templates where id=current_setting('test.template')::uuid),0::bigint,'The private template stays private');
select is((select count(*) from activity_template_history where template_id=current_setting('test.template')::uuid),
  0::bigint,'A student cannot read history');
select is((select bot_prompt_config->>'system_prompt' from effective_assignments where class_id=current_setting('test.class')::uuid),
  'New','Student can use an archived private template through a published assignment');
select ok(not has_schema_privilege(current_user,'assignment_template_internal','USAGE'),'Private source projection cannot be queried directly');
set local role anon;
select is((select count(*) from effective_assignments where class_id=current_setting('test.class')::uuid),1::bigint,'Anonymous reads obey assignment visibility');
reset role;
with saved as (update assignments set title='Saved' where class_id=current_setting('test.class')::uuid and status='draft' returning *)
select is(resolved_assignment(saved::assignments)->>'title','Saved','A mutation returns the newly saved effective assignment') from saved;
select * from finish();
rollback;
