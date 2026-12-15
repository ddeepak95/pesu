-- Conversation feedback is a per-assignment choice, independent of template changes.
alter table public.assignments add column conversation_feedback_enabled boolean not null default true;

do $$
declare columns text;
begin
  select string_agg(case
    when attname = 'activity_definition_snapshot' then
      'coalesce(t.definition, a.activity_definition_snapshot) as activity_definition_snapshot'
    when attname = 'file_submission_config' then
      'case when t.id is null then a.file_submission_config
            when effective.file_submission_config->>''required'' = ''true'' then effective.file_submission_config end as file_submission_config'
    when attname = any(array['assessment_mode','bot_prompt_config','use_star_display',
                             'evaluation_prompt','feedback_focus']) then
      format('case when t.id is null then a.%1$I else effective.%1$I end as %1$I', attname)
    else format('a.%I', attname) end, ', ' order by attnum)
  into columns from pg_attribute where attrelid = 'public.assignments'::regclass
    and attnum > 0 and not attisdropped and attname not in ('template_overrides','template_reset_paths');
  execute format('create or replace view public.effective_assignments with (security_invoker=true) as
    select %s from public.assignments a
    left join assignment_template_internal.sources t on t.id = a.activity_template_id
    left join lateral jsonb_populate_record(null::public.assignments,
      assignment_template_internal.settings(t.definition, a.template_overrides)) effective
    on t.id is not null', columns);
end $$;

alter table public.submission_attempts add column completed_at timestamptz;

-- Keep older grading writers compatible during rollout.
create function public.stamp_attempt_completion() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') then
    if (tg_op = 'INSERT' and new.completed_at is not null)
       or (tg_op = 'UPDATE' and old.completed_at is distinct from new.completed_at) then
      raise exception 'Only the server may complete an attempt';
    end if;
  end if;
  if new.completed_at is null and (new.graded_at is not null or new.score is not null) then
    new.completed_at := coalesce(new.graded_at, now());
  end if;
  return new;
end;
$$;
create trigger stamp_attempt_completion before insert or update on public.submission_attempts
for each row execute function public.stamp_attempt_completion();

update public.submission_attempts set completed_at = coalesce(graded_at, created_at)
where graded_at is not null or score is not null;

drop index public.submission_attempts_in_progress_idx;
create index submission_attempts_in_progress_idx on public.submission_attempts (submission_question_id)
where not stale and completed_at is null and graded_at is null and score is null;

-- Ungraded completions count toward progress, never toward possible points.
CREATE OR REPLACE FUNCTION public.recompute_submission_rollups()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_submission_id text;
BEGIN
  IF TG_TABLE_NAME = 'submission_attempts' THEN
    SELECT sq.submission_id INTO v_submission_id
    FROM submission_questions sq
    WHERE sq.id = COALESCE(NEW.submission_question_id, OLD.submission_question_id);
  ELSE -- submission_questions
    v_submission_id := COALESCE(NEW.submission_id, OLD.submission_id);
  END IF;

  IF v_submission_id IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE submissions s SET
    graded_score = (
      SELECT COALESCE(SUM(sq.released_score), 0)
      FROM submission_questions sq
      WHERE sq.submission_id = v_submission_id
    ),
    total_attempts = (
      SELECT COUNT(*)
      FROM submission_questions sq
      JOIN submission_attempts sa ON sa.submission_question_id = sq.id
      WHERE sq.submission_id = v_submission_id AND sa.stale = false
        AND sa.completed_at IS NOT NULL
    ),
    questions_attempted_count = (
      SELECT COUNT(DISTINCT sq.id)
      FROM submission_questions sq
      JOIN submission_attempts sa ON sa.submission_question_id = sq.id
      WHERE sq.submission_id = v_submission_id AND sa.stale = false
        AND sa.completed_at IS NOT NULL
    ),
    has_attempts = EXISTS (
      SELECT 1
      FROM submission_questions sq
      JOIN submission_attempts sa ON sa.submission_question_id = sq.id
      WHERE sq.submission_id = v_submission_id AND sa.stale = false
        AND sa.completed_at IS NOT NULL
    ),
    max_score = (
      SELECT COALESCE(SUM(per_q.mx), 0)
      FROM (
        SELECT MAX(sa.max_score) AS mx
        FROM submission_questions sq
        JOIN submission_attempts sa ON sa.submission_question_id = sq.id
        WHERE sq.submission_id = v_submission_id AND sa.stale = false
          AND sa.completed_at IS NOT NULL
          AND sa.score IS NOT NULL
        GROUP BY sq.id
      ) per_q
    ),
    updated_at = now()
  WHERE s.submission_id = v_submission_id;

  RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. get_or_create_current_attempt: reuse the in-progress (ungraded, non-stale)
--    attempt for a question if one exists, else create a fresh one. Follows
--    this codebase's SELECT ... FOR UPDATE + IF NOT FOUND convention for
--    race-sensitive check-then-act (see accept_teacher_invite).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_or_create_current_attempt(
  p_submission_question_id uuid,
  p_max_score numeric
) RETURNS public.submission_attempts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.submission_attempts%ROWTYPE;
  v_next integer;
BEGIN
  PERFORM 1 FROM submission_questions WHERE id = p_submission_question_id FOR UPDATE;

  -- Requires score IS NULL (not just graded_at IS NULL) so a fully-graded row
  -- inserted by the old evaluate() during a migration/deploy skew window
  -- (score set, graded_at never written) is never mistaken for an in-progress
  -- attempt and clobbered — see dev-docs/attempt-identity-plan.md Phase A step 3.
  SELECT * INTO v_row FROM submission_attempts
    WHERE submission_question_id = p_submission_question_id
      AND stale = false AND completed_at IS NULL AND graded_at IS NULL AND score IS NULL
    LIMIT 1;
  IF FOUND THEN
    RETURN v_row;
  END IF;

  SELECT COALESCE(MAX(attempt_number), 0) + 1 INTO v_next
    FROM submission_attempts WHERE submission_question_id = p_submission_question_id;

  INSERT INTO submission_attempts (submission_question_id, attempt_number, max_score, stale)
    VALUES (p_submission_question_id, v_next, p_max_score, false)
    RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- A teacher can reopen the same preview submission many times. Only a new
-- session may switch engines. Keep the previous attempt and all its evidence.
create or replace function public.start_multimodal_preview_attempt(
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
    and completed_at is null and graded_at is null and conversation_mode <> p_mode;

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
