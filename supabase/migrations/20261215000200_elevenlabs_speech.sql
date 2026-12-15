alter table public.ai_provider_activations drop constraint ai_provider_activations_provider_check,
  add constraint ai_provider_activations_provider_check check (provider_id in ('google','openai','cartesia','sarvam','elevenlabs'));
alter table public.ai_function_bindings drop constraint ai_function_bindings_provider_check,
  add constraint ai_function_bindings_provider_check check (provider_id in ('google','openai','cartesia','sarvam','elevenlabs'));

create table public.speech_capacity (
  pool text primary key,
  observed_limit integer,
  observed_at timestamptz,
  cooldown_until timestamptz
);
create table public.speech_leases (
  pool text references public.speech_capacity,
  id uuid,
  weight integer not null check (weight > 0),
  expires_at timestamptz not null,
  primary key (pool,id)
);
alter table public.speech_capacity enable row level security;
alter table public.speech_leases enable row level security;
revoke all on public.speech_capacity, public.speech_leases from public, anon, authenticated;
grant select, insert, update, delete on public.speech_capacity, public.speech_leases to service_role;

-- Serialize admission on the pool row. Return zero for success or milliseconds until retry.
create function public.speech_slot(p_pool text, p_id uuid, p_action text,
  p_limit int default null, p_default int default 1, p_weight int default 1,
  p_observed int default null, p_wait int default 0)
returns integer language plpgsql set search_path = public, pg_temp as $$
declare
  state speech_capacity;
  capacity int;
begin
  insert into speech_capacity(pool) values (p_pool) on conflict do nothing;
  select * into state from speech_capacity where pool=p_pool for update;
  delete from speech_leases where pool=p_pool and expires_at <= clock_timestamp();
  if p_action='release' then
    delete from speech_leases where pool=p_pool and id=p_id;
    if p_observed > 0 or p_wait > 0 then
      update speech_capacity set
        observed_limit=coalesce(p_observed,observed_limit),
        observed_at=case when p_observed > 0 then now() else observed_at end,
        cooldown_until=greatest(cooldown_until,now()+p_wait*interval '1 millisecond')
      where pool=p_pool;
    end if;
    return 0;
  elsif p_action='renew' then
    update speech_leases set expires_at=clock_timestamp()+interval '45 seconds' where pool=p_pool and id=p_id;
    return case when found then 0 else -1 end;
  elsif p_action <> 'acquire' then
    raise exception 'Unknown speech slot action';
  end if;
  if state.cooldown_until > now() then
    return ceil(extract(epoch from state.cooldown_until-now())*1000)::int;
  end if;
  capacity := coalesce(p_limit,case when state.observed_at > now()-interval '1 hour' then state.observed_limit end,p_default);
  if (select coalesce(sum(weight),0) from speech_leases where pool=p_pool) + p_weight > capacity then
    return 200;
  end if;
  insert into speech_leases values (p_pool,p_id,p_weight,clock_timestamp()+interval '45 seconds');
  return 0;
end $$;
revoke all on function public.speech_slot from public, anon, authenticated;
grant execute on function public.speech_slot to service_role;
