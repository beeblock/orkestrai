/**
 * "Ask a third-party bot": a customer-facing bot may put one short factual question
 * to a bot that someone else runs, in a WhatsApp chat the owner chose (usually a group
 * with other people). The route is fixed by the owner; the customer never picks a
 * destination, and the answer is untrusted third-party data.
 */
export const BOT_EXTERNAL = Object.freeze({
  maxRoutes: 3,
  maxSenders: 4,
  maxQuestionCharacters: 600,
  maxAnswerCharacters: 2_000,
  maxConsultsPerTurn: 2,
  defaultTimeoutSeconds: 90,
  minTimeoutSeconds: 20,
  maxTimeoutSeconds: 150,
  defaultPerHour: 20,
  /** After an unquoted reply, more messages from the same bot are collected for this long. */
  settleMs: 5_000,
});

export type BotExternalConsultRecord = {
  routeId: string;
  name: string;
  question: string;
  answer: string | null;
  status: 'waiting' | 'answered' | 'no_answer' | 'blocked' | 'failed';
};

/**
 * Personal data that must not leave for a third-party chat: e-mail addresses, phone numbers,
 * Brazilian CPF/CNPJ and card-like digit runs. A heuristic gate; the tool-free question
 * review is the second check.
 */
export function externalQuestionPersonalData(text: string): boolean {
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text)) return true;
  if (/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/.test(text) || /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/.test(text)) return true;
  // Phone numbers as people write them: +country code, (area code), a dash before the last four
  // digits, or a bare Brazilian mobile (11 or 13 digits). Plain product codes stay allowed.
  if (/\+\d{1,3}[\s.-]?\(?\d{2}\)?[\s.-]?\d{4,5}[\s.-]?\d{4}\b/.test(text) || /\(\d{2}\)\s?\d{4,5}[\s.-]?\d{4}\b/.test(text)
    || /\b\d{4,5}-\d{4}\b/.test(text) || /\b\d{2}\s\d{4,5}\s\d{4}\b/.test(text) || /\b(?:55)?\d{2}9\d{8}\b/.test(text)) return true;
  return false;
}

/** Same account as a JID with or without a device suffix (123:4@s.whatsapp.net). */
export function sameWhatsAppAccount(a: string, b: string): boolean {
  const plain = (value: string) => value.trim().toLowerCase().replace(/:\d+@/, '@');
  return Boolean(a) && plain(a) === plain(b);
}

type ReplyContent = Record<string, unknown> | null | undefined;
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === 'string' ? value : '';

/**
 * Readable text of a reply, including formats bots often use: buttons, lists, templates
 * and interactive messages. Media contribute only their caption.
 */
export function externalReplyText(content: ReplyContent): string {
  const message = record(content);
  const buttons = record(message.buttonsMessage), list = record(message.listMessage), interactive = record(message.interactiveMessage);
  const template = record(record(message.templateMessage).hydratedTemplate);
  const parts = [
    text(message.conversation), text(record(message.extendedTextMessage).text),
    text(record(message.imageMessage).caption), text(record(message.videoMessage).caption), text(record(message.documentMessage).caption),
    text(buttons.contentText), text(buttons.footerText),
    text(list.title), text(list.description),
    text(template.hydratedTitleText), text(template.hydratedContentText), text(template.hydratedFooterText),
    text(record(interactive.header).title), text(record(interactive.body).text), text(record(interactive.footer).text),
  ];
  const options = [
    ...(Array.isArray(buttons.buttons) ? buttons.buttons.map(button => text(record(record(button).buttonText).displayText)) : []),
    ...(Array.isArray(list.sections) ? list.sections.flatMap(section => Array.isArray(record(section).rows) ? (record(section).rows as unknown[]).map(row => text(record(row).title)) : []) : []),
  ].filter(Boolean);
  const body = parts.filter(Boolean).join('\n');
  return [body, options.length ? `Opções: ${options.join(' | ')}` : ''].filter(Boolean).join('\n').trim();
}
