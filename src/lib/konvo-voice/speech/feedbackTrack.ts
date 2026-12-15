import { splitFeedback } from "@/lib/feedbackSpeech";
import { audioBufferSliceToWavBlob } from "./audioBufferToWav";
import { requestSpeechAudio, type TtsConfig } from "./requestSpeechAudio";

// A single media resource lets the browser seek and replay across TTS boundaries.
export async function feedbackTrack(config: TtsConfig, text: string, signal: AbortSignal) {
  const parts = splitFeedback(text);
  if (parts.length === 1) return requestSpeechAudio(config, text, signal, "feedback");
  const decoder = new OfflineAudioContext(1, 1, 24000);
  const clips: AudioBuffer[] = [];
  let length = 0;
  for (const part of parts) {
    signal.throwIfAborted();
    const blob = await requestSpeechAudio(config, part, signal, "feedback");
    const clip = await decoder.decodeAudioData(await blob.arrayBuffer());
    clips.push(clip);
    length += clip.length;
  }
  signal.throwIfAborted();
  const track = decoder.createBuffer(1, length, decoder.sampleRate);
  let offset = 0;
  for (const clip of clips) {
    track.getChannelData(0).set(clip.getChannelData(0), offset);
    offset += clip.length;
  }
  return audioBufferSliceToWavBlob(track, 0, length);
}
