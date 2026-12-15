/** Local diagnostics only. Keep clocks separate across the browser and server. */
export function speechTiming() {
  if (process.env.NODE_ENV !== "development") return undefined;
  const start = performance.now();
  const marks: Record<string, number> = {};
  return {
    mark(stage: string) {
      marks[stage] ??= Math.round(performance.now() - start);
    },
    snapshot: () => ({ ...marks }),
  };
}

export type SpeechTiming = ReturnType<typeof speechTiming>;


/** Differences use one clock at a time. Server phases are nested in the turn request. */
export function speechIntervals(browser: Record<string, number>, server: Record<string, number> = {}) {
  const rows: Record<string, number> = {};
  function phase(name: string, clock: Record<string, number>, from: string, to: string) {
    if (clock[from] != null && clock[to] != null) rows[name] = clock[to] - clock[from];
  }
  phase("Transcription round trip", browser, "sttRequest", "sttResponse");
  phase("Server setup", { start: 0, ...server }, "start", "llmStart");
  phase("LLM to first speech", server, "llmStart", "firstSpeech");
  phase("Transcript persistence and dispatch", server, "firstSpeech", "firstTextEnqueued");
  phase("TTS metering", server, "firstTextEnqueued", "meteringReady");
  phase("Capacity check and queue", server, "meteringReady", "capacityGranted");
  phase("WebSocket connection", server, "capacityGranted", "socketOpen");
  phase("First text sent to first audio", server, "firstTextSent", "firstAudioReceived");
  phase("Browser audio scheduling", browser, "firstAudioReceived", "playbackScheduled");
  if (browser.playbackScheduled != null) rows["Total to scheduled playback"] = browser.playbackScheduled;
  return rows;
}
