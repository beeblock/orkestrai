import { describe, expect, it } from 'vitest';
import { botFailureNotice, publicReviewReason } from '$lib/components/agent-room/bots/review-reason.js';
import * as m from '$lib/paraglide/messages.js';

const review = { blocked: true, violation: 'role_rule' };
describe('public bot failure notices', () => {
  it('keeps the named category when a public review failure is already classified as safety', () => {
    const text = botFailureNotice({ modelFailureKind: 'safety', modelFailureCode: 'BOT_PUBLIC_OUTPUT_BLOCKED', publicReview: review });
    expect(text).toContain(m['bots.failure_safety']());
    expect(text).toContain(m['bots.review_violation_role_rule']());
  });
  it('does not attach a previous review category to a later connection error or revoked grant', () => {
    for (const modelFailureCode of ['ECONNRESET', 'BOT_PUBLIC_GRANT_REVOKED']) {
      const text = botFailureNotice({ modelFailureKind: 'connection', modelFailureCode, publicReview: review });
      expect(text).toContain(m['bots.failure_connection']());
      expect(text).not.toContain(m['bots.review_violation_role_rule']());
    }
  });
  it('never renders arbitrary reviewer text or a category that is not marked as blocked', () => {
    expect(publicReviewReason({ publicReview: { blocked: true, violation: 'UNTRUSTED_REVIEW_TEXT' } })).toBeNull();
    expect(publicReviewReason({ publicReview: { blocked: false, violation: 'role_rule' } })).toBeNull();
    expect(botFailureNotice({ modelFailureCode: 'BOT_PUBLIC_OUTPUT_BLOCKED', publicReview: { blocked: true, violation: 'UNTRUSTED_REVIEW_TEXT' } })).not.toContain('UNTRUSTED_REVIEW_TEXT');
  });
});
