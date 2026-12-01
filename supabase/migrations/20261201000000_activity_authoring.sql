create table public.activity_authoring_turns (
  assignment_id uuid not null references public.assignments(id) on delete cascade deferrable initially deferred,
  author_id uuid not null references auth.users(id) on delete cascade,
  turn_id uuid not null,
  sequence bigint generated always as identity,
  prompt text not null check (length(trim(prompt)) between 1 and 12000),
  reply text not null check (length(trim(reply)) between 1 and 12000),
  primary key (assignment_id, author_id, turn_id)
);
alter table public.activity_authoring_turns enable row level security;
revoke all on public.activity_authoring_turns from public, anon, authenticated;
grant select on public.activity_authoring_turns to authenticated;
create policy author_reads_own_turns on public.activity_authoring_turns for select to authenticated using (
  author_id = (select auth.uid()) and exists (
    select 1 from public.assignments a where a.id = activity_authoring_turns.assignment_id and public.chatbot_teacher(a.class_id)
  )
);

-- Transient input lets both existing assignment mutations commit content and private
-- history in one transaction. Assignment SELECT * always returns NULL for this field.
alter table public.assignments add column authoring_turns_input jsonb check (authoring_turns_input is null);
create function public.store_activity_authoring_turns() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.chatbot_teacher(new.class_id) then
    raise exception 'Class editing permission required' using errcode = '42501';
  end if;
  insert into public.activity_authoring_turns (assignment_id, author_id, turn_id, prompt, reply)
    select new.id, auth.uid(), t.id, t.prompt, t.reply
    from jsonb_to_recordset(new.authoring_turns_input) as t(id uuid, prompt text, reply text)
    on conflict (assignment_id, author_id, turn_id) do nothing;
  new.authoring_turns_input := null;
  return new;
end;
$$;
revoke all on function public.store_activity_authoring_turns() from public, anon, authenticated;
create trigger store_activity_authoring_turns before insert or update of authoring_turns_input on public.assignments
for each row when (new.authoring_turns_input is not null) execute function public.store_activity_authoring_turns();
