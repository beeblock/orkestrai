import { describe, expect, it, vi } from 'vitest';
import { botTransferDropTarget, botTransferReadMessage, readBotTransferFile } from '$lib/components/agent-room/bots/bot-transfer-client.js';
import { BOT_TRANSFER_MAX_BYTES } from '$lib/modules/agent-room/contracts/schemas/bot-transfer.schema.js';
import en from '../../messages/en.json';

const sheet = { format: 'orkestrai-bot', schemaVersion: 1, title: 'Ficha', instructions: 'Ajude.' };
const file = (content: string, name = 'ficha.orkestrai-bot.json') => new File([content], name, { type: 'application/json' });

describe('bot file reading in the browser', () => {
  it('accepts a valid file and explains each rejection before anything reaches the server', async () => {
    expect(await readBotTransferFile(file(JSON.stringify(sheet)))).toMatchObject({ ok: true, file: { fileName: 'ficha.orkestrai-bot.json', document: { title: 'Ficha', workflows: [] } } });
    expect(await readBotTransferFile(file('{ not json'))).toEqual({ ok: false, reason: 'not_json' });
    expect(await readBotTransferFile(file(JSON.stringify({ format: 'orkestrai-team-pack' })))).toEqual({ ok: false, reason: 'format' });
    expect(await readBotTransferFile(file(JSON.stringify({ ...sheet, schemaVersion: 3 })))).toEqual({ ok: false, reason: 'version' });
    expect(await readBotTransferFile(file(JSON.stringify({ ...sheet, bindings: [] })))).toEqual({ ok: false, reason: 'invalid' });
    const huge = { size: BOT_TRANSFER_MAX_BYTES + 1, name: 'huge.json', text: vi.fn() } as unknown as File;
    expect(await readBotTransferFile(huge)).toEqual({ ok: false, reason: 'too_large' });
    expect(huge.text).not.toHaveBeenCalled();
    expect(botTransferReadMessage('version')).toBe(en['bots.import_newer_version']);
  });

  it('takes over drops only when files are dragged, so other drags and window navigation are unaffected', () => {
    const onFile = vi.fn();
    const target = botTransferDropTarget(onFile);
    const dropped = new File(['{}'], 'a.json');
    const event = (types: string[]) => ({ preventDefault: vi.fn(), dataTransfer: { types, files: [dropped], dropEffect: 'none' } }) as unknown as DragEvent;
    const text = event(['text/plain']);
    target.ondragover(text); target.ondrop(text);
    expect(text.preventDefault).not.toHaveBeenCalled();
    expect(onFile).not.toHaveBeenCalled();
    const files = event(['Files']);
    target.ondragover(files);
    expect(files.dataTransfer!.dropEffect).toBe('copy');
    target.ondrop(files);
    expect(files.preventDefault).toHaveBeenCalledTimes(2);
    expect(onFile).toHaveBeenCalledWith(dropped);
  });
});
