-- Content revisions are immutable. The live revision stays on activity_templates.
alter table public.activity_templates
  add column version integer not null default 1,
  add column version_started_at timestamptz not null default now(),
  add column version_author uuid;

create table public.activity_template_versions (
  template_id uuid not null references public.activity_templates on delete cascade,
  version integer not null,
  name text not null,
  description text,
  definition jsonb not null,
  version_started_at timestamptz not null,
  version_author uuid,
  primary key (template_id, version)
);

alter table public.activity_template_versions enable row level security;
revoke all on public.activity_template_versions from public, anon, authenticated;
grant select on public.activity_template_versions to authenticated;

create function public.can_manage_activity_template(t public.activity_templates)
returns boolean language sql stable security invoker set search_path = '' as $$
  select (t.owner_scope = 'user' and t.owner_user_id = auth.uid())
      or (t.owner_scope = 'class' and public.is_class_co_teacher(t.owner_class_id))
      or (t.owner_scope = 'institution' and public.is_institution_admin(t.institution_id))
      or public.is_platform_super_admin()
$$;
create policy template_managers_read_versions on public.activity_template_versions
for select to authenticated using (exists (
  select 1 from public.activity_templates t
  where t.id = template_id and public.can_manage_activity_template(t)
));

create view public.activity_template_history with (security_invoker = true) as
select * from public.activity_template_versions
union all
select id, version, name, description, definition, version_started_at, version_author
from public.activity_templates t where public.can_manage_activity_template(t);
revoke all on public.activity_template_history from public, anon, authenticated;
grant select on public.activity_template_history to authenticated;

create function public.version_activity_template() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
  elsif (new.name, new.description, new.definition) is distinct from
        (old.name, old.description, old.definition) then
    insert into public.activity_template_versions values
      (old.id, old.version, old.name, old.description, old.definition,
       old.version_started_at, old.version_author);
    new.version := old.version + 1;
  else
    new.version := old.version;
    new.version_started_at := old.version_started_at;
    new.version_author := old.version_author;
    return new;
  end if;
  new.version_started_at := clock_timestamp();
  new.version_author := auth.uid();
  return new;
end $$;
revoke all on function public.version_activity_template() from public, anon, authenticated;
create trigger version_activity_template before insert or update on public.activity_templates
for each row execute function public.version_activity_template();

alter table public.assignments
  drop constraint assignments_activity_template_id_fkey,
  add foreign key (activity_template_id) references public.activity_templates(id) on delete restrict,
  alter column assessment_mode drop not null,
  alter column use_star_display drop not null,
  add column template_overrides jsonb,
  add column template_reset_paths text[] check (template_reset_paths is null),
  add check (activity_template_id is not null or (assessment_mode is not null and use_star_display is not null)),
  add check (template_overrides->>'assessment_mode' in ('voice','text_chat','multimodal','static_text'));

-- Keep the privileged projection out of both the API schemas and clients' SQL
-- namespace. Only the invoker view below joins it to RLS-visible assignments.
create schema assignment_template_internal;
revoke all on schema assignment_template_internal from public, anon, authenticated;
create view assignment_template_internal.sources as
select id, definition from public.activity_templates;
grant select on assignment_template_internal.sources to anon, authenticated, service_role;

