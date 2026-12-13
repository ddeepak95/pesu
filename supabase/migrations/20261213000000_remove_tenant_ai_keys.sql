-- Drain old app instances before applying this migration and serving the new release.
begin;

-- Existing own-key activations already have use_platform_default = false.
-- Keep their explicit Off row, and preserve inheritance on all other rows.
alter table public.ai_provider_activations disable trigger ai_provider_activations_enforce_policy_trg;
update public.ai_provider_activations
set is_active = false, encrypted_api_key = null, key_hint = null
where scope <> 'platform'
  and (is_active or encrypted_api_key is not null or key_hint is not null);
alter table public.ai_provider_activations enable trigger ai_provider_activations_enforce_policy_trg;

alter table public.ai_provider_activations
  add constraint ai_provider_keys_platform_only
  check (scope = 'platform' or (not is_active and encrypted_api_key is null and key_hint is null));

create or replace function public.seed_class_ai_credit_wallet()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_wallet_id uuid;
  v_default_credits numeric(14,4);
begin
  if NEW.institution_id is null then
    return NEW;
  end if;

  select default_class_wallet_credits into v_default_credits
  from public.ai_institution_settings
  where institution_id = NEW.institution_id;

  if v_default_credits is not null then
    insert into public.ai_credit_wallets (institution_id, class_id, enforcement)
    values (NEW.institution_id, NEW.id, 'block')
    returning id into v_wallet_id;

    insert into public.ai_credit_transactions (wallet_id, type, credits, note)
    values (v_wallet_id, 'allocation', v_default_credits, 'Default class spending cap on class creation');

    insert into public.ai_credit_balances (wallet_id, balance)
    values (v_wallet_id, v_default_credits);
  end if;

  return NEW;
end;
$$;

alter table public.ai_credit_wallets
  drop column count_institution_byok,
  drop column count_class_byok;

alter table public.ai_institution_settings
  drop column default_class_count_institution_byok,
  drop column default_class_count_class_byok;

commit;
