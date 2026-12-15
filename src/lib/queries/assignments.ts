import { createClient } from "@/lib/supabase";
import type { TabSwitchPolicy } from "@/lib/integrity/constants";
import { Assignment, ResponderFieldConfig, BotPromptConfig, FileSubmissionConfig, DynamicGenerationSpec } from "@/types/assignment";
import type { ActivityTypeKind } from "@/lib/activityTypes/types";
import {
  SYSTEM_TEMPLATE_IDS,
  registryToDefinition,
  type TemplateDefinition,
} from "@/lib/activityTypes/templates";
import type { FeedbackFocusArea } from "@/lib/feedbackFocus";
import type { AuthoringTurn } from "@/lib/activityAuthoring";
import { nanoid } from "nanoid";
import { softDeleteContentItemByRef } from "./contentItems";

/**
 * Select all assignment columns. Using '*' ensures new columns are never
 * silently dropped when the schema evolves. TypeScript type safety is
 * enforced by the `as Assignment` cast at each call site.
 */
const ASSIGNMENT_ALL_COLUMNS = "*";

/**
 * Generate a unique short assignment ID
 */
function generateAssignmentId(): string {
  return nanoid(8); // 8 characters: e.g., "x7k9m2pq"
}

/**
 * Get all assignments for a specific class
 * Only returns active assignments (excludes deleted ones)
 */
export async function getAssignmentsByClass(classId: string): Promise<Assignment[]> {
  const supabase = createClient();

  console.log("Fetching assignments for class:", classId);

  const { data, error } = await supabase
    .from("effective_assignments")
    .select(ASSIGNMENT_ALL_COLUMNS)
    .eq("class_id", classId)
    .eq("status", "active") // Only fetch active assignments
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Error fetching assignments:", error);
    console.error("Error details:", {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });
    throw error;
  }

  console.log("Assignments fetched successfully:", data);
  return data || [];
}

/**
 * Get all assignments for a class (teacher view).
 * Returns both active and draft assignments (excludes deleted).
 */
export async function getAssignmentsByClassForTeacher(
  classId: string
): Promise<Assignment[]> {
  const supabase = createClient();

  const { data, error } = await supabase
    .from("effective_assignments")
    .select(ASSIGNMENT_ALL_COLUMNS)
    .eq("class_id", classId)
    .in("status", ["active", "draft"])
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data || [];
}

/**
 * Get a single assignment by its unique assignment_id
 * Only returns active assignments (excludes deleted ones)
 */
export async function getAssignmentById(assignmentId: string): Promise<Assignment | null> {
  const supabase = createClient();

  const { data, error } = await supabase
    .from("effective_assignments")
    .select(ASSIGNMENT_ALL_COLUMNS)
    .eq("assignment_id", assignmentId)
    .eq("status", "active")
    .single();

  if (error) {
    // When RLS blocks access, Supabase returns PGRST116 (not found) because
    // from the user's perspective, a blocked row doesn't exist.
    // We can't distinguish between "truly not found" and "blocked by RLS"
    // so we return null and let the frontend handle the message.
    return null;
  }

  return data;
}

/**
 * Get a single assignment by its unique assignment_id (teacher view).
 * Returns both active and draft assignments (excludes deleted).
 */
export async function getAssignmentByIdForTeacher(
  assignmentId: string
): Promise<Assignment | null> {
  const supabase = createClient();

  const { data, error } = await supabase
    .from("effective_assignments")
    .select(ASSIGNMENT_ALL_COLUMNS)
    .eq("assignment_id", assignmentId)
    .in("status", ["active", "draft"])
    .single();

  if (error) return null;
  return data as Assignment;
}

/**
 * Get assignments by their database UUID primary keys.
 */
export async function getAssignmentsByIds(ids: string[]): Promise<Assignment[]> {
  const supabase = createClient();

  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from("effective_assignments")
    .select("id, assignment_id, class_id, title, status, preferred_language, is_public, assessment_mode")
    .in("id", ids)
    .eq("status", "active");

  if (error) {
    throw error;
  }

  return (data || []) as Assignment[];
}

/**
 * Get assignments by their database UUID primary keys (teacher view).
 * Returns both active and draft assignments (excludes deleted).
 */
export async function getAssignmentsByIdsForTeacher(ids: string[]): Promise<Assignment[]> {
  const supabase = createClient();
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from("effective_assignments")
    .select("id, assignment_id, class_id, title, status, preferred_language, is_public, assessment_mode")
    .in("id", ids)
    .in("status", ["active", "draft"]);

  if (error) throw error;
  return (data || []) as Assignment[];
}

