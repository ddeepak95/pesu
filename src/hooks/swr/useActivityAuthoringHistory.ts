import useSWR from "swr";
import { createClient } from "@/lib/supabase";
import type { AuthoringTurn } from "@/lib/activityAuthoring";

export function useActivityAuthoringHistory(assignmentId?: string | null, userId?: string) {
  return useSWR(assignmentId && userId ? ["activity-authoring", assignmentId, userId] : null, async () => {
    const { data, error } = await createClient().from("activity_authoring_turns")
      .select("id:turn_id,prompt,reply").eq("assignment_id", assignmentId!).eq("author_id", userId!).order("sequence");
    if (error) throw error;
    return data as AuthoringTurn[];
  });
}
