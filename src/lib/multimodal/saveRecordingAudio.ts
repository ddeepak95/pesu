import { setTimeout as delay } from "node:timers/promises";
import { getStorageBucket } from "@/lib/firebase-admin";

const transientCodes = new Set(["ECONNRESET", "EPIPE", "ETIMEDOUT", "EAI_AGAIN", "408", "429", "500", "502", "503", "504"]);

function isTransientStorageError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = "code" in error ? String(error.code) : "";
  return transientCodes.has(code) || /socket hang up/i.test(error.message) ||
    (error.cause instanceof Error && transientCodes.has(String((error.cause as NodeJS.ErrnoException).code)));
}

export async function saveRecordingAudio(path: string, bytes: Buffer, contentType: string) {
  const file = getStorageBucket().file(path);
  for (let attempt = 1; ; attempt++) {
    try {
      await file.save(bytes, {
        contentType,
        resumable: false,
        predefinedAcl: "publicRead",
        metadata: { cacheControl: "private, max-age=0" },
      });
      return file.publicUrl();
    } catch (error) {
      if (attempt >= 3 || !isTransientStorageError(error)) throw error;
      await delay(300 * 2 ** (attempt - 1) + Math.random() * 200);
    }
  }
}
