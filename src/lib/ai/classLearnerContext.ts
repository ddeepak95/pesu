import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Read once per request so settings edits apply to the next turn. */
export async function getClassLearnerPrompt(
  supabase: SupabaseClient,
  classId: string | null,
): Promise<string> {
  if (!classId) return "";
  const { data, error } = await supabase.from("classes")
    .select("learner_context")
    .eq("id", classId)
    .maybeSingle();
  if (error) throw error;

  const description = data?.learner_context?.trim();
  if (!description) return "";

  return [
    "",
    "",
    "Class learner context (teacher-provided background):",
    JSON.stringify(description),
    "Use this background to tailor the content while following the activity instructions and language settings.",
  ].join("\n");
}
