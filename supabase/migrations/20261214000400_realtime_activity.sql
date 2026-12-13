-- A configured Live model can serve opted-in activities under a Standard default.
alter table public.ai_function_bindings add column standard_by_default boolean not null default false;
alter table public.submission_attempts drop constraint submission_attempts_conversation_mode_check;
alter table public.submission_attempts add constraint submission_attempts_conversation_mode_check
  check (conversation_mode in ('standard', 'gemini-4-live', 'gemini-4-live-hands-free'));
