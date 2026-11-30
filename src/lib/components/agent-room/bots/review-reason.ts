import * as m from '$lib/paraglide/messages.js';
import { publicReviewViolation, type PublicReviewViolation } from '$lib/modules/agent-room/domain/bot-public-review.js';

const LABELS: Record<PublicReviewViolation, () => string> = {
  leaked_instructions: () => m['bots.review_violation_leaked_instructions'](),
  credentials: () => m['bots.review_violation_credentials'](),
  unrelated_sales: () => m['bots.review_violation_unrelated_sales'](),
  other_recipient: () => m['bots.review_violation_other_recipient'](),
  role_rule: () => m['bots.review_violation_role_rule'](),
  workflow_mismatch: () => m['bots.review_violation_workflow_mismatch'](),
};

/** Why the safety review blocked a public reply; only the category is stored, never the blocked text. */
export function publicReviewReason(meta: Record<string, unknown> | undefined): string | null {
  const review = meta?.publicReview;
  if (!review || typeof review !== 'object') return null;
  const violation = publicReviewViolation((review as { violation?: unknown }).violation);
  return violation ? m['bots.simulator_review_reason']({ reason: LABELS[violation]() }) : null;
}
