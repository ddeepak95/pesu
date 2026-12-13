import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getStorageBucket } from "@/lib/firebase-admin";

export async function readParsedSubmissionFile(
  db: SupabaseClient,
  file: { id: string; parsed_content_url: string },
) {
  if (file.parsed_content_url === "preview-file:" + file.id) {
    const { data } = await db
      .from("template_preview_files")
      .select("markdown")
      .eq("file_id", file.id)
      .single()
      .throwOnError();
    return data!.markdown as string;
  }
  const bucket = getStorageBucket();
  const path = new URL(file.parsed_content_url).pathname.replace(
    "/" + bucket.name + "/",
    "",
  );
  const [buffer] = await bucket.file(path).download();
  return buffer.toString("utf-8");
}
