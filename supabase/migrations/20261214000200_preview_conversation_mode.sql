-- A teacher can reopen the same preview submission many times. Only a new
-- session may switch engines. Keep the previous attempt and all its evidence.
create function public.start_multimodal_preview_attempt(
  p_submission_question_id uuid, p_session_id uuid, p_max_score numeric, p_mode text
) returns public.submission_attempts
language plpgsql set search_path = '' as $$
declare
  question public.submission_questions%rowtype;
  attempt public.submission_attempts%rowtype;
begin
  select q.* into strict question
  from public.submission_questions q join public.submissions s using (submission_id)
  where q.id = p_submission_question_id and s.is_preview
  for update of q;

  select a.* into attempt from public.attempt_sessions sess
  join public.submission_attempts a on a.id = sess.attempt_id
  where sess.id = p_session_id and a.submission_question_id = question.id
    and sess.submission_id = question.submission_id and sess.question_id = question.question_id;
  if found then return attempt; end if;

  update public.submission_attempts
  set stale = true
  where submission_question_id = question.id and not stale and score is null
    and graded_at is null and conversation_mode <> p_mode;

  attempt := public.get_or_create_current_attempt(question.id, p_max_score);
  if attempt.conversation_mode is null then
    update public.submission_attempts set conversation_mode = p_mode
    where id = attempt.id returning * into attempt;
  end if;
  insert into public.attempt_sessions(id, submission_id, question_id, attempt_number, attempt_id)
  values (p_session_id, question.submission_id, question.question_id, attempt.attempt_number, attempt.id);
  return attempt;
end;
$$;

revoke all on function public.start_multimodal_preview_attempt(uuid,uuid,numeric,text) from public, anon, authenticated;
grant execute on function public.start_multimodal_preview_attempt(uuid,uuid,numeric,text) to service_role;
