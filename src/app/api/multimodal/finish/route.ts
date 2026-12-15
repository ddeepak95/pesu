import type { NextRequest } from "next/server";
import { finishAttempt } from "@/lib/submissions/finishAttempt";

export function POST(request: NextRequest) {
  return finishAttempt(request, "conversation");
}