/**
 * Get assignments by their database UUID primary keys (teacher view) with all columns.
 * Used for duplication so that all settings and content are copied.
 */
export async function getAssignmentsByIdsForTeacherFull(ids: string[]): Promise<Assignment[]> {
  const supabase = createClient();
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from("effective_assignments")
    .select(ASSIGNMENT_ALL_COLUMNS)
    .in("id", ids)
    .in("status", ["active", "draft"]);

  if (error) throw error;
  return (data || []) as Assignment[];
}

export async function publishAssignment(id: string): Promise<Assignment> {
  const { data, error } = await createClient()
    .from("assignments")
    .update({ status: "active" })
    .eq("id", id)
    .select("resolved_assignment")
    .single();
  if (error) throw error;
  return data.resolved_assignment;
}

/**
 * Create a new assignment
 * Authorization is handled by RLS policies - allows class owner and co-teachers
 */
export async function createAssignment(
  assignment: {
    class_id: string;
    class_group_id?: string | null;
    title: string;
    questions: {
      order: number;
      prompt: string;
      total_points: number;
      rubric: { item: string; points: number }[];
      supporting_content: string;
      expected_answer?: string;
    }[];
    total_points: number;
    preferred_language: string;
    lock_language?: boolean;
    is_public?: boolean;
    activity_type?: ActivityTypeKind;
    /** Live parent template id. When omitted, use the built-in kind's system row. */
    activity_template_id?: string | null;
    /** Editor baseline used to extract overrides on write. */
    activity_definition_snapshot?: TemplateDefinition | null;
    template_reset_paths?: string[];
    assessment_mode?: "voice" | "static_text" | "multimodal";
    status?: "draft" | "active";
    responder_fields_config?: ResponderFieldConfig[]; // JSONB array of ResponderFieldConfig
    max_attempts?: number;
    bot_prompt_config?: BotPromptConfig; // AI bot configuration for voice/chat modes
    student_instructions?: string; // Display-only instructions for students
    show_rubric?: boolean; // Whether to show rubric to students
    show_rubric_points?: boolean; // Whether to show rubric points to students
    use_star_display?: boolean; // Whether to show stars instead of points to students
    star_scale?: number; // Number of stars in the rating scale
    require_all_attempts?: boolean; // Whether students must attempt all questions before completing
    shared_context_enabled?: boolean; // Additional context toggle (DB column name)
    shared_context?: string; // Additional context text (DB column name)
    evaluation_prompt?: string; // Custom evaluation prompt template
    authoring_turns_input?: AuthoringTurn[];
    feedback_focus?: FeedbackFocusArea[] | null; // Teacher feedback-focus areas (title + description)
    experience_rating_enabled?: boolean; // Whether to ask students to rate their experience
    experience_rating_required?: boolean; // Whether the experience rating is required
    conversation_feedback_enabled?: boolean;
    feedback_requires_approval?: boolean; // Whether feedback must be approved by teacher before student sees it
    batch_grade_release?: boolean; // Hold all grades, release together (vs. per-submission)
    allow_copy_paste?: boolean;
    tab_switch_policy?: TabSwitchPolicy;
    tab_switch_max_leaves?: number | null;
    file_submission_config?: FileSubmissionConfig | null;
    dynamic_questions_enabled?: boolean;
    dynamic_question_focuses?: DynamicGenerationSpec | null;
    dynamic_generation_prompt?: string | null;
  },
  userId: string
): Promise<Assignment> {
  const supabase = createClient();
  const assignmentId = generateAssignmentId();

  const activityType = assignment.activity_type ?? "learning";

  const { data, error } = await supabase
    .from("assignments")
    .insert({
      assignment_id: assignmentId,
      class_id: assignment.class_id,
      class_group_id: assignment.class_group_id ?? null,
      title: assignment.title,
      questions: assignment.questions,
      total_points: assignment.total_points,
      created_by: userId,
      status: assignment.status ?? "active",
      preferred_language: assignment.preferred_language,
      lock_language: assignment.lock_language ?? false,
      is_public: assignment.is_public ?? false,
      activity_type: activityType,
      activity_template_id:
        assignment.activity_template_id === undefined ? SYSTEM_TEMPLATE_IDS[activityType] : assignment.activity_template_id,
      template_reset_paths: assignment.template_reset_paths,
      activity_definition_snapshot:
        assignment.activity_definition_snapshot ??
        (assignment.activity_template_id === null ? null : registryToDefinition(activityType)),
      assessment_mode: assignment.assessment_mode ?? "voice",
      responder_fields_config: assignment.responder_fields_config ?? null,
      max_attempts: assignment.max_attempts ?? 1,
      bot_prompt_config: assignment.bot_prompt_config ?? null,
      student_instructions: assignment.student_instructions ?? null,
      show_rubric: assignment.show_rubric ?? true,
      show_rubric_points: assignment.show_rubric_points ?? true,
      use_star_display: assignment.use_star_display ?? false,
      star_scale: assignment.star_scale ?? 5,
      require_all_attempts: assignment.require_all_attempts ?? false,
      shared_context_enabled: assignment.shared_context_enabled ?? false,
      shared_context: assignment.shared_context ?? null,
      evaluation_prompt: assignment.evaluation_prompt ?? null,
      ...(assignment.authoring_turns_input?.length ? { authoring_turns_input: assignment.authoring_turns_input } : {}),
      feedback_focus: assignment.feedback_focus ?? null,
      experience_rating_enabled: assignment.experience_rating_enabled ?? false,
      experience_rating_required: assignment.experience_rating_required ?? false,
      conversation_feedback_enabled: assignment.conversation_feedback_enabled ?? true,
      feedback_requires_approval: assignment.feedback_requires_approval ?? false,
      batch_grade_release: assignment.batch_grade_release ?? false,
      allow_copy_paste: assignment.allow_copy_paste ?? false,
      tab_switch_policy: assignment.tab_switch_policy ?? "warn",
      tab_switch_max_leaves:
        assignment.tab_switch_policy === "block_after_threshold"
          ? assignment.tab_switch_max_leaves ?? null
          : null,
      file_submission_config: assignment.file_submission_config ?? null,
      dynamic_questions_enabled: assignment.dynamic_questions_enabled ?? false,
      dynamic_question_focuses: assignment.dynamic_question_focuses ?? null,
      dynamic_generation_prompt: assignment.dynamic_generation_prompt ?? null,
    })
    .select("resolved_assignment")
    .single();

  if (error) {
    console.error("Error creating assignment:", {
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint,
    });
    throw error;
  }

  return data.resolved_assignment;
}