-- Nested objects inherit per key. Arrays are single teacher-editable values.
create function assignment_template_internal.difference(actual jsonb, baseline jsonb, prior jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare result jsonb;
begin
  if actual = baseline and prior is null then return null; end if;
  if jsonb_typeof(actual) = 'object' and jsonb_typeof(baseline) = 'object' then
    select jsonb_object_agg(key, delta) into result from (
      select key, assignment_template_internal.difference(value, baseline -> key, prior -> key) delta
      from jsonb_each(actual)
    ) fields where delta is not null;
    return result;
  end if;
  if actual = baseline and actual is distinct from prior then return null; end if;
  return actual;
end $$;

create function assignment_template_internal.overlay(base jsonb, overrides jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare result jsonb;
begin
  if overrides is null then return base; end if;
  if jsonb_typeof(base) = 'object' and jsonb_typeof(overrides) = 'object' then
    select jsonb_object_agg(key, assignment_template_internal.overlay(base -> key, value))
    into result from jsonb_each(overrides);
    return base || coalesce(result, '{}'::jsonb);
  end if;
  return overrides;
end $$;

create function assignment_template_internal.defaults(d jsonb, mode text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  mm jsonb := d #> '{defaults,multimodal}';
  bot jsonb := jsonb_build_object('system_prompt', d->'systemPrompt',
                                  'conversation_start', d->'conversationStart');
  actions jsonb;
begin
  if mode = 'multimodal' and mm is not null then
    actions := jsonb_strip_nulls(jsonb_build_object('availableActions', mm->'availableActions'));
    if mm ? 'languageSupportEnabled' then
      actions := actions || jsonb_build_object('languageSupport',
        jsonb_build_object('enabled', mm->'languageSupportEnabled'));
    end if;
    bot := bot || jsonb_strip_nulls(jsonb_build_object(
      'multimodal_actions', nullif(actions, '{}'::jsonb),
      'multimodal_interaction', mm->'interactionConfig'));
  end if;
  return jsonb_build_object(
    'bot_prompt_config', bot,
    'assessment_mode', coalesce(d #>> '{defaults,interactionType}', 'voice'),
    'use_star_display', coalesce((d #>> '{defaults,display,useStarDisplay}')::boolean, false),
    'evaluation_prompt', d->'evaluationPrompt',
    'feedback_focus', d->'defaultFeedbackFocusAreas',
    'file_submission_config', jsonb_build_object(
      'required', coalesce((d #>> '{defaults,fileSubmission,required}')::boolean, false),
      'allow_multiple', false, 'allowed_file_types', jsonb_build_array('.pdf')));
end $$;

-- The editor submits the definition it actually displayed. Diff against that
-- baseline, even when another user has since edited the live template.
create function public.compact_assignment_template() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actual jsonb;
  baseline jsonb;
  prior jsonb;
  reset_path text;
begin
  -- Keep existing overrides that now happen to equal an inherited value,
  -- unless the teacher explicitly reset that setting in the editor.
  if tg_op = 'UPDATE' and old.activity_template_id = new.activity_template_id then
    prior := old.template_overrides;
    foreach reset_path in array coalesce(new.template_reset_paths, '{}'::text[]) loop
      prior := prior #- string_to_array(reset_path, '.');
    end loop;
  end if;
  new.template_reset_paths := null;
  if new.activity_template_id is null then
    new.template_overrides := null;
    return new;
  end if;
  actual := jsonb_build_object(
    'bot_prompt_config', new.bot_prompt_config, 'assessment_mode', new.assessment_mode,
    'evaluation_prompt', new.evaluation_prompt, 'feedback_focus', new.feedback_focus,
    'use_star_display', new.use_star_display, 'file_submission_config', coalesce(new.file_submission_config, '{"required":false}'::jsonb));
  -- Without a known baseline retain the assignment's settings as explicit overrides.
  if new.activity_definition_snapshot ?& array['systemPrompt','conversationStart','evaluationPrompt','defaultFeedbackFocusAreas'] then
    baseline := assignment_template_internal.defaults(new.activity_definition_snapshot, new.assessment_mode);
  end if;
  new.template_overrides := coalesce(assignment_template_internal.difference(actual, baseline, prior), '{}');
  new.activity_definition_snapshot := null;
  new.template_synced_at := null;
  new.bot_prompt_config := null;
  new.evaluation_prompt := null;
  new.feedback_focus := null;
  new.file_submission_config := null;
  new.assessment_mode := null;
  new.use_star_display := null;
  return new;
end $$;
revoke all on function public.compact_assignment_template() from public, anon, authenticated;
create trigger compact_assignment_template before insert or update of activity_definition_snapshot
on public.assignments for each row execute function public.compact_assignment_template();

update public.assignments set activity_definition_snapshot = activity_definition_snapshot
where activity_template_id is not null;

-- A teacher must be able to select a template before making its content
-- available through an assignment. Existing private/archived links keep working.
create function public.check_assignment_template_link() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.activity_template_id is not null and
     (tg_op = 'INSERT' or old.activity_template_id is distinct from new.activity_template_id) and
     not exists (select 1 from public.activity_templates where id = new.activity_template_id) then
    raise exception 'Activity template unavailable' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger check_assignment_template_link before insert or update of activity_template_id
on public.assignments for each row execute function public.check_assignment_template_link();

create function assignment_template_internal.settings(definition jsonb, overrides jsonb)
returns jsonb language sql immutable security definer set search_path = '' as $$
  select assignment_template_internal.overlay(
    assignment_template_internal.defaults(definition, coalesce(overrides->>'assessment_mode',
      definition #>> '{defaults,interactionType}', 'voice')), overrides)
$$;

-- Keep identity/filter columns directly selectable for indexed lookups. The
-- public read shape matches assignments, including the resolved definition.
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
  execute format('create view public.effective_assignments with (security_invoker=true) as
    select %s from public.assignments a
    left join assignment_template_internal.sources t on t.id = a.activity_template_id
    left join lateral jsonb_populate_record(null::public.assignments,
      assignment_template_internal.settings(t.definition, a.template_overrides)) effective
    on t.id is not null', columns);
end $$;
revoke all on public.effective_assignments from public, anon, authenticated, service_role;
grant select on public.effective_assignments to anon, authenticated, service_role;
comment on column public.assignments.activity_template_id is 'Live parent template. Null for independent legacy assignments.';
comment on column public.assignments.activity_definition_snapshot is 'Stored only on unlinked activities. Linked writes use it as the editor baseline; effective_assignments resolves the live definition.';

-- PostgREST computed field for mutation responses. VOLATILE lets the SELECT
-- see the row just written by the same command. Resolve under the caller's RLS.
create function public.resolved_assignment(a public.assignments)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select to_jsonb(e) from public.effective_assignments e where e.id = a.id
$$;
