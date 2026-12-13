-- Concurrent uploads may finish out of order. Merge against the locked row.
create function public.record_session_audio_chunk(
  p_submission_id text, p_question_order integer, p_question_id uuid,
  p_attempt_number integer, p_attempt_id uuid, p_recording_started_at timestamptz,
  p_url text
) returns void language sql security invoker set search_path = '' as $$
  insert into public.submission_session_audio as audio (
    submission_id, question_order, question_id, attempt_number, attempt_id,
    recording_started_at, composite_audio_chunk_urls
  ) values (
    p_submission_id, p_question_order, p_question_id, p_attempt_number, p_attempt_id,
    p_recording_started_at, array[p_url]
  )
  on conflict (submission_id, question_order, attempt_number) do update set
    attempt_id = coalesce(excluded.attempt_id, audio.attempt_id),
    recording_started_at = coalesce(audio.recording_started_at, excluded.recording_started_at),
    composite_audio_chunk_urls = array(
      select url
      from unnest(array_append(audio.composite_audio_chunk_urls, p_url))
        with ordinality as chunks(url, position)
      group by url
      order by substring(url from 'session_composite_chunk_([0-9]+)[.]wav$')::numeric nulls first,
        min(position)
    );
$$;
