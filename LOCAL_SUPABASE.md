# Supabase setup and duplication

## Fresh workstation

Clone the repository and follow the [quick start](README.md#run-locally). The npm lockfile supplies the Supabase CLI. The schema is in `supabase/migrations/` and the local fixtures are in `supabase/seed.sql`. A fresh install needs no cloud login, project link or schema pull.

- Run `npm run setup:local` to start Docker services, apply pending migrations and insert missing fixtures. The setup reads local connection details from the CLI and updates `.env.local`.
- Visit [Supabase Studio](http://127.0.0.1:54323) to inspect data. [Local email](http://127.0.0.1:54324) receives development authentication mail.
- Run `npx supabase stop` to keep data between sessions. Run `npx supabase start` to resume.
- **Destructive** ? `npm run reset:local` recreates the local database, including authentication, from migrations and fixtures and reimports keys. Back up work first. Never use these fixtures in a hosted database.

## Independent clones on one Docker host

Supabase identifies its containers and volumes by `project_id` in `supabase/config.toml`. Two checkouts with the same ID can share data. Before running the second setup, choose a unique ID using letters, numbers and hyphens. Stop the first stack or assign unique ports in the second config, including the shadow database and edge runtime inspector. Start with a fresh environment file and a separate encryption key. To run both apps, use `npm run dev -- -p 3001` and adjust the second Auth site URL and allowed redirects accordingly. Use separate browser profiles.

## Schema changes

Use `npx supabase migration new change_name`, edit the new SQL in `supabase/migrations/`, then run `npx supabase migration up --local`. Test reconstruction on a disposable instance. Commit the migration with the application changes. Reserve `db pull` for maintainers reconciling a known cloud schema discrepancy.

## Independent hosted deployment

1. Create an empty Supabase project. Run `npx supabase login` and `npx supabase link --project-ref YOUR_NEW_REF` in a separate checkout. Verify the destination with `npx supabase projects list`.
2. Review `npx supabase db push --dry-run`, then apply `npx supabase db push` to the new project. Exclude local seeds. Configure the deployed site URL and redirect allowlist in Auth.
3. Set `NEXT_PUBLIC_USE_LOCAL_SUPABASE=false`, `NEXT_PUBLIC_SUPABASE_PROD_URL`, `NEXT_PUBLIC_SUPABASE_PROD_ANON_KEY`, and server-only `SUPABASE_SERVICE_ROLE_KEY` in the hosting environment. Generate a fresh server-only `AI_CREDENTIALS_ENCRYPTION_KEY` with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Back it up securely. Set `AUDIO_RECORDING_STORAGE_ENABLED=false` until you configure storage.
4. Create a verified administrator account in Supabase Auth with a private password. In the new project's SQL editor, grant the initial administrator role using its verified Auth UUID. If there is no default institution, create one before adding classes.

```sql
insert into public.platform_super_admins (user_id)
values ('REPLACE_WITH_VERIFIED_AUTH_UUID'::uuid)
on conflict (user_id) do nothing;

insert into public.institutions (name, slug, status, is_default)
select 'Default Institution', 'default', 'active', true
where not exists (select 1 from public.institutions where is_default);
```

5. Build the app with the new environment, sign in through teacher login and open `/platform`. Activate Google with the new project's AI key, choose the [model defaults](DEVELOPMENT_SETUP.md#ai-configuration) and create the desired classes. The local importer never targets a hosted project. Use separate storage and credentials for [optional integrations](DEVELOPMENT_SETUP.md#external-services).
