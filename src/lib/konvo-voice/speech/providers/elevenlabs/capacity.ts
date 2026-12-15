import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { createServiceRoleClient } from "@/lib/supabase-server";

const defaults = { dialogue: 14, flash: 4, stt: 8 };
type Pool = keyof typeof defaults;

export class SpeechFailure extends Error {
  readonly responseHeaders;
  constructor(readonly statusCode: number, wait = 0) {
    super(statusCode === 429 ? "Speech is busy. Please retry shortly."
      : statusCode === 402 ? "ElevenLabs quota exhausted. Contact your administrator."
      : [401,403].includes(statusCode) ? "Check ElevenLabs credentials and permissions."
      : "ElevenLabs speech request failed.");
    this.responseHeaders = wait ? { "retry-after": String(wait / 1000) } : {};
  }
}

export function speechFailure(error: unknown, attempt: number) {
  const e = error as { statusCode?: number; body?: unknown; rawResponse?: { headers: Headers } };
  const detail = JSON.stringify(e?.body ?? "");
  if (/quota_exceeded|insufficient_credits/.test(detail)) return new SpeechFailure(402);
  const status = /too_many_concurrent_requests|system_busy|rate_limit/.test(detail) ? 429 : e?.statusCode;
  const retry = e?.rawResponse?.headers?.get("retry-after");
  const ms = retry && (Number.isFinite(+retry) ? +retry * 1000 : Date.parse(retry) - Date.now());
  const delay = Math.max(Number(ms) || 0, 300 * 2 ** attempt + Math.random() * 150);
  return new SpeechFailure(status ?? 502, status === 429 || status === 503 ? Math.ceil(delay) : 0);
}

export function audioWeight(ms?: number | null) {
  return ms && ms > 0 ? Math.min(3, Math.ceil(ms / 480000)) : 3;
}

type Run = { signal: AbortSignal; observe: (headers: Headers) => void; queuedMs: number };

export async function* limited<T>(key: string, kind: Pool, weight: number, signal: AbortSignal | undefined,
  generate: (run: Run) => AsyncIterable<T>) {
  const db = createServiceRoleClient();
  const account = process.env.ELEVENLABS_ACCOUNT_GROUP?.trim() || key;
  const pool = "elevenlabs:" + createHash("sha256").update(account).digest("hex") + ":" + kind;
  const override = Number(process.env["ELEVENLABS_" + kind.toUpperCase() + "_LIMIT"]);
  const start = Date.now();
  const deadline = start + 5000;
  for (let attempt = 0; ; attempt++) {
    const id = randomUUID();
    let observed: number | undefined;
    let cooldown = 0;
    async function slot(action: string) {
      const { data, error } = await db.rpc("speech_slot", {
        p_pool: pool, p_id: id, p_action: action, p_weight: weight, p_default: defaults[kind],
        p_limit: Number.isSafeInteger(override) && override > 0 ? override : null,
        p_observed: observed ?? null, p_wait: cooldown,
      });
      if (error || typeof data !== "number" || data < 0) throw new SpeechFailure(503);
      return data;
    }
    while (true) {
      signal?.throwIfAborted();
      const wait = await slot("acquire");
      if (!wait) break;
      if (Date.now() + wait > deadline) throw new SpeechFailure(429, wait);
      await sleep(wait + Math.random() * 75, undefined, { signal });
    }
    const queuedMs = Date.now() - start;
    if (attempt || queuedMs > 200) console.info("Speech capacity wait", { kind, queuedMs, attempt });
    const controller = new AbortController();
    const current = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const timer = setInterval(() => void slot("renew").catch(() => controller.abort()), 15000);
    let emitted = false;
    try {
      current.throwIfAborted();
      for await (const part of generate({
        signal: current, queuedMs,
        observe(headers) {
          const max = Number(headers.get("maximum-concurrent-requests"));
          if (Number.isSafeInteger(max) && max > 0 && kind !== "dialogue") observed = max;
        },
      })) {
        emitted = true;
        yield part;
      }
      return;
    } catch (err) {
      current.throwIfAborted();
      const failure = speechFailure(err, attempt);
      cooldown = Math.min(2147483647, Math.ceil(Number(failure.responseHeaders["retry-after"] ?? 0) * 1000));
      if (cooldown) console.warn("Speech throttled", { kind, cooldown, emitted });
      if (!cooldown || emitted || attempt >= 2 || Date.now() + cooldown > deadline) throw failure;
    } finally {
      clearInterval(timer);
      controller.abort();
      await slot("release").catch(() => console.warn("Speech slot release failed", kind));
    }
  }
}
