import {
  createServerSupabaseClient,
  createServiceRoleClient,
} from "@/lib/supabase-server";

type Params = { params: Promise<{ fileId: string }> };

export async function PUT(request: Request, { params }: Params) {
  const { fileId } = await params;
  const db = await createServerSupabaseClient();
  const { data: file } = await db
    .from("submission_files")
    .select("submission_id,file_size")
    .eq("id", fileId)
    .eq("processing_status", "uploading")
    .maybeSingle();
  if (!file?.submission_id.startsWith("tp-"))
    return new Response(null, { status: 404 });
  const size = Number(request.headers.get("content-length"));
  if (
    !request.headers.has("content-length") ||
    size !== file.file_size ||
    size > 10 * 1024 * 1024
  ) {
    return new Response(null, { status: 413 });
  }
  const content = Buffer.from(await request.arrayBuffer());
  if (content.length !== size) return new Response(null, { status: 400 });
  const { error } = await createServiceRoleClient()
    .from("template_preview_files")
    .upsert({ file_id: fileId, content: content.toString("base64") });
  return new Response(null, { status: error ? 500 : 204 });
}

export async function GET(request: Request, { params }: Params) {
  const { fileId } = await params;
  const parsed = new URL(request.url).searchParams.get("type") === "parsed";
  const db = await createServerSupabaseClient();
  const { data } = await db
    .from("template_preview_files")
    .select("content,markdown")
    .eq("file_id", fileId)
    .maybeSingle();
  if (!data || (parsed && data.markdown === null))
    return new Response(null, { status: 404 });
  return new Response(
    parsed
      ? data.markdown
      : new Uint8Array(Buffer.from(data.content, "base64")),
    {
      headers: {
        "Content-Disposition": "attachment",
        "Cache-Control": "private, no-store",
        "Content-Type": parsed
          ? "text/plain; charset=utf-8"
          : "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
