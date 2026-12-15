import type { SubmissionAttempt } from "@/types/submission";

interface FinishResult {
  attempt: SubmissionAttempt;
  reopened?: boolean;
  nativeAudio?: Promise<Blob | null>;
}

// Read the JSON line without decoding any following binary audio as UTF-8.
export async function readFinishResponse(response: Response): Promise<FinishResult> {
  if (!response.headers.get("content-type")?.startsWith("application/x-feedback-audio")) {
    return response.json();
  }
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let line = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) throw new Error("Missing assessment");
    const end = value.indexOf(10);
    if (end < 0) {
      line += decoder.decode(value, { stream: true });
      continue;
    }
    const result: FinishResult = JSON.parse(line + decoder.decode(value.subarray(0, end)));
    result.nativeAudio = (async () => {
      const chunks = [value.slice(end + 1)];
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        chunks.push(part.value.slice());
      }
      const blob = new Blob(chunks, { type: "audio/wav" });
      return blob.size > 44 ? blob : null;
    })().catch(() => null);
    return result;
  }
}
