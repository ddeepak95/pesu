/** Gemini takes one complete utterance per request. Other fallback providers
 * can start speaking while the tutor is still writing its reply. */
export function bufferTurnSpeech(
  providerId: string,
  synthesize: (text: string, continuing: boolean) => Promise<void>,
) {
  let pending = "";
  async function flush(continuing: boolean) {
    const text = pending.trim();
    pending = "";
    if (text) await synthesize(text, continuing);
  }

  return {
    async append(delta: string) {
      pending += delta;
      if (providerId === "google") return;
      const text = pending.trim();
      if (text.length >= 120 || /[.!?]["')\]]?$/.test(text)) await flush(true);
    },
    finish: () => flush(false),
  };
}
