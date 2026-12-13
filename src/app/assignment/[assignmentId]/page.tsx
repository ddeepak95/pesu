"use client";

import { useState, useRef } from "react";
import { useParams } from "next/navigation";
import PageLayout from "@/components/PageLayout";
import { usePublicAssignment } from "@/hooks/swr/useAssignments";
import PublicAssignmentResponse, {
  PublicAssignmentResponseRef,
} from "@/components/Public/PublicAssignmentResponse";

export default function PublicAssignmentPage() {
  const params = useParams();
  const assignmentId = params.assignmentId as string;

  const { data: assignmentData, error } = usePublicAssignment(assignmentId);
  const [displayName, setDisplayName] = useState<string>("");
  const [hasActiveSubmission, setHasActiveSubmission] = useState(false);
  const assignmentResponseRef = useRef<PublicAssignmentResponseRef>(null);

  if (assignmentData === undefined && !error) return <PageLayout><div /></PageLayout>;

  if (error || !assignmentData?.is_public) {
    const message = error
      ? "Failed to load assignment details."
      : "Assignment not found or not publicly accessible. Please check the link with your teacher.";
    return (
      <PageLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <p className="text-destructive">{message}</p>
        </div>
      </PageLayout>
    );
  }

  const handleLogoutSubmission = () => {
    if (assignmentResponseRef.current) {
      assignmentResponseRef.current.resetSubmission();
      setHasActiveSubmission(false);
    }
  };

  const handleSubmissionStateChange = (hasActive: boolean) => {
    setHasActiveSubmission(hasActive);
  };

  return (
    <PageLayout
      userName={displayName}
      onLogoutSubmission={
        hasActiveSubmission ? handleLogoutSubmission : undefined
      }
    >
      <div>
        <PublicAssignmentResponse
          ref={assignmentResponseRef}
          assignmentData={assignmentData}
          assignmentId={assignmentId}
          onDisplayNameChange={setDisplayName}
          onSubmissionStateChange={handleSubmissionStateChange}
        />
      </div>
    </PageLayout>
  );
}
