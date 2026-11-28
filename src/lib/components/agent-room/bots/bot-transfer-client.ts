import { BOT_TRANSFER_MAX_BYTES, parseBotTransferDocument, type BotTransferDocument, type BotTransferReadFailure }
  from '$lib/modules/agent-room/contracts/schemas/bot-transfer.schema.js';
import * as m from '$lib/paraglide/messages.js';

export type BotTransferFile = { document: BotTransferDocument; fileName: string };
export type BotTransferFileFailure = BotTransferReadFailure | 'too_large' | 'not_json';

/** Reads and strictly validates a picked or dropped bot file. The server validates again on import. */
export async function readBotTransferFile(file: File): Promise<{ ok: true; file: BotTransferFile } | { ok: false; reason: BotTransferFileFailure }> {
  if (file.size > BOT_TRANSFER_MAX_BYTES) return { ok: false, reason: 'too_large' };
  let value: unknown;
  try { value = JSON.parse(await file.text()); } catch { return { ok: false, reason: 'not_json' }; }
  const parsed = parseBotTransferDocument(value);
  return parsed.ok ? { ok: true, file: { document: parsed.document, fileName: file.name.slice(0, 200) } } : parsed;
}

export function botTransferReadMessage(reason: BotTransferFileFailure): string {
  switch (reason) {
    case 'too_large': return m['bots.import_too_large']();
    case 'not_json': return m['bots.import_not_json']();
    case 'format': return m['bots.import_wrong_format']();
    case 'version': return m['bots.import_newer_version']();
    default: return m['bots.import_invalid']();
  }
}

/** Same mechanism as the other generated-file downloads (Slack setup, Team Packs): Electron shows its save dialog. */
export function downloadBotTransferFile(fileName: string, content: unknown): void {
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(content, null, 2)}\n`], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = fileName; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Drop handlers for a container. They take over only when files are dragged,
 * which also stops the window from navigating to a file dropped by mistake.
 */
export function botTransferDropTarget(onFile: (file: File) => void) {
  const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  return {
    ondragover(event: DragEvent) {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    },
    ondrop(event: DragEvent) {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      const file = event.dataTransfer?.files?.[0];
      if (file) onFile(file);
    },
  };
}