/**
 * Update an assignment
 * Authorization is handled by RLS policies - allows class owner and co-teachers
 */
export async function updateAssignment(
  assignmentId: string,
  assignment: {
    title: string;
    questions: {
      order: number;
      prompt: string;
      total_points: number;
      rubric: { item: string; points: number }[];
      supporting_content: string;
      expected_answer?: string;
    }[];
    total_points: number;
    preferred_language: string;
    lock_language?: boolean;
    is_public?: boolean;
    activity_type?: ActivityTypeKind;
    /** Live parent template id. When omitted, use the built-in kind's system row. */
    activity_template_id?: string | null;
    /** Editor baseline used to extract overrides on write. */
    activity_definition_snapshot?: TemplateDefinition | null;
    template_reset_paths?: string[];
    assessment_mode?: "voice" | "static_text" | "multimodal";
    status?: "draft" | "active";
    responder_fields_config?: ResponderFieldConfig[]; // JSONB array of ResponderFieldConfig
    max_attempts?: number;
    bot_prompt_config?: BotPromptConfig; // AI bot configuration for voice/chat modes
    student_instructions?: string; // Display-only instructions for students
    show_rubric?: boolean; // Whether to show rubric to students
    show_rubric_points?: boolean; // Whether to show rubric points to students
    use_star_display?: boolean; // Whether to show stars instead of points to students
    star_scale?: number; // Number of stars in the rating scale
    require_all_attempts?: boolean; // Whether students must attempt all questions before completing
    shared_context_enabled?: boolean; // Additional context toggle (DB column name)
    shared_context?: string; // Additional context text (DB column name)
    evaluation_prompt?: string; // Custom evaluation prompt template
    authoring_turns_input?: AuthoringTurn[];
    feedback_focus?: FeedbackFocusArea[] | null; // Teacher feedback-focus areas (title + description)
    experience_rating_enabled?: boolean; // Whether to ask students to rate their experience
    experience_rating_required?: boolean; // Whether the experience rating is required
    conversation_feedback_enabled?: boolean;
    feedback_requires_approval?: boolean; // Whether feedback must be approved by teacher before student sees it
    batch_grade_release?: boolean; // Hold all grades, release together (vs. per-submission)
    allow_copy_paste?: boolean;
    tab_switch_policy?: TabSwitchPolicy;
    tab_switch_max_leaves?: number | null;
    file_submission_config?: FileSubmissionConfig | null;
    dynamic_questions_enabled?: boolean;
    dynamic_question_focuses?: DynamicGenerationSpec | null;
    dynamic_generation_prompt?: string | null;
  }
): Promise<Assignment> {
  const supabase = createClient();

  const activityType = assignment.activity_type ?? "learning";

  const updatePayload: Record<string, unknown> = {
    title: assignment.title,
    questions: assignment.questions,
    total_points: assignment.total_points,
    preferred_language: assignment.preferred_language,
    lock_language: assignment.lock_language ?? false,
    is_public: assignment.is_public ?? false,
    activity_type: activityType,
    activity_template_id:
      assignment.activity_template_id === undefined ? SYSTEM_TEMPLATE_IDS[activityType] : assignment.activity_template_id,
    template_reset_paths: assignment.template_reset_paths,
    activity_definition_snapshot:
      assignment.activity_definition_snapshot ??
      (assignment.activity_template_id === null ? null : registryToDefinition(activityType)),
    assessment_mode: assignment.assessment_mode ?? "voice",
    responder_fields_config: assignment.responder_fields_config ?? null,
    max_attempts: assignment.max_attempts ?? 1,
    bot_prompt_config: assignment.bot_prompt_config ?? null,
    student_instructions: assignment.student_instructions ?? null,
    show_rubric: assignment.show_rubric ?? true,
    show_rubric_points: assignment.show_rubric_points ?? true,
    use_star_display: assignment.use_star_display ?? false,
    star_scale: assignment.star_scale ?? 5,
    require_all_attempts: assignment.require_all_attempts ?? false,
    shared_context_enabled: assignment.shared_context_enabled ?? false,
    shared_context: assignment.shared_context ?? null,
    evaluation_prompt: assignment.evaluation_prompt ?? null,
    ...(assignment.authoring_turns_input?.length ? { authoring_turns_input: assignment.authoring_turns_input } : {}),
    feedback_focus: assignment.feedback_focus ?? null,
    experience_rating_enabled: assignment.experience_rating_enabled ?? false,
    experience_rating_required: assignment.experience_rating_required ?? false,
    conversation_feedback_enabled: assignment.conversation_feedback_enabled ?? true,
    feedback_requires_approval: assignment.feedback_requires_approval ?? false,
    batch_grade_release: assignment.batch_grade_release ?? false,
    allow_copy_paste: assignment.allow_copy_paste ?? false,
    tab_switch_policy: assignment.tab_switch_policy ?? "warn",
    tab_switch_max_leaves:
      assignment.tab_switch_policy === "block_after_threshold"
        ? assignment.tab_switch_max_leaves ?? null
        : null,
    file_submission_config: assignment.file_submission_config ?? null,
    dynamic_questions_enabled: assignment.dynamic_questions_enabled ?? false,
    dynamic_question_focuses: assignment.dynamic_question_focuses ?? null,
    dynamic_generation_prompt: assignment.dynamic_generation_prompt ?? null,
    updated_at: new Date().toISOString(),
  };

  if (assignment.status !== undefined) {
    updatePayload.status = assignment.status;
  }

  const { data, error } = await supabase
    .from("assignments")
    .update(updatePayload)
    .eq("id", assignmentId)
    .select("resolved_assignment")
    .single();

  if (error) {
    console.error("Error updating assignment:", {
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint,
    });
    throw error;
  }

  return data.resolved_assignment;
}

