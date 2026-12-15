import type { SupabaseClient } from "@supabase/supabase-js";
import { PLATFORM_SCOPE_ID } from "../src/lib/ai/credentials/constants";
import { decryptApiKey, encryptApiKey, keyHintFromPlaintext } from "../src/lib/ai/credentials/crypto";
import { createDefaultReasoningForModel, getModelEntry } from "../src/lib/ai/catalog/helpers";
import { GEMINI_LIVE_MODEL } from "../src/lib/multimodal/conversationMode";

const scope = { scope: "platform", scope_id: PLATFORM_SCOPE_ID };
const admin = "00000000-0000-0000-0000-000000000010";

export const defaults = {
  text: "gemini-3.8-flash",
  speech_to_text: "gemini-transcribe-1",
  text_to_speech: "gemini-3.8-flash-lite-tts",
  realtime_dialogue: GEMINI_LIVE_MODEL,
};

export function providerKeys(env: Record<string, string | undefined>) {
  return {
    google: env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() || env.GEMINI_API_KEY?.trim(),
    openai: env.OPENAI_API_KEY?.trim(),
    cartesia: env.CARTESIA_API_KEY?.trim(),
    elevenlabs: env.ELEVENLABS_API_KEY?.trim(),
    sarvam: env.SARVAM_API_KEY?.trim(),
  };
}

// Metadata only. This cannot guarantee quota for an actual Live session.
async function checkModels(key: string, models: string[]) {
  await Promise.all([...new Set(models)].map(async (model) => {
    try {
      const result = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model), {
        headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(10000), redirect: "error",
      });
      if (!result.ok) {
        const reason = result.status === 429 ? "check quota" : result.status === 404
          ? "check model availability in Platform AI settings" : "check Google key, project access and billing";
        console.warn(`Google could not confirm ${model} (HTTP ${result.status}). Please ${reason}.`);
      } else console.log("Google returned model metadata for", model);
    } catch {
      console.warn("Cannot verify Google model. Check connectivity and project access for", model);
    }
  }));
}

export async function seedPlatformAI(db: SupabaseClient, refresh: boolean) {
  const keys = providerKeys(process.env);
  if (!keys.google) throw new Error("A Google AI key is required.");
  const { data: existing } = await db.from("ai_provider_activations")
    .select("provider_id, encrypted_api_key, is_active").match(scope).throwOnError();
  const audit = { ...scope, updated_by: admin, updated_at: new Date().toISOString() };
  let activeGoogle: string | undefined;
  for (const [provider_id, value] of Object.entries(keys)) {
    if (!value) continue;
    const prior = existing.find(row => row.provider_id === provider_id);
    if (prior && !refresh) {
      console.log("Preserved", provider_id, prior.is_active ? "activation" : "(disabled)");
      if (provider_id === "google" && prior.is_active) {
        try { activeGoogle = decryptApiKey(prior.encrypted_api_key); }
        catch { throw new Error("Cannot decrypt the existing Google key. Restore AI_CREDENTIALS_ENCRYPTION_KEY or use --refresh-keys."); }
      }
      continue;
    }
    await db.from("ai_provider_activations").upsert({
      ...audit, provider_id, use_platform_default: false, is_active: true,
      encrypted_api_key: encryptApiKey(value), key_hint: keyHintFromPlaintext(value),
    }, { onConflict: "scope,scope_id,provider_id" }).throwOnError();
    if (provider_id === "google") activeGoogle = value;
    console.log("Imported", provider_id);
  }

  // All text subfunctions inherit the parent unless an admin has overridden them.
  const bindings = Object.entries(defaults).map(([binding_key, model_id]) => {
    const model = getModelEntry(model_id);
    if (model?.providerId !== "google" || model.status !== "available") {
      throw new Error("Update the setup default for " + binding_key);
    }
    return { ...audit, binding_key, provider_id: "google", model_id,
      reasoning_json: createDefaultReasoningForModel(model_id) ?? null, standard_by_default: false };
  });
  await db.from("ai_function_bindings").upsert(bindings, {
    onConflict: "scope,scope_id,binding_key", ignoreDuplicates: true,
  }).throwOnError();
  const { data } = await db.from("ai_function_bindings").select("binding_key,model_id,provider_id")
    .match(scope).throwOnError();
  for (const row of data) console.log(row.binding_key, "->", row.model_id);
  if (activeGoogle) await checkModels(activeGoogle, data.filter(row => row.provider_id === "google").map(row => row.model_id));
  else console.warn("Google is disabled. Enable it in platform settings to use the demo.");
}
