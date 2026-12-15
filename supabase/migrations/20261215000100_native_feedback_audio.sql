-- Model-generated narration only. No public bucket or browser storage policies.
insert into storage.buckets (id, name, public, allowed_mime_types)
values ('feedback-audio', 'feedback-audio', false, array['audio/wav']);

alter table public.submission_attempts
  add column feedback_audio jsonb,
  add column has_feedback_audio boolean generated always as (feedback_audio is not null) stored;

create function public.guard_feedback_audio() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if (old.feedback_doc->'blocks') is distinct from (new.feedback_doc->'blocks')
       or (old.feedback_doc->>'locale') is distinct from (new.feedback_doc->>'locale')
       or (new.feedback_doc is null and old.feedback is distinct from new.feedback) then
      new.feedback_audio := null;
      return new;
    end if;
    if new.feedback_audio is not distinct from old.feedback_audio then return new; end if;
  end if;
  if new.feedback_audio is not null and current_user not in ('service_role', 'postgres') then
    raise exception 'Only the server may attach feedback audio';
  end if;
  return new;
end;
$$;

create trigger guard_feedback_audio before insert or update on public.submission_attempts
for each row execute function public.guard_feedback_audio();
