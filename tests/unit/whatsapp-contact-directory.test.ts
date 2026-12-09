import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WhatsAppBotService } from '$lib/modules/agent-room/application/services/WhatsAppBotService.js';

const holder = vi.hoisted(() => ({ socket: null as any, options: null as any }));
vi.mock('@whiskeysockets/baileys', () => ({
  default: (options: unknown) => { holder.options = options; return holder.socket; },
  DisconnectReason: { loggedOut: 401, connectionReplaced: 440 },
  proto: { HistorySync: { HistorySyncType: { PUSH_NAME: 4 } } },
  normalizeMessageContent: (content: unknown) => content,
}));

afterEach(() => vi.useRealTimers());

async function directory(groupMetadata: ReturnType<typeof vi.fn>) {
  const service = new WhatsAppBotService();
  vi.spyOn(service as any, 'require').mockResolvedValue({});
  vi.spyOn(service as any, 'drain').mockResolvedValue(undefined);
  vi.spyOn(service as any, 'routes').mockResolvedValue([]);
  const ev = new EventEmitter();
  holder.socket = { ev, groupMetadata, authState: { creds: {} }, user: { id: '5511900000408:1@s.whatsapp.net' } };
  const link: any = { connection: { workspaceId: 'workspace', id: 'connection' }, auth: { forSession: () => ({}) }, epoch: 0, stopped: false, chats: new Map() };
  await (service as any).connect(link);
  const group = '120363000000000001@g.us';
  const receive = () => (service as any).receive(link, { key: { remoteJid: group, fromMe: false, participant: '5511988887777@s.whatsapp.net', id: 'A1' }, pushName: 'Sender', message: { conversation: 'oi' } });
  return { service, link, ev, group, receive };
}

