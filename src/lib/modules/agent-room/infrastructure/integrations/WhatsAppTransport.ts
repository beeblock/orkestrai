import type { WASocket } from '@whiskeysockets/baileys';

/** Operations the channel needs; both transports retain identical routing/gates. */
export type WhatsAppTransport = Pick<WASocket, 'user' | 'end' | 'sendMessage' | 'groupFetchAllParticipating'> & {
  groupMetadata: (jid: string) => Promise<{ subject?: string }>;
  ev: Pick<WASocket['ev'], 'on'>;
  /** A round trip to WhatsApp's server; rejects when the link is not really open. */
  ping?: () => Promise<void>;
};
