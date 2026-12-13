import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createServiceRoleClient,
  createServerSupabaseClient,
} from "@/lib/supabase-server";
import { resolveClassSettingsViewer } from "@/lib/settings/classViewerRole";
import { getTemplateById } from "@/lib/queries/activityTemplates";
import {
  DOCUMENT_GUIDED_TEMPLATE_ID,
  SYSTEM_TEMPLATE_ID_TO_KIND,
  templateDefinitionSchema,
} from "@/lib/activityTypes/templates";
import { trialExampleSchema } from "@/lib/templates/trial";

const requestSchema = z.object({
  classDbId: z.guid().nullable(),
  templateId: z.guid().nullable(),
  draft: templateDefinitionSchema.optional(),
  example: trialExampleSchema,
  documents: z.array(z.guid()).max(20),
});

async function canRunTrial(
  db: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  classId: string | null,
) {
  if (classId) {
    const viewer = await resolveClassSettingsViewer(db, userId, classId).catch(
      () => null,
    );
    return !!viewer && viewer.viewerRole !== "viewer";
  }
  const memberships = await Promise.all([
    db
      .from("platform_super_admins")
      .select("user_id")
      .eq("user_id", userId)
      .limit(1),
    db
      .from("institution_members")
      .select("user_id")
      .eq("user_id", userId)
      .eq("role", "admin")
      .limit(1),
    db
      .from("class_teachers")
      .select("teacher_id")
      .eq("teacher_id", userId)
      .limit(1),
  ]);
  return memberships.some((result) => !result.error && result.data?.length);
}

export async function POST(request: Request) {
  const db = await createServerSupabaseClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user)
    return NextResponse.json(
      { error: "Sign in to try this template." },
      { status: 401 },
    );
  const raw = await request.text();
  if (raw.length > 256000)
    return NextResponse.json(
      { error: "This trial is too long. Restart with a shorter example." },
      { status: 413 },
    );
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    body = null;
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success)
    return NextResponse.json(
      { error: "Check the example fields or restart the trial." },
      { status: 400 },
    );
  const { classDbId, templateId, draft, example, documents } = parsed.data;
  if (!(await canRunTrial(db, user.id, classDbId))) {
    return NextResponse.json(
      { error: "Educator access is required." },
      { status: 403 },
    );
  }
  const saved = templateId ? await getTemplateById(templateId, db) : null;
  if (templateId && (!saved || saved.status === "archived"))
    return NextResponse.json(
      { error: "Template unavailable." },
      { status: 404 },
    );
  const definition = draft ?? saved?.definition;
  if (!definition)
    return NextResponse.json(
      { error: "Missing template definition." },
      { status: 400 },
    );
  if (templateId === DOCUMENT_GUIDED_TEMPLATE_ID) {
    if (!documents.length)
      return NextResponse.json(
        { error: "Select an approved document." },
        { status: 400 },
      );
    let query = db
      .from("class_documents")
      .select("id,class_id")
      .in("id", documents)
      .eq("status", "ready")
      .not("approved_path", "is", null);
    if (classDbId) query = query.eq("class_id", classDbId);
    const { data } = await query;
    if (
      data?.length !== documents.length ||
      !(
        await Promise.all(
          [...new Set(data.map((d) => d.class_id as string))].map((id) =>
            canRunTrial(db, user.id, id),
          ),
        )
      ).every(Boolean)
    ) {
      return NextResponse.json(
        { error: "Document unavailable." },
        { status: 403 },
      );
    }
  } else if (documents.length)
    return NextResponse.json(
      { error: "Unexpected document selection." },
      { status: 400 },
    );
  const question = {
    id: crypto.randomUUID(),
    order: 0,
    prompt: example.question,
    rubric: example.rubric,
    total_points: example.rubric.reduce((sum, r) => sum + r.points, 0),
    supporting_content: "",
  };
  const { data: assignment, error } = await createServiceRoleClient()
    .rpc("start_template_student_preview", {
      p_owner: user.id,
      p_class: classDbId,
      p_source: templateId,
      p_definition: definition,
      p_example: example,
      p_question: question,
      p_kind:
        (templateId && SYSTEM_TEMPLATE_ID_TO_KIND[templateId]) || "learning",
      p_documents: documents,
    })
    .single();
  if (error) {
    console.error("Starting template preview", error.message);
    return NextResponse.json(
      { error: "Could not start the preview." },
      { status: 500 },
    );
  }
  return NextResponse.json({
    assignment: { ...(assignment as object), activity_template_id: templateId },
    teacherId: user.id,
  });
}

export async function DELETE(request: Request) {
  const db = await createServerSupabaseClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return new Response(null, { status: 401 });
  const previewId = new URL(request.url).searchParams.get("id");
  if (!previewId?.startsWith("tp-")) return new Response(null, { status: 400 });
  const { error } = await createServiceRoleClient().rpc(
    "end_template_student_preview",
    { p_id: previewId, p_owner: user.id },
  );
  return new Response(null, { status: error ? 500 : 204 });
}