describe('WhatsApp contact discovery', () => {
  it('lists names and groups without importing conversations and ignores stale socket updates', async () => {
    const service = new WhatsAppBotService();
    vi.spyOn(service as any, 'require').mockResolvedValue({});
    vi.spyOn(service as any, 'drain').mockResolvedValue(undefined);
    const ev = new EventEmitter();
    const groupFetchAllParticipating = vi.fn().mockResolvedValue({ group: { id: '55119999999-12345@g.us', subject: 'Support team' } });
    holder.socket = { ev, groupFetchAllParticipating, authState: { creds: {} } };
    const link: any = { connection: { workspaceId: 'workspace', id: 'connection' }, auth: { forSession: () => ({}) }, epoch: 0, stopped: false, chats: new Map() };
    await (service as any).connect(link);
    expect(holder.options.shouldSyncHistoryMessage({ syncType: 4 })).toBe(true);
    expect(holder.options.shouldSyncHistoryMessage({ syncType: 0 })).toBe(false);
    expect(holder.options.syncFullHistory).toBe(false);
    ev.emit('contacts.upsert', [{ id: '5511999999999@s.whatsapp.net', name: 'Ana' }, { id: 'invalid@attacker', name: 'Rejected' }]);
    ev.emit('connection.update', { connection: 'open' });
    await vi.waitFor(() => expect(link.chats.get('55119999999-12345@g.us')).toBe('Support team'));
    expect(link.chats.get('5511999999999@s.whatsapp.net')).toBe('Ana');
    expect(link.chats.size).toBe(2);
    link.epoch++;
    ev.emit('contacts.update', [{ id: '5511999999999@s.whatsapp.net', name: 'Stale name' }]);
    expect(link.chats.get('5511999999999@s.whatsapp.net')).toBe('Ana');
  });

  it('names a group first seen through a message after its subject, not the sender, and follows renames', async () => {
    const service = new WhatsAppBotService();
    vi.spyOn(service as any, 'require').mockResolvedValue({});
    vi.spyOn(service as any, 'drain').mockResolvedValue(undefined);
    vi.spyOn(service as any, 'routes').mockResolvedValue([]);
    const ev = new EventEmitter();
    const groupMetadata = vi.fn().mockResolvedValue({ subject: 'Beebots' });
    holder.socket = { ev, groupFetchAllParticipating: vi.fn().mockResolvedValue({}), groupMetadata, authState: { creds: {} }, user: { id: '5511900000408:1@s.whatsapp.net' } };
    const link: any = { connection: { workspaceId: 'workspace', id: 'connection' }, auth: { forSession: () => ({}) }, epoch: 0, stopped: false, chats: new Map() };
    await (service as any).connect(link);
    const group = '120363000000000001@g.us';
    await (service as any).receive(link, { key: { remoteJid: group, fromMe: false, participant: '5511988887777@s.whatsapp.net', id: 'A1' }, pushName: 'Raoni', message: { conversation: 'oi' } });
    await vi.waitFor(() => expect(link.chats.get(group)).toBe('Beebots'));
    expect(groupMetadata).toHaveBeenCalledWith(group);
    await (service as any).receive(link, { key: { remoteJid: '5511977776666@s.whatsapp.net', fromMe: false, id: 'A2' }, pushName: 'Ana', message: { conversation: 'oi' } });
    expect(link.chats.get('5511977776666@s.whatsapp.net')).toBe('Ana');
    ev.emit('groups.update', [{ id: group, subject: 'Beebots Suporte' }]);
    expect(link.chats.get(group)).toBe('Beebots Suporte');
  });

  it('keeps a live rename when an older metadata lookup finishes later', async () => {
    let finish!: (value: { subject: string }) => void;
    const groupMetadata = vi.fn(() => new Promise<{ subject: string }>(resolve => { finish = resolve; }));
    const { link, ev, group, receive } = await directory(groupMetadata);
    await receive();
    ev.emit('groups.update', [{ id: group, subject: 'New group name' }]);
    finish({ subject: 'Old group name' });
    await new Promise(resolve => setImmediate(resolve));
    expect(link.chats.get(group)).toBe('New group name');
  });

  it('retries temporary lookup errors on a later message without querying on every message', async () => {
    vi.useFakeTimers();
    const groupMetadata = vi.fn().mockRejectedValueOnce(new Error('Temporary network failure')).mockResolvedValue({ subject: 'Recovered group' });
    const { link, group, receive } = await directory(groupMetadata);
    await receive();
    await vi.advanceTimersByTimeAsync(0);
    expect(link.chats.get(group)).toBe(group);
    await receive();
    expect(groupMetadata).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_001);
    await receive();
    await vi.advanceTimersByTimeAsync(0);
    expect(groupMetadata).toHaveBeenCalledTimes(2);
    expect(link.chats.get(group)).toBe('Recovered group');
  });

  it('does not let pending metadata rename a group after disconnect', async () => {
    let finish!: (value: { subject: string }) => void;
    const { link, group, receive } = await directory(vi.fn(() => new Promise<{ subject: string }>(resolve => { finish = resolve; })));
    await receive();
    link.stopped = true;
    finish({ subject: 'Stale connection' });
    await new Promise(resolve => setImmediate(resolve));
    expect(link.chats.get(group)).toBe(group);
  });

  it('bounds an unresponsive lookup, coalesces messages and ignores its eventual late result', async () => {
    vi.useFakeTimers();
    let finish!: (value: { subject: string }) => void;
    const groupMetadata = vi.fn().mockImplementationOnce(() => new Promise<{ subject: string }>(resolve => { finish = resolve; }))
      .mockResolvedValue({ subject: 'Recovered group' });
    const { link, group, receive } = await directory(groupMetadata);
    await Promise.all([receive(), receive(), receive()]);
    expect(groupMetadata).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(link.chats.get(group)).toBe(group);
    await vi.advanceTimersByTimeAsync(30_001);
    await receive();
    await vi.advanceTimersByTimeAsync(0);
    expect(link.chats.get(group)).toBe('Recovered group');
    finish({ subject: 'Expired lookup' });
    await vi.advanceTimersByTimeAsync(0);
    expect(link.chats.get(group)).toBe('Recovered group');
    expect(groupMetadata).toHaveBeenCalledTimes(2);
  });

  it('does not request metadata for malformed group identities', async () => {
    const groupMetadata = vi.fn().mockResolvedValue({ subject: 'Invalid group' });
    const { service, link } = await directory(groupMetadata);
    const invalid = 'not-a-group@g.us';
    link.chats.set(invalid, invalid);
    await (service as any).nameGroup(link, invalid);
    expect(groupMetadata).not.toHaveBeenCalled();
  });
});
