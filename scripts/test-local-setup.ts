import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { defaults, providerKeys } from "./seed-platform-ai-catalog";
import { getModelEntry, resolveFunctionBinding } from "../src/lib/ai/catalog/helpers";
import { createDefaultLocalAiSettings } from "../src/lib/ai/catalog/defaults";
import { CATALOG_FUNCTIONS } from "../src/lib/ai/catalog/data";
import { conversationMode, GEMINI_LIVE_MODEL } from "../src/lib/multimodal/conversationMode";
import { recordingStorageEnabled } from "../src/lib/multimodal/recordingStorage";

test("Google aliases have predictable precedence and optional keys are trimmed", () => {
  assert.equal(providerKeys({ GOOGLE_GENERATIVE_AI_API_KEY: "  ", GEMINI_API_KEY: "abc" }).google, "abc");
  assert.deepEqual(providerKeys({
    GOOGLE_GENERATIVE_AI_API_KEY: "g", GEMINI_API_KEY: "ignored",
    OPENAI_API_KEY: " o ", ELEVENLABS_API_KEY: " e ", SARVAM_API_KEY: " s", CARTESIA_API_KEY: "c",
  }), { google: "g", openai: "o", elevenlabs: "e", sarvam: "s", cartesia: "c" });
});

test("Google defaults cover all compatible capabilities and inherited text functions", () => {
  const state = createDefaultLocalAiSettings("platform");
  for (const [key, modelId] of Object.entries(defaults)) {
    const model = getModelEntry(modelId)!;
    const fn = CATALOG_FUNCTIONS.find(entry => entry.key === key)!;
    assert.equal(model.providerId, "google");
    assert.equal(model.status, "available");
    assert.ok(fn.requiredTasks.every(task => model.tasks.includes(task)));
    state.functions[key] = { providerId: "google", modelId };
    for (const child of fn.subFunctions ?? []) {
      assert.equal(resolveFunctionBinding(state, key, child.key)?.modelId, modelId);
    }
  }
  assert.equal(conversationMode(state.functions.realtime_dialogue), GEMINI_LIVE_MODEL);
});

test("recording follows Firebase configuration independently of the Supabase target", () => {
  for (const target of ["true", "false"]) {
    const env = { NODE_ENV: "test" as const, NEXT_PUBLIC_USE_LOCAL_SUPABASE: target };
    const configured = { ...env, FIREBASE_STORAGE_BUCKET: "bucket", FIREBASE_SERVICE_ACCOUNT_BASE64: "configured" };
    assert.equal(recordingStorageEnabled(env), false);
    assert.equal(recordingStorageEnabled(configured), true);
    assert.equal(recordingStorageEnabled({ ...configured, FIREBASE_STORAGE_BUCKET: " " }), false);
    assert.equal(recordingStorageEnabled({ ...configured, FIREBASE_SERVICE_ACCOUNT_BASE64: "" }), false);
    assert.equal(recordingStorageEnabled({ ...configured, AUDIO_RECORDING_STORAGE_ENABLED: "false" }), false);
  }
});

test("explicit recording enablement validates required configuration", () => {
  const enabled = { NODE_ENV: "test" as const, AUDIO_RECORDING_STORAGE_ENABLED: "true", FIREBASE_STORAGE_BUCKET: "bucket" };
  assert.throws(() => recordingStorageEnabled({ ...enabled, FIREBASE_SERVICE_ACCOUNT_BASE64: "" }), /FIREBASE/);
  assert.equal(recordingStorageEnabled({ ...enabled, FIREBASE_SERVICE_ACCOUNT_BASE64: "configured" }), true);
  assert.throws(() => recordingStorageEnabled({ ...enabled, AUDIO_RECORDING_STORAGE_ENABLED: "yes" }), /true or false/);
});

test("setup rejects hosted targets before Docker or database access", () => {
  for (const [mode, url] of [["false", "http://127.0.0.1:54321"], ["true", "https://example.supabase.co"]]) {
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "scripts/setup-local.ts"], {
      env: { ...process.env, NEXT_PUBLIC_USE_LOCAL_SUPABASE: mode, NEXT_PUBLIC_SUPABASE_LOCAL_URL: url, PATH: "" },
      encoding: "utf8",
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Local setup requires/);
  }
});
