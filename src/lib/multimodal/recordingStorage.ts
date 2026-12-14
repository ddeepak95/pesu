/** Only the boolean result crosses the server/client boundary. */
export function recordingStorageEnabled(env: NodeJS.ProcessEnv = process.env) {
  const flag = env.AUDIO_RECORDING_STORAGE_ENABLED;
  if (flag && flag !== "true" && flag !== "false") {
    throw new Error("AUDIO_RECORDING_STORAGE_ENABLED must be true or false");
  }
  const enabled = flag ? flag === "true" : env.NEXT_PUBLIC_USE_LOCAL_SUPABASE !== "true";
  if (flag === "true" && (!env.FIREBASE_STORAGE_BUCKET?.trim() || !env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim())) {
    throw new Error("Recording storage requires FIREBASE_STORAGE_BUCKET and FIREBASE_SERVICE_ACCOUNT_BASE64");
  }
  return enabled;
}