/**
 * Soft delete an assignment (sets status to 'deleted' instead of removing from database)
 * Also deletes the associated content_item
 * Authorization is handled by RLS policies - allows class owner and co-teachers
 */
export async function deleteAssignment(assignmentId: string, classId: string): Promise<void> {
  const supabase = createClient();

  // Delete the assignment
  const { error } = await supabase
    .from("assignments")
    .update({ status: "deleted", updated_at: new Date().toISOString() })
    .eq("id", assignmentId);

  if (error) {
    console.error("Error deleting assignment:", {
      error,
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
      assignmentId,
    });
    
    // Provide more helpful error messages based on error codes
    if (error.code === "42501" || error.code === "PGRST301") {
      throw new Error("You don't have permission to delete this assignment. Only the class owner or co-teachers can delete assignments.");
    } else if (error.code === "PGRST116") {
      throw new Error("Assignment not found. It may have already been deleted.");
    } else {
      throw new Error(`Failed to delete assignment: ${error.message || error.code || "Unknown error"}`);
    }
  }

  // Also delete the associated content_item
  try {
    await softDeleteContentItemByRef({
      class_id: classId,
      type: "formative_assignment",
      ref_id: assignmentId,
    });
  } catch (contentItemError) {
    console.error("Error deleting content item for assignment:", contentItemError);
    // Don't throw - the assignment is already deleted, content item deletion is secondary
  }
}

