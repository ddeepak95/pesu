/** Only the boolean result crosses the server/client boundary. */
export function recordingStorageEnabled(env: NodeJS.ProcessEnv = process.env) {
  const flag = env.AUDIO_RECORDING_STORAGE_ENABLED?.trim();
  if (flag && flag !== "true" && flag !== "false") {
    throw new Error("AUDIO_RECORDING_STORAGE_ENABLED must be true or false");
  }
  if (flag === "false") return false;
  const configured = Boolean(env.FIREBASE_STORAGE_BUCKET?.trim() && env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim());
  if (flag === "true" && !configured) {
    throw new Error("Recording storage requires FIREBASE_STORAGE_BUCKET and FIREBASE_SERVICE_ACCOUNT_BASE64");
  }
  return configured;
}
