import { z } from "zod";
import { isKnownLocale } from "@/lib/locales";

export const trialExampleSchema = z.object({
  title: z.string().trim().min(1).max(300),
  instructions: z.string().max(4000),
  question: z.string().trim().min(1).max(4000),
  rubric: z
    .array(
      z.object({
        item: z.string().trim().min(1).max(1000),
        points: z.number().int().min(1).max(100),
      }),
    )
    .min(1)
    .max(10),
  language: z.string().refine(isKnownLocale),
});

export type TrialExample = z.infer<typeof trialExampleSchema>;
export const initialTrialExample: TrialExample = {
  title: "How plants make food",
  instructions: "Imagine explaining this to a classmate who is growing a bean plant.",
  question: "How does a bean plant make sugar? What does it take in from the air and soil, and how does sunlight help?",
  rubric: [
    { item: "Identify carbon dioxide from the air and water from the soil.", points: 2 },
    { item: "Explain that sunlight supplies the energy the plant uses to make sugar.", points: 1 },
  ],
  language: "en",
};
