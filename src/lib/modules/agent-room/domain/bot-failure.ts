import { z } from 'zod/v3';
import * as m from '$lib/paraglide/messages.js';
export const botFailureKindSchema = z.enum(['quota', 'account', 'attachment', 'artifact', 'connection', 'safety', 'failed',
  'owner_denied', 'access_pending', 'access_denied']);
export type BotFailureKind = z.infer<typeof botFailureKindSchema>;
/** Diagnostic details are classified locally and never become public text. */
export function botFailureKind(code = ''): BotFailureKind {
  if (/usage.limit|rate.limit|quota|insufficient.credits/i.test(code)) return 'quota';
  if (/authentication|unauthorized|credential|login.required|not.authenticated/i.test(code)) return 'account';
  if (/BOT_ATTACHMENT_OUTPUT_UNAVAILABLE/.test(code)) return 'artifact';
  if (/attachment|BOT_AUDIO_/i.test(code)) return 'attachment';
  if (/BOT_PUBLIC_|GRANT_REVOKED/.test(code)) return 'safety';
  if (/APP_SERVER_(?:START_FAILED|UNAVAILABLE|EXITED)|ECONN|ENET|connection|network/i.test(code)) return 'connection';
  return 'failed';
}
/**
 * Failures the owner fixes on their side (a model limit or signed-out account,
 * a CLI release that did not pass isolation). The customer's message is kept
 * and answered once a model works again; the customer never reads them.
 */
export function ownerFixableBotFailure(code: string | undefined): boolean {
  if (!code) return false;
  return code === 'BOT_PUBLIC_RUNTIME_UNVERIFIED' || code === 'BOT_PUBLIC_MANAGED_SETTINGS_UNSUPPORTED' || ['quota', 'account'].includes(botFailureKind(code));
}
/**
 * What a chat customer reads when their request fails. Owner-side causes (model
 * account, limits, connection, safety review) stay in the app; the customer never
 * reads the app's name, accounts or protection settings.
 */
export function botCustomerFailureText(kind: BotFailureKind, locale?: 'pt-BR' | 'en' | 'es'): string {
  const options = locale ? { locale } : {};
  switch (kind) {
    case 'safety': return m['bots.customer_failure_safety']({}, options);
    case 'quota': case 'account': case 'connection': case 'failed': return m['bots.customer_failure_unavailable']({}, options);
    default: return botFailureText(kind, locale);
  }
}
export function botFailureText(kind: BotFailureKind, locale?: 'pt-BR' | 'en' | 'es'): string {
  const options = locale ? { locale } : {};
  switch (kind) {
    case 'quota': return m['bots.failure_quota']({}, options);
    case 'account': return m['bots.failure_account']({}, options);
    case 'attachment': return m['bots.failure_attachment']({}, options);
    case 'artifact': return m['bots.failure_artifact']({}, options);
    case 'connection': return m['bots.failure_connection']({}, options);
    case 'safety': return m['bots.failure_safety']({}, options);
    // Owner decisions, not failures: fixed text, so they reach the customer without a model turn.
    case 'owner_denied': return m['bots.notice_owner_denied']({}, options);
    case 'access_pending': return m['bots.notice_access_pending']({}, options);
    case 'access_denied': return m['bots.notice_access_denied']({}, options);
    default: return m['bots.failure_generic']({}, options);
  }
}
