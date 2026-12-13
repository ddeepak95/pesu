create table public.template_authoring_turns (
  template_id uuid not null references public.activity_templates(id) on delete cascade deferrable initially deferred,
  author_id uuid not null references auth.users(id) on delete cascade,
  turn_id uuid not null,
  sequence bigint generated always as identity,
  prompt text not null check (length(trim(prompt)) between 1 and 12000),
  reply text not null check (length(trim(reply)) between 1 and 12000),
  primary key (template_id, author_id, turn_id)
);
alter table public.template_authoring_turns enable row level security;
revoke all on public.template_authoring_turns from public, anon, authenticated;
grant select on public.template_authoring_turns to authenticated;
create policy author_reads_own_turns on public.template_authoring_turns for select to authenticated using (
  author_id = (select auth.uid()) and exists (
    select 1 from public.activity_templates a where a.id = template_authoring_turns.template_id and public.can_manage_activity_template(a)
  )
);

-- Transient input lets both existing template mutations commit content and private
-- history in one transaction. Template SELECT * always returns NULL for this field.
alter table public.activity_templates add column authoring_turns_input jsonb check (authoring_turns_input is null);
create function public.store_template_authoring_turns() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.can_manage_activity_template(new) then
    raise exception 'Template editing permission required' using errcode = '42501';
  end if;
  insert into public.template_authoring_turns (template_id, author_id, turn_id, prompt, reply)
    select new.id, auth.uid(), t.id, t.prompt, t.reply
    from jsonb_to_recordset(new.authoring_turns_input) as t(id uuid, prompt text, reply text)
    on conflict (template_id, author_id, turn_id) do nothing;
  new.authoring_turns_input := null;
  return new;
end;
$$;
revoke all on function public.store_template_authoring_turns() from public, anon, authenticated;
create trigger store_template_authoring_turns before insert or update of authoring_turns_input on public.activity_templates
for each row when (new.authoring_turns_input is not null) execute function public.store_template_authoring_turns();

-- Verify new-template scope or ownership of the exact edited row before a metered call.
create function public.can_author_template(p_template uuid, p_scope text, p_class uuid, p_institution uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select auth.uid() is not null and
    (p_scope = 'class') = (p_class is not null) and
    (p_scope = 'institution') = (p_institution is not null) and
    case when p_template is not null then exists (
      select 1 from public.activity_templates t where t.id = p_template and t.owner_scope = p_scope
        and t.owner_class_id is not distinct from p_class and t.institution_id is not distinct from p_institution
        and public.can_manage_activity_template(t)
    ) else case p_scope
      when 'user' then true
      when 'system' then public.is_platform_super_admin()
      when 'class' then public.is_class_co_teacher(p_class) or public.is_platform_super_admin()
      when 'institution' then public.is_institution_admin(p_institution) or public.is_platform_super_admin()
      else false end end
$$;
revoke all on function public.can_author_template from public, anon;
grant execute on function public.can_author_template to authenticated;
