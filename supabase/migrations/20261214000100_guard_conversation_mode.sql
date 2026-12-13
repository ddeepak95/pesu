-- Learners can update other attempt fields. Only the server can pin the
-- catalog selection, once, after admitting that submission to the activity.
create function public.guard_attempt_conversation_mode() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.conversation_mode is not distinct from new.conversation_mode then return new; end if;
    if old.conversation_mode is not null then
      raise exception 'This attempt already has a conversation mode';
    end if;
  end if;
  if new.conversation_mode is not null and current_user not in ('service_role', 'postgres') then
    raise exception 'Only the server may select the conversation mode';
  end if;
  return new;
end;
$$;

create trigger guard_attempt_conversation_mode
before insert or update of conversation_mode on public.submission_attempts
for each row execute function public.guard_attempt_conversation_mode();
