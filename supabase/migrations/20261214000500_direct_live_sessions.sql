-- Each hands-free attempt can hold one browser connection, including across app instances.
create table public.realtime_browser_leases (
  attempt_id uuid primary key references public.submission_attempts(id) on delete cascade,
  lease_id uuid not null,
  invocation_id uuid references public.ai_invocations(id) on delete set null,
  expires_at timestamptz not null
);
alter table public.realtime_browser_leases enable row level security;
revoke all on public.realtime_browser_leases from public, anon, authenticated;
grant all on public.realtime_browser_leases to service_role;

create function public.claim_realtime_browser_lease(p_attempt uuid, p_lease uuid)
returns boolean language sql set search_path = '' as $$
  with claimed as (
    insert into public.realtime_browser_leases as lease (attempt_id, lease_id, expires_at)
    values (p_attempt, p_lease, now() + interval '2 minutes')
    on conflict (attempt_id) do update set lease_id = excluded.lease_id,
      expires_at = excluded.expires_at, invocation_id = null
    where lease.expires_at <= now()
    returning 1
  ) select exists(select from claimed)
$$;
revoke all on function public.claim_realtime_browser_lease(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_realtime_browser_lease(uuid, uuid) to service_role;
