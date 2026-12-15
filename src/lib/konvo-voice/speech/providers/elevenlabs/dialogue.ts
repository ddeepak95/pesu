import "server-only";
import type { SpeechTiming } from "@/lib/multimodal/speechTiming";
import WebSocket from "ws";
import { PassThrough } from "node:stream";
import { limited } from "./capacity";

const endpoint = "wss://api.elevenlabs.io/v1/text-to-dialogue/stream-input?model_id=eleven_v4_turbo&output_format=pcm_24000";

// Keep the input until admission succeeds, including a retry before the first frame.
export function dialogue(key: string, voice: string, abort?: AbortSignal, url = endpoint, timing?: SpeechTiming) {
  const controller = new AbortController();
  const signal = abort ? AbortSignal.any([abort, controller.signal]) : controller.signal;
  const parts: string[] = [];
  let finished = false;
  let send: (() => void) | undefined;
  function generate(run: { signal: AbortSignal }) {
    timing?.mark("capacityGranted");
    const ws = new WebSocket(url, { handshakeTimeout: 10000 });
    const output = new PassThrough({ signal: run.signal });
    let sent = 0;
    let closed = false;
    let final = false;
    const flush = () => {
      if (ws.readyState !== WebSocket.OPEN || closed) return;
      while (sent < parts.length) {
        timing?.mark("firstTextSent");
        ws.send(JSON.stringify({ inputs: [{ text: parts[sent++], voice_id: voice, new_turn: false }] }));
      }
      if (finished) {
        timing?.mark("flushSent");
        closed = true;
        ws.send(JSON.stringify({ close_socket: true }));
      }
    };
    const timeout = setTimeout(() => output.destroy(new Error("Dialogue timeout")), 45000);
    send = flush;
    ws.on("open", () => {
      timing?.mark("socketOpen");
      ws.send(JSON.stringify({ voices: [voice], xi_api_key: key }));
      flush();
    });
    ws.on("unexpected-response", (_, res) => {
      res.resume();
      output.destroy(Object.assign(new Error("Dialogue refused"), {
        statusCode: res.statusCode, rawResponse: { headers: new Headers({ "retry-after": res.headers["retry-after"] ?? "" }) },
      }));
    });
    ws.on("error", err => output.destroy(err));
    ws.on("close", (code, reason) => {
      if (!final) output.destroy(Object.assign(new Error("Dialogue interrupted"), {
        statusCode: code === 1013 ? 429 : 502, body: reason.toString(),
      }));
    });
    ws.on("message", data => {
      timeout.refresh();
      try {
        const frame = JSON.parse(data.toString());
        if (frame.error || frame.detail) {
          output.destroy(Object.assign(new Error("Dialogue failed"), { body: frame, statusCode: frame.status_code }));
          return;
        }
        if (frame.audio) {
          timing?.mark("firstAudioReceived");
          output.write(Buffer.from(frame.audio, "base64"));
        }
        if (frame.is_final) {
          final = true;
          output.end();
          ws.close();
        }
      } catch {
        output.destroy(new Error("Malformed dialogue frame"));
      }
    });
    output.once("close", () => {
      clearTimeout(timeout);
      if (send === flush) send = undefined;
      if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
    });
    return output as AsyncIterable<Buffer>;
  }
  return {
    pushText(text: string, continuing = true) {
      if (finished) return;
      if (text) parts.push(text);
      finished = !continuing;
      send?.();
    },
    consumeAudio: () => limited(key, "dialogue", 1, signal, generate),
    close: () => controller.abort(),
  };
}
