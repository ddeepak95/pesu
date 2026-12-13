-- Existing attempts continue on the engine with which they started.
alter table public.submission_attempts
  add column conversation_mode text default 'standard'
  check (conversation_mode in ('standard', 'gemini-4-live'));
alter table public.submission_attempts alter column conversation_mode drop default;
