import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { WhatsAppBotService } from '$lib/modules/agent-room/application/services/WhatsAppBotService.js';

const holder = vi.hoisted(() => ({ socket: null as any }));
vi.mock('@whiskeysockets/baileys', () => ({
  default: () => holder.socket,
  DisconnectReason: { loggedOut: 401, connectionReplaced: 440 },
  proto: { HistorySync: { HistorySyncType: { PUSH_NAME: 4 } } },
  normalizeMessageContent: (content: unknown) => content,
}));

async function connected(query: ReturnType<typeof vi.fn>) {
  const service = new WhatsAppBotService();
  vi.spyOn(service as any, 'require').mockResolvedValue({});
  vi.spyOn(service as any, 'drain').mockResolvedValue(undefined);
  vi.spyOn(service as any, 'markRelink').mockResolvedValue(undefined);
  vi.spyOn(service as any, 'resolveConnectionNotice').mockResolvedValue(undefined);
  vi.spyOn(service as any, 'scheduleDisconnectNotice').mockImplementation(() => undefined);
  const reconnect = vi.spyOn(service as any, 'reconnect').mockImplementation(() => undefined);
  const end = vi.fn().mockResolvedValue(undefined);
  holder.socket = { ev: new EventEmitter(), query, end, groupFetchAllParticipating: vi.fn().mockResolvedValue({}), authState: { creds: {} } };
  const link: any = { connection: { workspaceId: 'workspace', id: 'connection', enabled: true }, auth: { forSession: () => ({}) }, epoch: 0, stopped: false, chats: new Map(), attempts: 0 };
  (service as any).links.set('connection', link);
  await (service as any).connect(link);
  holder.socket.ev.emit('connection.update', { connection: 'open' });
  expect(link.state).toBe('connected');
  return { service, link, reconnect, end, socket: holder.socket };
}

describe('WhatsApp link watchdog', () => {
  it('rebuilds a link that reports connected but stopped answering WhatsApp', async () => {
    const query = vi.fn().mockRejectedValue(new Error('not connected'));
    const { service, link, reconnect, end } = await connected(query);
    await (service as any).checkAlive(link);
    expect(link.state).toBe('connected');
    expect(reconnect).not.toHaveBeenCalled();
    await (service as any).checkAlive(link);
    expect(query).toHaveBeenCalledWith({ tag: 'iq', attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' } }, 20_000);
    expect(link.state).toBe('offline');
    expect(link.socket).toBeNull();
    expect(end).toHaveBeenCalled();
    expect(reconnect).toHaveBeenCalledWith(link);
    clearInterval((service as any).watchdog);
  });

  it('leaves a healthy link alone and forgets an isolated missed ping', async () => {
    const query = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({});
    const { service, link, reconnect, end } = await connected(query);
    await (service as any).checkAlive(link);
    await (service as any).checkAlive(link);
    await (service as any).checkAlive(link);
    expect(link.pingFailures).toBe(0);
    expect(link.state).toBe('connected');
    expect(reconnect).not.toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();
    clearInterval((service as any).watchdog);
  });

  it('never touches a stopped link or one already reconnecting', async () => {
    const query = vi.fn().mockRejectedValue(new Error('not connected'));
    const { service, link, reconnect } = await connected(query);
    link.stopped = true;
    await (service as any).checkAlive(link); await (service as any).checkAlive(link);
    link.stopped = false; link.state = 'connecting';
    await (service as any).checkAlive(link); await (service as any).checkAlive(link);
    expect(query).not.toHaveBeenCalled();
    expect(reconnect).not.toHaveBeenCalled();
    clearInterval((service as any).watchdog);
  });
});

describe('WhatsApp link stopped by a failed credential write', () => {
  it('reopens the saved session on a backoff instead of staying silent, and stops once it is open again', async () => {
    vi.useFakeTimers();
    try {
      const { service, link, socket } = await connected(vi.fn().mockResolvedValue({}));
      const notice = vi.spyOn(service as any, 'scheduleDisconnectNotice');
      const retry = vi.spyOn(service, 'retry').mockRejectedValueOnce(new Error('ENOSPC')).mockResolvedValue({ id: 'connection' });
      socket.ev.emit('connection.update', { pairingError: 'WHATSAPP_CREDENTIAL_WRITE_FAILED' });
      expect(link.state).toBe('error');
      expect(notice).toHaveBeenCalledWith(link);
      await vi.advanceTimersByTimeAsync(29_000); expect(retry).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_000); expect(retry).toHaveBeenCalledTimes(1);
      // Still failing (the disk is still full): tried again later, with a longer wait.
      await vi.advanceTimersByTimeAsync(59_000); expect(retry).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_000); expect(retry).toHaveBeenCalledTimes(2);
      expect(retry).toHaveBeenCalledWith('workspace', 'connection');
      clearInterval((service as any).watchdog);
    } finally { vi.useRealTimers(); }
  });

  it('never retries a link that needs the owner, and forgets a recovery when the account is removed', async () => {
    vi.useFakeTimers();
    try {
      const { service, socket } = await connected(vi.fn().mockResolvedValue({}));
      const retry = vi.spyOn(service, 'retry').mockResolvedValue({ id: 'connection' });
      socket.ev.emit('connection.update', { pairingError: 'WHATSAPP_PASSKEY_REQUIRED' });
      await vi.advanceTimersByTimeAsync(10 * 60_000); expect(retry).not.toHaveBeenCalled();
      (service as any).scheduleRecovery({ workspaceId: 'workspace', id: 'connection' });
      (service as any).clearRecovery('connection');
      await vi.advanceTimersByTimeAsync(10 * 60_000); expect(retry).not.toHaveBeenCalled();
      clearInterval((service as any).watchdog);
    } finally { vi.useRealTimers(); }
  });
});
