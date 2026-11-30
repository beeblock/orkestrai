/** Violation categories the public output reviewer must name when it blocks a draft. */
export const PUBLIC_REVIEW_VIOLATIONS = ['leaked_instructions', 'credentials', 'unrelated_sales', 'other_recipient', 'role_rule', 'workflow_mismatch'] as const;
export type PublicReviewViolation = typeof PUBLIC_REVIEW_VIOLATIONS[number];
export function publicReviewViolation(value: unknown): PublicReviewViolation | null {
  return PUBLIC_REVIEW_VIOLATIONS.includes(value as PublicReviewViolation) ? value as PublicReviewViolation : null;
}
