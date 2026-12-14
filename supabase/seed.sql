begin;

-- Seed a default institution for local development.
-- Idempotent: only inserts when no default exists.
insert into public.institutions (id, name, slug, status, is_default)
select
  '00000000-0000-0000-0000-000000000001'::uuid,
  'Default Institution',
  'default',
  'active',
  true
where not exists (
  select 1 from public.institutions where is_default = true
);

-- Seed a deterministic local super admin user for email/password login.
-- GoTrue requires token columns to be '' (not NULL) when scanning auth.users.
insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  confirmation_token,
  recovery_token,
  email_change,
  email_change_token_new,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
select
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-0000-0000-000000000010'::uuid,
  'authenticated',
  'authenticated',
  'admin@example.com',
  extensions.crypt('password123', extensions.gen_salt('bf')),
  now(),
  '',
  '',
  '',
  '',
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb,
  now(),
  now()
where not exists (
  select 1
  from auth.users
  where id = '00000000-0000-0000-0000-000000000010'::uuid
);

insert into auth.identities (
  id,
  user_id,
  identity_data,
  provider,
  provider_id,
  last_sign_in_at,
  created_at,
  updated_at
)
select
  '00000000-0000-0000-0000-000000000011'::uuid,
  '00000000-0000-0000-0000-000000000010'::uuid,
  jsonb_build_object(
    'sub',
    '00000000-0000-0000-0000-000000000010',
    'email',
    'admin@example.com'
  ),
  'email',
  '00000000-0000-0000-0000-000000000010',
  now(),
  now(),
  now()
where not exists (
  select 1
  from auth.identities
  where user_id = '00000000-0000-0000-0000-000000000010'::uuid
    and provider = 'email'
);

insert into public.platform_super_admins (user_id)
values ('00000000-0000-0000-0000-000000000010'::uuid)
on conflict (user_id) do nothing;

-- Seed a deterministic teacher account (class owner for local dev).
insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  confirmation_token,
  recovery_token,
  email_change,
  email_change_token_new,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
select
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-0000-0000-000000000030'::uuid,
  'authenticated',
  'authenticated',
  'teacher@example.com',
  extensions.crypt('password123', extensions.gen_salt('bf')),
  now(),
  '',
  '',
  '',
  '',
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb,
  now(),
  now()
where not exists (
  select 1
  from auth.users
  where id = '00000000-0000-0000-0000-000000000030'::uuid
);

insert into auth.identities (
  id,
  user_id,
  identity_data,
  provider,
  provider_id,
  last_sign_in_at,
  created_at,
  updated_at
)
select
  '00000000-0000-0000-0000-000000000031'::uuid,
  '00000000-0000-0000-0000-000000000030'::uuid,
  jsonb_build_object(
    'sub',
    '00000000-0000-0000-0000-000000000030',
    'email',
    'teacher@example.com'
  ),
  'email',
  '00000000-0000-0000-0000-000000000030',
  now(),
  now(),
  now()
where not exists (
  select 1
  from auth.identities
  where user_id = '00000000-0000-0000-0000-000000000030'::uuid
    and provider = 'email'
);

-- Seed a deterministic student account.
insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  confirmation_token,
  recovery_token,
  email_change,
  email_change_token_new,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
select
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-0000-0000-000000000020'::uuid,
  'authenticated',
  'authenticated',
  'student@example.com',
  extensions.crypt('password123', extensions.gen_salt('bf')),
  now(),
  '',
  '',
  '',
  '',
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb,
  now(),
  now()
where not exists (
  select 1
  from auth.users
  where id = '00000000-0000-0000-0000-000000000020'::uuid
);

insert into auth.identities (
  id,
  user_id,
  identity_data,
  provider,
  provider_id,
  last_sign_in_at,
  created_at,
  updated_at
)
select
  '00000000-0000-0000-0000-000000000021'::uuid,
  '00000000-0000-0000-0000-000000000020'::uuid,
  jsonb_build_object(
    'sub',
    '00000000-0000-0000-0000-000000000020',
    'email',
    'student@example.com'
  ),
  'email',
  '00000000-0000-0000-0000-000000000020',
  now(),
  now(),
  now()
where not exists (
  select 1
  from auth.identities
  where user_id = '00000000-0000-0000-0000-000000000020'::uuid
    and provider = 'email'
);

-- Seed one class owned by the seeded teacher.
insert into public.classes (
  id,
  name,
  class_id,
  created_by,
  status,
  preferred_language,
  institution_id
)
values (
  '00000000-0000-0000-0000-000000000100'::uuid,
  'Introduction to AI-Assisted Learning',
  'seedc001',
  '00000000-0000-0000-0000-000000000030'::uuid,
  'active',
  'en',
  '00000000-0000-0000-0000-000000000001'::uuid
)
on conflict (class_id) do nothing;

