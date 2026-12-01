# Magic Create with AI

Teachers describe an activity on Create Activity and refine the generated form through conversation. A request such as “Six fifth-grade fraction questions worth twelve points” should select a class template, generate instructions and six questions with expected answers, and distribute twelve points across their rubrics.

## Authoring flow

Generate and revise in memory. Use the current editor contents on every turn. Preserve stable question IDs, manual changes, class defaults and unchanged settings. Ask for clarification when the request cannot be fulfilled. The teacher controls Save Draft, Preview and Publish. Save chat history privately with the activity on explicit saves. Resume on the draft edit page. Gallery images, camera captures and PDFs are future authoring inputs.

## Implementation

Use a class-authorized metered catalog function for structured generation. Resolve the class template palette on the server. Apply validated changes through the existing form, template defaults and save paths. Persist author-specific turns transactionally with the assignment write, deduplicated by turn ID. Use an SWR hook for teacher history.

## Local verification

Apply the pending migration with the local Supabase CLI. Exercise history creation, repeated saves, privacy and rollback in a local database transaction. Verify generation and revision, class restrictions, stable question IDs, rubric totals, preservation of manual edits and normal draft/preview/publish behavior before remote rollout.
