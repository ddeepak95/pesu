-- Temporary runtime identities used by the same endpoints as a student attempt.
alter table public.assignments alter column class_id drop not null,
  add column preview_source_id uuid,
  drop constraint assignments_status_check,
  add check (status in ('draft','active','deleted','template_preview')),
  add check ((status is not distinct from 'template_preview') = starts_with(assignment_id,'tp-')),
  add check (status is not distinct from 'template_preview' or class_id is not null),
  add check (not starts_with(assignment_id,'tp-') or (not is_public and activity_template_id is null));

create function public.can_read_template_preview(p_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.assignments where assignment_id=p_id
    and status='template_preview' and created_by=auth.uid() and created_at > now()-interval '2 hours')
$$;
create policy preview_owner_reads on public.assignments for select to authenticated
using (status='template_preview' and public.can_read_template_preview(assignment_id));
create policy preview_privacy on public.assignments as restrictive for all
using (not starts_with(assignment_id,'tp-') or public.can_read_template_preview(assignment_id))
with check (not starts_with(assignment_id,'tp-'));
create policy preview_no_client_updates on public.assignments as restrictive for update
using (not starts_with(assignment_id,'tp-'));

alter table public.submissions add check (not (starts_with(assignment_id,'tp-') or starts_with(submission_id,'tp-'))
  or (assignment_id=submission_id and is_preview and student_id is not null));
do $$
declare t text;
begin
  foreach t in array array['submissions','submission_questions','submission_files','chat_messages','chat_message_actions',
    'attempt_sessions','static_activity','voice_messages','submission_transcripts','submission_session_audio','activity_events','activity_logs','app_logs','ai_invocations'] loop
    execute format('create policy preview_privacy on public.%I as restrictive for all
      using (not coalesce(starts_with(submission_id,''tp-''),false) or public.can_read_template_preview(submission_id))', t);
  end loop;
end $$;
create policy preview_privacy on public.submission_attempts as restrictive for all
using (exists(select 1 from public.submission_questions q where q.id=submission_question_id));
-- Child policies must also consult the owner-filtered parent for direct ID reads.
do $$
declare t text;
begin
  foreach t in array array['attempt_ai_evaluations','attempt_grade_drafts'] loop
    execute format('create policy preview_privacy on public.%I as restrictive for all using
      (exists(select 1 from public.submission_attempts a where a.id=attempt_id))',t);
  end loop;
end $$;

-- Private preview files expire transactionally alongside their metadata.
create table public.template_preview_files(
  file_id uuid primary key references public.submission_files(id) on delete cascade,
  content text not null, markdown text
);
alter table public.template_preview_files enable row level security;
revoke all on public.template_preview_files from public,anon,authenticated;
grant select on public.template_preview_files to authenticated;
create policy preview_owner_reads on public.template_preview_files for select to authenticated
using (exists(select 1 from public.submission_files f where f.id=file_id and public.can_read_template_preview(f.submission_id)));

create function public.start_template_student_preview(p_owner uuid,p_class uuid,p_source uuid,p_definition jsonb,
  p_example jsonb,p_question jsonb,p_kind text,p_documents uuid[]) returns public.assignments
language plpgsql set search_path='' as $$
declare
  preview_id text := 'tp-' || gen_random_uuid();
  mode text := coalesce(p_definition#>>'{defaults,interactionType}','voice');
  settings jsonb := assignment_template_internal.defaults(p_definition,mode);
  a public.assignments;
begin
  insert into public.assignments(assignment_id,class_id,created_by,status,preview_source_id,title,student_instructions,questions,
    total_points,preferred_language,activity_type,activity_definition_snapshot,assessment_mode,bot_prompt_config,
    evaluation_prompt,feedback_focus,use_star_display,file_submission_config)
  values(preview_id,p_class,p_owner,'template_preview',p_source,p_example->>'title',p_example->>'instructions',
    jsonb_build_array(p_question),(p_question->>'total_points')::integer,p_example->>'language',p_kind,p_definition,
    mode,settings->'bot_prompt_config',settings->>'evaluation_prompt',settings->'feedback_focus',
    (settings->>'use_star_display')::boolean,case when settings#>>'{file_submission_config,required}'='true' then settings->'file_submission_config' end)
  returning * into a;
  insert into public.submissions(submission_id,assignment_id,student_id,is_preview,preferred_language,submission_mode,status)
    values(preview_id,preview_id,p_owner,true,a.preferred_language,mode,'in_progress');
  insert into public.assignment_documents(assignment_id,document_id,position)
    select a.id,id,pos-1 from unnest(p_documents) with ordinality d(id,pos);
  return a;
end $$;
revoke all on function public.start_template_student_preview from public,anon,authenticated;
grant execute on function public.start_template_student_preview to service_role;
grant usage on schema assignment_template_internal to service_role;

create function public.end_template_student_preview(p_id text,p_owner uuid) returns void
language plpgsql security definer set search_path='' as $$
declare t text;
begin
  perform 1 from public.assignments where assignment_id=p_id and status='template_preview' and created_by=p_owner for update;
  if not found then return; end if;
  foreach t in array array['activity_events','activity_logs','chat_message_actions','chat_messages','submission_files',
    'static_activity','voice_messages','submission_session_audio','submission_transcripts','submissions'] loop
    execute format('delete from public.%I where submission_id=$1',t) using p_id;
  end loop;
  delete from public.assignments where assignment_id=p_id;
end $$;
revoke all on function public.end_template_student_preview from public,anon,authenticated;
grant execute on function public.end_template_student_preview to service_role;
select cron.schedule('expire-template-student-previews','*/10 * * * *',
  $$select public.end_template_student_preview(assignment_id,created_by) from public.assignments
    where status='template_preview' and created_at <= now()-interval '2 hours'$$);
