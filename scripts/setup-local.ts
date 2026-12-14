import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { parseEnv } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { providerKeys, seedPlatformAI } from "./seed-platform-ai-catalog";
import { recordingStorageEnabled } from "../src/lib/multimodal/recordingStorage";

const envPath = ".env.local";
const read = (file: string) => readFileSync(file, "utf8");

function command(program: string, args: string[], input?: string) {
  const result = spawnSync(program, args, { encoding: "utf8", input, maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) {
    // Supabase start/status can print local credentials. Never echo their stdout.
    const detail = result.stderr?.split(/\r?\n/).filter(line => /error|failed|cannot|denied/i.test(line)).slice(-3);
    throw new Error([program === "docker" ? "Check Docker is running and available." :
      "Supabase failed. Run npx supabase " + args.slice(1).join(" ") + " for details.", ...(detail ?? [])].join("\n"));
  }
  return result.stdout;
}

function supabase(...args: string[]) {
  return command(process.execPath, [require.resolve("supabase/dist/supabase.js"), ...args]);
}

async function promptKey() {
  if (!process.stdin.isTTY) throw new Error("Set GOOGLE_GENERATIVE_AI_API_KEY or GEMINI_API_KEY in .env.local.");
  const silent = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const rl = createInterface({ input: process.stdin, output: silent, terminal: true });
  process.stdout.write("Paste your Google AI API key (hidden), then press Enter: ");
  try {
    const key = (await rl.question("")).trim();
    if (!/^[\w.-]+$/.test(key)) throw new Error("Supply a Google AI API key.");
    return key;
  } finally {
    rl.close();
    console.log();
  }
}

async function main() {
  if (typeof parseEnv !== "function") throw new Error("Install Node.js 24 LTS and rerun npm ci.");
  const flags = process.argv.slice(2);
  const aiOnly = flags.includes("--ai-only");
  const reset = flags.includes("--reset");
  if (flags.some(f => !["--ai-only", "--reset", "--refresh-keys"].includes(f)) || (aiOnly && reset)) {
    throw new Error("Use --ai-only or --reset, optionally with --refresh-keys.");
  }
  const original = existsSync(envPath) ? read(envPath) : read("env.example");
  const file = parseEnv(original);
  for (const [name, value] of Object.entries(file)) process.env[name] ??= value;
  const env = process.env;
  if (env.NEXT_PUBLIC_USE_LOCAL_SUPABASE === "false" || (env.NEXT_PUBLIC_SUPABASE_LOCAL_URL &&
    !/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(env.NEXT_PUBLIC_SUPABASE_LOCAL_URL))) {
    throw new Error("Local setup requires NEXT_PUBLIC_USE_LOCAL_SUPABASE=true and a loopback local URL. Check .env.local.");
  }
  command("docker", ["info", "--format", "{{.ServerVersion}}"]);
  const updates: Record<string, string> = {};
  if (!providerKeys(env).google) {
    updates.GOOGLE_GENERATIVE_AI_API_KEY = env.GOOGLE_GENERATIVE_AI_API_KEY = await promptKey();
  }
  if (env.AI_CREDENTIALS_ENCRYPTION_KEY && Buffer.from(env.AI_CREDENTIALS_ENCRYPTION_KEY, "base64").length !== 32) {
    throw new Error("AI_CREDENTIALS_ENCRYPTION_KEY must encode 32 bytes in base64.");
  }
  env.NEXT_PUBLIC_USE_LOCAL_SUPABASE = "true";
  const recording = recordingStorageEnabled(env);
  if (!aiOnly) {
    console.log("Starting local Supabase. The first run downloads Docker images...");
    supabase("start");
    console.log(reset ? "Resetting local data..." : "Applying pending local migrations...");
    if (reset) supabase("db", "reset", "--local");
    else supabase("migration", "up", "--local");
  }
  const status = JSON.parse(supabase("status", "-o", "json"));
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(status.API_URL) || !status.ANON_KEY || !status.SERVICE_ROLE_KEY) {
    throw new Error("Could not verify the local Supabase URL and keys.");
  }
  const db = createClient(status.API_URL, status.SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  if (!aiOnly && !reset) {
    // Reapply the insert-if-missing fixtures to existing workstations as well.
    const id = read("supabase/config.toml").match(/^project_id\s*=\s*"([\w-]+)"/m)?.[1];
    if (!id) throw new Error("Cannot identify the local Supabase project.");
    command("docker", ["exec", "-i", "supabase_db_" + id, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1"], read("supabase/seed.sql"));
  }
  if (!env.AI_CREDENTIALS_ENCRYPTION_KEY) {
    const { data } = await db.from("ai_provider_activations").select("scope").not("encrypted_api_key", "is", null).limit(1).throwOnError();
    if (data.length) throw new Error("Restore AI_CREDENTIALS_ENCRYPTION_KEY to read the existing credentials.");
    updates.AI_CREDENTIALS_ENCRYPTION_KEY = env.AI_CREDENTIALS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  }
  Object.assign(updates, {
    NEXT_PUBLIC_USE_LOCAL_SUPABASE: "true", NEXT_PUBLIC_SUPABASE_LOCAL_URL: status.API_URL,
    NEXT_PUBLIC_SUPABASE_LOCAL_ANON_KEY: status.ANON_KEY, SUPABASE_LOCAL_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
  });
  let content = original;
  for (const [key, value] of Object.entries(updates)) {
    const pattern = new RegExp("^[ \\t]*(?:export +)?" + key + "\\s*=.*$", "gm");
    content = pattern.test(content) ? content.replace(pattern, () => key + "=" + value) : content.trimEnd() + "\n" + key + "=" + value + "\n";
  }
  if (content !== original || !existsSync(envPath)) writeFileSync(envPath, content, { mode: 0o600 });
  await seedPlatformAI(db, flags.includes("--refresh-keys"));
  if (aiOnly) return;
  await db.from("effective_assignments").select("assignment_id").eq("assignment_id", "demoa001").single().throwOnError();
  console.log("Recording storage", recording ? "enabled" : "disabled");
  console.log(`Start with npm run dev. Local demo accounts use password123 by default.
Student  http://localhost:3000/student/login   student@example.com
Activity http://localhost:3000/student/classes/seedc001/activity/demoa001
Teacher  http://localhost:3000/teacher/login   teacher@example.com
Admin    http://localhost:3000/teacher/login   admin@example.com -> http://localhost:3000/platform`);
}

main().catch(error => {
  console.error("Local setup failed.", error.message);
  process.exitCode = 1;
});
