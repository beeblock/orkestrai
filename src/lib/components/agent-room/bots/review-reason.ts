import * as m from '$lib/paraglide/messages.js';
import { publicReviewViolation, type PublicReviewViolation } from '$lib/modules/agent-room/domain/bot-public-review.js';
import { botFailureKindSchema, botFailureText } from '$lib/modules/agent-room/domain/bot-failure.js';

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
  if (!review || typeof review !== 'object' || (review as { blocked?: unknown }).blocked !== true) return null;
  const violation = publicReviewViolation((review as { violation?: unknown }).violation);
  return violation ? m['bots.simulator_review_reason']({ reason: LABELS[violation]() }) : null;
}

/** Keep a classified failure and its current review category together, without reusing an old blocked draft. */
export function botFailureNotice(meta: Record<string, unknown>): string {
  const failure = botFailureKindSchema.safeParse(meta.modelFailureKind);
  const safety = typeof meta.modelFailureCode === 'string' && ['BOT_PUBLIC_OUTPUT_BLOCKED', 'BOT_PUBLIC_REPLY_UNAPPROVED', 'BOT_PUBLIC_GRANT_REVOKED', 'BOT_PUBLIC_ARTIFACT_DENIED', 'BOT_PUBLIC_NOT_CONFIGURED', 'BOT_PUBLIC_ACTION_LIMIT', 'BOT_PUBLIC_RATE_LIMIT'].includes(meta.modelFailureCode);
  const message = failure.success ? botFailureText(failure.data) : safety ? m['bots.model_safety_failed']()
    : meta.modelFailure === 'start' ? m['bots.model_start_failed']() : m['bots.model_turn_failed']();
  const reason = meta.modelFailureCode === 'BOT_PUBLIC_OUTPUT_BLOCKED' ? publicReviewReason(meta) : null;
  return [message, reason].filter(Boolean).join(' ');
}
