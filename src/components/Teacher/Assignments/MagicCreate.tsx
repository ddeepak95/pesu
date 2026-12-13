"use client";
import {
  MagicAuthoring,
  type MagicAuthoringProps,
} from "@/components/Shared/MagicAuthoring";
import {
  authoringResponse,
  type AuthoringChanges,
} from "@/lib/activityAuthoring";

type Props = Omit<
  MagicAuthoringProps<AuthoringChanges>,
  "subject" | "generateChanges"
> & { classId: string };

export function MagicCreate({ classId, ...props }: Props) {
  return (
    <MagicAuthoring
      {...props}
      subject="activity"
      generateChanges={async (form, prompt, history) => {
        const response = await fetch("/api/activity-authoring", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            classId,
            mode: props.mode,
            prompt,
            form,
            history,
          }),
        });
        const json = await response.json();
        if (!response.ok)
          throw new Error(json.error || "Generation failed. Please retry.");
        return authoringResponse.parse(json);
      }}
    />
  );
}