insert into public.class_teachers (class_id, teacher_id, role)
select
  c.id,
  '00000000-0000-0000-0000-000000000030'::uuid,
  'owner'
from public.classes c
where c.class_id = 'seedc001'
on conflict (class_id, teacher_id)
do nothing;

-- Enroll seeded student in the seeded class.
insert into public.class_students (class_id, student_id, status)
select
  c.id,
  '00000000-0000-0000-0000-000000000020'::uuid,
  'active'
from public.classes c
where c.class_id = 'seedc001'
on conflict (class_id, student_id) do nothing;

-- Keep the system template linked so its teaching and evaluation prompts stay current.
insert into public.assignments (
  assignment_id, class_id, created_by, title, activity_type, activity_template_id,
  assessment_mode, status, preferred_language, max_attempts, total_points, questions,
  feedback_requires_approval, batch_grade_release, activity_definition_snapshot,
  bot_prompt_config, evaluation_prompt, feedback_focus, file_submission_config
)
select 'demoa001', c.id, c.created_by, 'Learn with an AI Tutor - Why Do We Forget?',
  'learning', t.id,
  'multimodal', 'active', 'en', 3, 10,
  '[{
    "id": "00000000-0000-4000-8000-000000000101",
    "order": 1,
    "prompt": "Imagine you study something today but forget most of it next week. Why do you think this happens, and what could you do to remember it better?",
    "supporting_content": "",
    "total_points": 10,
    "rubric": [
      {"item": "Explains why forgetting happens", "points": 3},
      {"item": "Identifies effective learning strategies", "points": 4},
      {"item": "Applies a strategy to a personal example", "points": 3}
    ]
  }]'::jsonb, false, false, t.definition,
  (defaults.config->'bot_prompt_config') || '{"multimodal_interaction":{"input":{"modes":["audio","text"]},"output":{"speechMode":"automatic"}}}'::jsonb,
  defaults.config->>'evaluation_prompt', defaults.config->'feedback_focus', defaults.config->'file_submission_config'
from public.classes c
join public.activity_templates t on t.id = '11111111-1111-4111-8111-000000000001'::uuid
cross join lateral (select assignment_template_internal.defaults(t.definition, 'multimodal') as config) defaults
where c.class_id = 'seedc001'
on conflict (assignment_id) do nothing;

-- Student visibility is granted through the enrolled group's content list.
insert into public.content_items (
  content_item_id, class_id, class_group_id, type, ref_id, position, created_by, status
)
select 'demoi001', c.id, m.group_id, 'formative_assignment', a.id, 0, a.created_by, 'active'
from public.classes c
join public.assignments a on a.class_id = c.id and a.assignment_id = 'demoa001'
join public.class_group_memberships m on m.class_id = c.id
  and m.student_id = '00000000-0000-0000-0000-000000000020'::uuid
where c.class_id = 'seedc001'
on conflict (content_item_id) do nothing;

-- Seed institution-owned default class settings for the default institution.
-- Mirrors buildInstitutionScaffoldRows() (src/lib/settings/scaffold.ts): rows
-- must exist WITH the correct lock columns so institution admins can manage the
-- default and class admins can override. Idempotent (do nothing on conflict).
insert into public.setting_values (
  scope, scope_id, key, value, allow_admin_edit, allow_child_override, updated_by
)
values
  (
    'institution',
    '00000000-0000-0000-0000-000000000001'::uuid,
    'allowed_content_types',
    '["formative_assignment", "learning_content"]'::jsonb,
    true,
    true,
    '00000000-0000-0000-0000-000000000010'::uuid
  ),
  (
    'institution',
    '00000000-0000-0000-0000-000000000001'::uuid,
    'show_students_analytics_tab',
    'false'::jsonb,
    true,
    true,
    '00000000-0000-0000-0000-000000000010'::uuid
  )
on conflict (scope, scope_id, key) do nothing;

-- Repair seeded users created before token columns were set (GoTrue login fix).
update auth.users
set
  confirmation_token = coalesce(confirmation_token, ''),
  recovery_token = coalesce(recovery_token, ''),
  email_change = coalesce(email_change, ''),
  email_change_token_new = coalesce(email_change_token_new, '')
where id in (
  '00000000-0000-0000-0000-000000000010'::uuid,
  '00000000-0000-0000-0000-000000000020'::uuid,
  '00000000-0000-0000-0000-000000000030'::uuid
);

commit;

