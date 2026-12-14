import { SpeechTimeline } from "@/lib/multimodal/speechTimeline";
import { pcmToWavArrayBuffer } from "@/lib/konvo-voice/speech/audioBufferToWav";

function wav(chunks: Uint8Array[], rate: number) {
  const bytes = new Uint8Array(
    chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0),
  );
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Blob([pcmToWavArrayBuffer(bytes, rate)], { type: "audio/wav" });
}

/** One learner gesture owns one audio graph, mic stream, and all queued tutor playback. */
export class RealtimeAudio {
  private graph = new AudioContext({ sampleRate: 16000 });
  readonly playbackAnalyser = this.graph.createAnalyser();
  readonly microphoneAnalyser = this.graph.createAnalyser();

  constructor(
    private readonly onPlaybackChange: (playing: boolean) => void,
    private readonly keepRecordings: boolean,
  ) {
    this.playbackAnalyser.connect(this.graph.destination);
  }

  private mic?: MediaStream;
  private capture?: AudioWorkletNode;
  private sources = new Set<AudioBufferSourceNode>();
  private input: Uint8Array[] = [];
  private output = new Map<string, Uint8Array[]>();
  private speaking = false;
  private timeline = new SpeechTimeline();
  private timelineId?: string;
  getSpeechPosition = () => this.graph.state === "running"
    ? this.timeline.position(this.graph.currentTime)
    : null;

  private nextPlay = 0;
  private closed = false;
  muted = false;

  private resumed = this.graph.resume();

  async start(onFrame: (frame: ArrayBuffer) => boolean) {
    await this.resumed;
    await this.graph.audioWorklet.addModule("/audio/realtime-capture.js");
    if (this.closed) return;
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
    if (this.closed) {
      mic.getTracks().forEach((t) => t.stop());
      return;
    }
    this.mic = mic;
    const capture = new AudioWorkletNode(this.graph, "realtime-capture", {
      numberOfOutputs: 0,
    });
    this.capture = capture;
    this.graph.createMediaStreamSource(mic).connect(this.microphoneAnalyser);
    this.microphoneAnalyser.connect(capture);
    capture.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
      if (this.muted || !onFrame(data)) return;
      if (!this.keepRecordings) return;
      const samples = new Int16Array(data);
      if (!this.speaking)
        this.speaking = samples.some((s) => Math.abs(s) > 600);
      this.input.push(new Uint8Array(data));
      if (this.input.length > (this.speaking ? 4500 : 8)) this.input.shift();
    };
  }
  play(id: string, base64: string) {
    if (this.closed) return;
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    if (this.keepRecordings) {
      const chunks = this.output.get(id) ?? [];
      chunks.push(bytes);
      this.output.set(id, chunks);
    }
    const samples = new Int16Array(bytes.buffer);
    const buffer = this.graph.createBuffer(1, samples.length, 24000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
    const source = this.graph.createBufferSource();
    source.buffer = buffer;
    source.connect(this.playbackAnalyser);
    if (!this.sources.size) this.onPlaybackChange(true);
    this.sources.add(source);
    source.onended = () => {
      source.disconnect();
      if (this.sources.delete(source) && !this.sources.size) this.onPlaybackChange(false);
    };
    this.nextPlay = Math.max(this.graph.currentTime, this.nextPlay);
    if (this.timelineId !== id) {
      this.timelineId = id;
      this.timeline = new SpeechTimeline();
    }
    this.timeline.append(this.nextPlay, buffer.duration);
    source.start(this.nextPlay);
    this.nextPlay += buffer.duration;
  }
  recording(id: string, role: "student" | "assistant") {
    const chunks = role === "student" ? this.input : this.output.get(id);
    if (role === "student") {
      this.input = [];
      this.speaking = false;
    } else {
      if (id === this.timelineId) this.timeline.complete = true;
      this.output.delete(id);
    }
    return chunks?.length
      ? wav(chunks, role === "student" ? 16000 : 24000)
      : null;
  }
  interrupt() {
    for (const source of this.sources) source.stop();
    this.sources.clear();
    this.onPlaybackChange(false);
    this.timeline = new SpeechTimeline();
    this.nextPlay = 0;
  }
  setMuted(muted: boolean) {
    this.muted = muted;
    this.mic?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
  }
  releaseMic() {
    this.mic?.getTracks().forEach((track) => track.stop());
    this.microphoneAnalyser.disconnect();
    this.capture?.disconnect();
    this.capture?.port.close();
  }
  remainingPlaybackMs() {
    return Math.max(0, this.nextPlay - this.graph.currentTime) * 1000;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.interrupt();
    this.releaseMic();
    void this.graph.close();
  }
}
