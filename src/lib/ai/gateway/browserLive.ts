import "server-only";
import { liveToolDeclarations } from "./geminiLiveTransport";
import { GEMINI_LIVE_MODEL } from "@/lib/multimodal/conversationMode";
import type { ActionKind } from "@/lib/multimodal/actions/types";

export interface BrowserSetup {
  system: string;
  actions: ActionKind[];
  retrieve: boolean;
  history: { role: string; content: string }[];
}

export async function issueBrowserToken(
  apiKey: string,
  options: BrowserSetup,
  resume?: string,
) {
  const declarations = liveToolDeclarations(options.actions);
  const mcq = declarations.find((tool) => tool.name === "mcq");
  if (mcq) mcq.behavior = "NON_BLOCKING";
  if (options.retrieve)
    declarations.push({
      name: "lookup_document",
      description:
        "Retrieve approved document passages before answering a document question.",
      parameters: {
        type: "OBJECT",
        properties: { question: { type: "STRING" } },
        required: ["question"],
      },
    });
  const setup = {
    model: "models/" + GEMINI_LIVE_MODEL,
    generationConfig: { responseModalities: ["AUDIO"] },
    systemInstruction: {
      parts: [
        {
          text:
            options.system +
            (options.actions.includes("mcq")
              ? "\nWhen presenting a multiple-choice question, finish your brief spoken introduction before calling the mcq tool. The card will appear separately. Wait for the learner's selection."
              : ""),
        },
      ],
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    ...(!resume && options.history.length
      ? { historyConfig: { initialHistoryInClientContent: true } }
      : {}),
    sessionResumption: resume ? { handle: resume } : {},
    contextWindowCompression: { slidingWindow: {} },
    tools: [{ functionDeclarations: declarations }],
  };
  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/auth_tokens",
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({ uses: 1, bidiGenerateContentSetup: setup }),
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!response.ok)
    throw new Error(
      `Gemini session authorization failed (HTTP ${response.status}).`,
    );
  const { name } = await response.json();
  if (typeof name !== "string" || !name.startsWith("auth_tokens/"))
    throw new Error("Invalid Gemini session credential.");
  return { token: name, model: setup.model };
}
