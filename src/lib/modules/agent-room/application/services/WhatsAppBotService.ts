import { botOwnerMessageService } from './BotOwnerMessageService.js';
import { validWhatsAppJid as validJid, whatsAppInboundSender, whatsAppOutputId, isWhatsAppOutputId } from '../../domain/whatsapp-messages.js';
import { botConnectionRepository, type BotConnection } from '../../infrastructure/repositories/BotConnectionRepository.js';
import { channelBindingRepository } from '../../infrastructure/repositories/ChannelBindingRepository.js';
import { channelRepository } from '../../infrastructure/repositories/ChannelRepository.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';
import { directChannel, senderAllowed, channelPrefixAllowed, type ChannelBinding } from '../../domain/channels.js';
import { WorkspaceAttachmentDto, WorkspaceAttachmentDeleteDto } from '../dto/WorkspaceAttachmentDto.js';
import { workspaceAttachmentService } from './WorkspaceAttachmentService.js';
import { channelService } from './ChannelService.js';
import { autonomyPolicyService } from './AutonomyPolicyService.js';
import { desktopSecretService } from '../../infrastructure/secrets/DesktopSecretService.js';
import type { BotArtifact } from '../../domain/bot-artifacts.js';
import type { WorkspaceAttachment } from '../../domain/types.js';
import type { WAMessage } from '@whiskeysockets/baileys';
import type { WhatsAppSecureAuth } from '../../infrastructure/integrations/WhatsAppSecureAuth.js';
import { allowedWhatsAppMediaUrl, downloadWhatsAppMedia } from '../../infrastructure/integrations/WhatsAppMedia.js';
import { quotedWhatsAppMessage } from '../../infrastructure/integrations/WhatsAppQuotedMessage.js';
import { persistedWhatsAppOrigin, whatsAppOriginSchema, type WhatsAppQuote } from '../../contracts/schemas/whatsapp-message.schema.js';
import { channelTextChunks } from '../../domain/bot-artifacts.js';
import { formatWhatsAppText } from '../../domain/whatsapp-format.js';
import { attentionService } from './AttentionService.js';
import { attentionRepository } from '../../infrastructure/repositories/AttentionRepository.js';
import { nativeNotificationService } from './NativeNotificationService.js';
import { settingsService } from './SettingsService.js';
import { broadcastBotConnectionsChanged } from '../../infrastructure/BotConnectionEvents.js';
import * as m from '$lib/paraglide/messages.js';
import type { ZapoSecureStore } from '../../infrastructure/integrations/ZapoSecureStore.js';
import type { ZapoWhatsAppTransport } from '../../infrastructure/integrations/ZapoWhatsAppTransport.js';
import type { WhatsAppTransport } from '../../infrastructure/integrations/WhatsAppTransport.js';
import { BOT_EXTERNAL, externalReplyText, sameWhatsAppAccount } from '../../domain/bot-external.js';
import { ownerDecision } from '../../domain/bot-owner-requests.js';
import type { BotExternalRoute } from '../../contracts/schemas/bot-safety.schema.js';

const logger = { level: 'silent', child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {} };
type Link = {
  connection: BotConnection; auth: WhatsAppSecureAuth | ZapoSecureStore; socket: WhatsAppTransport | null;
  zapo?: ZapoWhatsAppTransport;
  state: 'connecting' | 'qr' | 'connected' | 'offline' | 'error'; qr: string | null; error: string | null;
  chats: Map<string, string>; stopped: boolean; retry: ReturnType<typeof setTimeout> | null;
  drainRetry: ReturnType<typeof setTimeout> | null;
  wakeDrain?: () => void;
  pending: WAMessage[]; saveTail: Promise<unknown>; draining: boolean; attempts: number; epoch: number;
  disconnectTimer?: ReturnType<typeof setTimeout> | null;
  /** Consecutive unanswered liveness pings while the link reports connected. */
  pingFailures?: number; pinging?: boolean;
  /** Who spoke recently in each chat, so the owner can point at a third-party bot (LID or phone JID). */
  recentSenders?: Map<string, Map<string, { name: string; at: number }>>;
};
const PENDING_LIMIT = 64;
/** A "connected" link is pinged this often; two unanswered pings in a row rebuild it. */
const WATCHDOG_MS = 60_000;
const WATCHDOG_FAILURES = 2;
/** One question to a third-party bot waiting for its reply in one chat of one linked account. */
type ExternalWait = {
  chatId: string; senders: string[]; questionId: string; replies: string[];
  settle: ReturnType<typeof setTimeout> | null; finish: (answer: string | null) => void;
};

/** Linked-device WhatsApp. All keys and pending encrypted messages stay in desktop secure storage. */
export class WhatsAppBotService {
  private links = new Map<string, Link>();
  private watchdog: ReturnType<typeof setInterval> | null = null;
  /** Links stopped by a failed credential write (a full disk, a locked store), retried until they reopen. */
  private recoveries = new Map<string, { timer: ReturnType<typeof setTimeout> | null; attempts: number }>();
  private groupNames = new WeakMap<Link, Map<string, { epoch: number; pending: boolean; retryAt: number }>>();
  /** One open question per account and chat, so an unquoted reply can never answer the wrong customer. */
  private externalWaits = new Map<string, ExternalWait>();
  private externalQueues = new Map<string, Promise<unknown>>();
  /** Recently sent bot message IDs -> the route that sent them, so a quoted reply reaches that bot. */
  private sentByRoute = new Map<string, string>();
  private rememberSent(messageId: string, bindingId: string) {
    this.sentByRoute.delete(messageId); this.sentByRoute.set(messageId, bindingId);
    if (this.sentByRoute.size > 5_000) this.sentByRoute.delete(this.sentByRoute.keys().next().value!);
  }

  /**
   * The route whose bot sent the message this one quotes, if any. Replying to a bot's message
   * addresses that bot even without its leading command; sender rules still apply.
   */
  private async quotedRoute(content: Record<string, unknown> | undefined, bindings: ChannelBinding[]): Promise<string | null> {
    const contexts = Object.values(content ?? {}).map(value => (value && typeof value === 'object' ? (value as { contextInfo?: { stanzaId?: string | null } }).contextInfo : undefined));
    const quotedId = contexts.map(context => context?.stanzaId).find(id => isWhatsAppOutputId(id));
    if (!quotedId) return null;
    const known = this.sentByRoute.get(quotedId);
    if (known && bindings.some(binding => binding.id === known)) return known;
    // After a restart the IDs are recomputed from each route's recent replies (they are deterministic).
    for (const binding of bindings) {
      const recent = await channelRepository.listForBinding(binding.workspaceId, directChannel(binding.nodeId), binding.id, 40).catch(() => []);
      for (const message of recent) {
        if (message.authorKind !== 'agent') continue;
        const parts = ['text', 'file:0', 'file:1', 'file:2', 'file:3', 'file:4', 'file:5'];
        if (parts.some(part => whatsAppOutputId(binding.id, message.id, part) === quotedId)) { this.rememberSent(quotedId, binding.id); return binding.id; }
      }
    }
    return null;
  }
  private starts = new Map<string, Promise<Link>>();
  private lifecycle = new Map<string, Promise<unknown>>();
  private withLifecycle<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const run = (this.lifecycle.get(id) ?? Promise.resolve()).catch(() => undefined).then(operation);
    this.lifecycle.set(id, run);
    void run.finally(() => { if (this.lifecycle.get(id) === run) this.lifecycle.delete(id); }).catch(() => undefined);
    return run;
  }
  private notices = new Map<string, Promise<void>>();
  private pendingKey(link: Link) { return `automation:whatsapp:pending:${link.connection.workspaceId}:${link.connection.id}`; }
  private changed(workspaceId: string) {
    (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast?.({ type: 'workspaceChanged', workspaceId });
    broadcastBotConnectionsChanged();
  }
  private async require(workspaceId: string, id: string) {
    const connection = await botConnectionRepository.find(workspaceId, id);
    const workspace = await workspaceRepository.getWorkspace(workspaceId);
    if (!connection?.enabled || !workspace || workspace.suspendedAt) throw new Error('BOT_CONNECTION_UNAVAILABLE');
    return connection;
  }
  /** A route may live in any workspace. Its account stays owned by, and pauses with, the workspace that linked it. */
  private async requireRoute(binding: ChannelBinding) {
    const connection = await botConnectionRepository.findById(binding.integrationId);
    if (!connection) throw new Error('BOT_CONNECTION_UNAVAILABLE');
    const [, workspace] = await Promise.all([this.require(connection.workspaceId, connection.id), workspaceRepository.getWorkspace(binding.workspaceId)]);
    if (!workspace || workspace.suspendedAt) throw new Error('BOT_CONNECTION_UNAVAILABLE');
    return connection;
  }
  /** Bot routes of one linked account in every workspace that reuses it. */
  private routes(connectionId: string) { return channelBindingRepository.listByIntegration(connectionId, 'whatsapp'); }
  private changedRoutes(connection: BotConnection, routes: ChannelBinding[]) {
    for (const workspaceId of new Set([connection.workspaceId, ...routes.map(binding => binding.workspaceId)])) this.changed(workspaceId);
  }
  /** A revoked session is visible on every route that depended on it, in any workspace; reconnecting clears it. */
  private async markRelink(connection: BotConnection, required: boolean) {
    const routes = await this.routes(connection.id);
    const affected = routes.filter(binding => required || binding.lastError === 'WHATSAPP_RELINK_REQUIRED');
    for (const binding of affected) await channelBindingRepository.update(binding.id, { lastError: required ? 'WHATSAPP_RELINK_REQUIRED' : null });
    if (affected.length) this.changedRoutes(connection, affected);
  }
  async create(workspaceId: string, name: string) {
    if ((await botConnectionRepository.list(workspaceId)).length >= 5) throw new Error('BOT_CONNECTION_LIMIT');
    const connection = await botConnectionRepository.create(workspaceId, name);
    try { await this.open(connection, true); return { id: connection.id }; }
    catch (error) {
      await botConnectionRepository.remove(workspaceId, connection.id);
      throw error;
    }
  }
  async restore() {
    for (const connection of await botConnectionRepository.list()) {
      if (connection.enabled) void this.open(connection).catch(() => this.notice(connection, 'unavailable'));
      else void this.notice(connection, 'relink');
    }
  }
  private notice(connection: BotConnection, kind: 'relink' | 'offline' | 'unavailable', link?: Link): Promise<void> {
    const previous = this.notices.get(connection.id) ?? Promise.resolve();
    const run = previous.then(async () => {
      const recovered = () => Boolean(link?.stopped || link?.state === 'connected');
      if (recovered()) return;
      const current = await botConnectionRepository.find(connection.workspaceId, connection.id);
      const workspace = await workspaceRepository.getWorkspace(connection.workspaceId);
      if (!current || !workspace || workspace.suspendedAt) return;
      const correlationId = `whatsapp:${connection.id}:${kind === 'relink' ? 'relink' : 'offline'}`;
      // A revoked session keeps the same identity across app restarts. Reading
      // or dismissing its notice must not generate another OS notification.
      if (kind === 'relink' ? await attentionRepository.hasCorrelation(workspace.id, correlationId)
        : await attentionRepository.hasUnresolved(workspace.id, correlationId)) return;
      if (recovered()) return;
      if (kind === 'relink') await attentionService.resolveSource(workspace.id, 'whatsapp_connection', connection.id);
      const language = await settingsService.get('uiLanguage');
      const locale = language === 'pt-BR' || language === 'es' ? language : 'en';
      const title = m['bots.whatsapp_notice_title']({}, { locale });
      const body = kind === 'relink' ? m['bots.whatsapp_notice_relink']({}, { locale }) : m['bots.whatsapp_notice_offline']({}, { locale });
      await attentionService.raise({ workspaceId: workspace.id, nodeId: null, category: 'system', severity: 'warning',
        title, body, sourceType: 'whatsapp_connection', sourceId: connection.id, correlationId, action: { target: 'bots' } });
      if (!recovered()) await nativeNotificationService.send(workspace, { kind: 'attention', title: current.name, message: body });
    }).catch(() => { console.warn('WHATSAPP_CONNECTION_NOTICE_FAILED'); });
    this.notices.set(connection.id, run);
    void run.finally(() => { if (this.notices.get(connection.id) === run) this.notices.delete(connection.id); });
    return run;
  }
  private scheduleDisconnectNotice(link: Link) {
    if (link.disconnectTimer || link.stopped) return;
    link.disconnectTimer = setTimeout(() => {
      link.disconnectTimer = null;
      void this.notice(link.connection, 'offline', link);
    }, 60_000);
    link.disconnectTimer.unref?.();
  }
  private async resolveConnectionNotice(connection: BotConnection, link?: Link) {
    if (link?.disconnectTimer) clearTimeout(link.disconnectTimer);
    if (link) link.disconnectTimer = null;
    await this.notices.get(connection.id);
    await attentionService.resolveSource(connection.workspaceId, 'whatsapp_connection', connection.id);
  }
  private connectionClosed(link: Link, code: number | undefined, reasons: { loggedOut: number; connectionReplaced: number }) {
    link.epoch++;
    link.qr = null; link.state = 'offline'; link.socket = null;
    if (code === reasons.loggedOut || code === reasons.connectionReplaced) {
      link.error = code === reasons.loggedOut ? 'WHATSAPP_LOGGED_OUT' : 'WHATSAPP_CONNECTION_REPLACED';
      link.connection.enabled = false;
      if (link.retry) clearTimeout(link.retry);
      link.retry = null;
      if (link.disconnectTimer) clearTimeout(link.disconnectTimer);
      link.disconnectTimer = null;
      void botConnectionRepository.disable(link.connection.workspaceId, link.connection.id)
        .then(() => { void this.markRelink(link.connection, true).catch(() => { console.warn('WHATSAPP_ROUTE_STATUS_FAILED'); }); void botOwnerMessageService.revoke(link.connection.workspaceId, link.connection.id).catch(() => { console.warn('BOT_OWNER_AUTH_REVOKE_FAILED'); }); return this.notice(link.connection, 'relink', link); }).catch(() => { console.warn('WHATSAPP_CONNECTION_NOTICE_FAILED'); });
    } else { this.scheduleDisconnectNotice(link); this.reconnect(link); }
  }
  private open(connection: BotConnection, allowInteractiveUnlock = false): Promise<Link> {
    return this.withLifecycle(connection.id, () => this.openOnce(connection, allowInteractiveUnlock));
  }
  private async openOnce(connection: BotConnection, allowInteractiveUnlock = false): Promise<Link> {
    await this.require(connection.workspaceId, connection.id);
    const current = this.links.get(connection.id);
    if (current && !current.stopped) return Promise.resolve(current);
    const starting = this.starts.get(connection.id);
    if (starting) return starting;
    const run = (async () => {
      const { WhatsAppSecureAuth } = await import('../../infrastructure/integrations/WhatsAppSecureAuth.js');
      const options = { allowInteractiveUnlock };
      // Keep registered preview sessions on their original transport. Fresh or
      // unpaired links use Zapo; no linked account is silently logged out.
      const useZapo = Boolean(await desktopSecretService.get(`automation:whatsapp:zapo:${connection.workspaceId}:${connection.id}`, options))
        || !await WhatsAppSecureAuth.hasRegistered(connection.workspaceId, connection.id, desktopSecretService, options);
      const auth = useZapo ? await (await import('../../infrastructure/integrations/ZapoSecureStore.js')).ZapoSecureStore.open(connection.workspaceId, connection.id, desktopSecretService, options)
        : await WhatsAppSecureAuth.open(connection.workspaceId, connection.id, desktopSecretService, options);
      const link: Link = { connection, auth, socket: null, state: 'connecting', qr: null, error: null,
        chats: new Map(), stopped: false, retry: null, drainRetry: null, pending: [], saveTail: Promise.resolve(), draining: false, attempts: 0, epoch: 0 };
      try {
        const previous = await desktopSecretService.get(this.pendingKey(link));
        if (previous) {
          const { BufferJSON } = await import('@whiskeysockets/baileys');
          if (Buffer.byteLength(previous) > 2 * 1024 * 1024) throw new Error('WHATSAPP_PENDING_LIMIT');
          const pending = JSON.parse(previous, BufferJSON.reviver);
          if (!Array.isArray(pending) || pending.length > PENDING_LIMIT) throw new Error('WHATSAPP_PENDING_INVALID');
          link.pending = pending;
        }
        this.links.set(connection.id, link);
        await this.connect(link);
      }
      catch (error) {
        link.stopped = true; link.epoch++;
        await link.socket?.end(undefined);
        await auth.close(); this.links.delete(connection.id);
        throw error;
      }
      return link;
    })();
    this.starts.set(connection.id, run);
    void run.finally(() => { if (this.starts.get(connection.id) === run) this.starts.delete(connection.id); }).catch(() => undefined);
    return run;
  }
  private async connect(link: Link) {
    await this.require(link.connection.workspaceId, link.connection.id);
    if (link.stopped) return;
    const { default: makeWASocket, DisconnectReason, proto } = await import('@whiskeysockets/baileys');
    this.ensureWatchdog();
    const epoch = ++link.epoch;
    const isCurrent = () => !link.stopped && link.epoch === epoch;
    let socket: WhatsAppTransport;
    const auth = link.auth;
    if ('engine' in auth && auth.engine === 'zapo') {
      const { ZapoWhatsAppTransport } = await import('../../infrastructure/integrations/ZapoWhatsAppTransport.js');
      link.zapo ??= new ZapoWhatsAppTransport(auth, link.connection.id);
      socket = await link.zapo.create(isCurrent, event => this.linkEvent(link, event));
    } else if ('forSession' in auth) {
      const legacy = makeWASocket({ auth: auth.forSession(isCurrent), logger, markOnlineOnConnect: false, syncFullHistory: false,
        // Import contact names, never past conversations or their attachments.
        shouldSyncHistoryMessage: message => message.syncType === proto.HistorySync.HistorySyncType.PUSH_NAME,
        browser: ['Orkestrai', 'Desktop', '1.0.0'], defaultQueryTimeoutMs: 15_000,
        getMessage: async () => undefined, connectTimeoutMs: 30_000 });
      legacy.ev.on('creds.update', () => {
        if (!isCurrent()) return;
        void auth.saveCreds(legacy.authState.creds, isCurrent).catch(() => { if (isCurrent()) this.fail(link, 'WHATSAPP_CREDENTIAL_WRITE_FAILED'); });
      });
      socket = Object.assign(legacy, { ping: async () => { await legacy.query({ tag: 'iq', attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' } }, 20_000); } });
    } else throw new Error('WHATSAPP_AUTH_UNAVAILABLE');
    link.socket = socket;
    const remember = (id: unknown, name: unknown) => {
      if (!isCurrent() || typeof id !== 'string' || !validJid(id)) return;
      if (!link.chats.has(id) && link.chats.size >= 1000) return;
      link.chats.set(id, (typeof name === 'string' && name.trim() ? name.trim() : link.chats.get(id) ?? id).slice(0, 120));
    };
    const contacts = (items: Array<{ id?: string; name?: string; notify?: string }>) => {
      if (!isCurrent()) return;
      for (const item of items.slice(0, 1000)) remember(item.id, item.name ?? item.notify);
      this.changed(link.connection.workspaceId);
    };
    socket.ev.on('contacts.upsert', contacts);
    socket.ev.on('contacts.update', contacts);
    socket.ev.on('messaging-history.set', history => contacts(history.contacts));
    socket.ev.on('chats.upsert', chats => { for (const chat of chats.slice(0, 1000)) remember(chat.id, chat.name); this.changed(link.connection.workspaceId); });
    socket.ev.on('groups.upsert', groups => { for (const group of groups.slice(0, 1000)) remember(group.id, group.subject); this.changed(link.connection.workspaceId); });
    // A renamed group keeps its routes; only the name shown in the app follows the new subject.
    socket.ev.on('groups.update', groups => { for (const group of groups.slice(0, 1000)) if (group.subject) remember(group.id, group.subject); this.changed(link.connection.workspaceId); });
    socket.ev.on('connection.update', update => {
      if (link.stopped || link.socket !== socket) return;
      if ('pairingError' in update && ['WHATSAPP_PASSKEY_REQUIRED', 'WHATSAPP_CREDENTIAL_WRITE_FAILED'].includes(String(update.pairingError))) {
        link.epoch++; link.state = 'error'; link.qr = null; link.error = String(update.pairingError);
        if (link.retry) clearTimeout(link.retry); link.retry = null;
        // A failed write is usually temporary (a full disk). The saved session is
        // reopened on a backoff instead of leaving the account silent until restart;
        // the owner is told if it stays down. A passkey needs the owner instead.
        if (update.pairingError === 'WHATSAPP_CREDENTIAL_WRITE_FAILED') { this.scheduleDisconnectNotice(link); this.scheduleRecovery(link.connection); }
        this.changed(link.connection.workspaceId); return;
      }
      if (update.qr) { this.linkEvent(link, 'qr'); link.qr = update.qr.slice(0, 4096); link.state = 'qr'; }
      if (update.connection === 'open') {
        this.linkEvent(link, 'open'); link.qr = null; link.state = 'connected'; link.error = null; link.attempts = 0; void this.drain(link);
        this.clearRecovery(link.connection.id);
        void this.markRelink(link.connection, false).catch(() => { console.warn('WHATSAPP_ROUTE_STATUS_FAILED'); });
        void this.resolveConnectionNotice(link.connection, link).catch(() => { console.warn('WHATSAPP_CONNECTION_NOTICE_FAILED'); });
        void socket.groupFetchAllParticipating().then(groups => {
          if (!isCurrent()) return;
          for (const group of Object.values(groups).slice(0, 1000)) remember(group.id, group.subject);
          this.changed(link.connection.workspaceId);
        }).catch(() => { if (isCurrent()) { link.error = 'WHATSAPP_CONTACTS_UNAVAILABLE'; this.changed(link.connection.workspaceId); } });
      }
      if (update.connection === 'close') {
        const code = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        this.linkEvent(link, 'close', code); this.connectionClosed(link, code, DisconnectReason);
      }
      this.changed(link.connection.workspaceId);
    });
    socket.ev.on('messages.upsert', update => {
      if (update.type !== 'notify' || link.stopped || link.socket !== socket) return;
      for (const message of update.messages) void this.receive(link, message).catch(() => this.fail(link, 'WHATSAPP_MESSAGE_STORE_FAILED'));
    });
  }
  private linkEvent(link: Link, event: string, code?: number) {
    // Safe diagnostics: never log QR data, credentials, messages, names or JIDs.
    if (!['qr', 'open', 'close', 'pairing_refresh', 'passkey_required', 'paired', 'transport_error', 'stalled'].includes(event)) return;
    console.info('[whatsapp-link]', JSON.stringify({ connectionId: link.connection.id,
      engine: 'engine' in link.auth ? link.auth.engine : 'baileys', event,
      ...(typeof code === 'number' && Number.isInteger(code) ? { code } : {}) }));
  }
  /**
   * A transport can go silent (after the computer sleeps, or when its own resume
   * gives up) while still reporting "connected": no message arrives and nothing
   * says why. Each connected link is pinged; one that stops answering is rebuilt
   * from its saved session, exactly like reopening the app, without a new QR.
   */
  private ensureWatchdog() {
    if (this.watchdog) return;
    this.watchdog = setInterval(() => { for (const link of this.links.values()) void this.checkAlive(link); }, WATCHDOG_MS);
    this.watchdog.unref?.();
  }
  private async checkAlive(link: Link) {
    const socket = link.socket;
    if (link.stopped || link.state !== 'connected' || !socket?.ping || link.pinging) return;
    link.pinging = true;
    try {
      await socket.ping();
      if (link.socket === socket) link.pingFailures = 0;
    } catch {
      if (link.stopped || link.socket !== socket || link.state !== 'connected') return;
      link.pingFailures = (link.pingFailures ?? 0) + 1;
      if (link.pingFailures < WATCHDOG_FAILURES) return;
      link.pingFailures = 0;
      this.linkEvent(link, 'stalled');
      this.connectionClosed(link, 428, { loggedOut: 401, connectionReplaced: 440 });
      await Promise.resolve(socket.end(undefined)).catch(() => undefined);
      this.changed(link.connection.workspaceId);
    } finally { link.pinging = false; }
  }
  private scheduleRecovery(connection: BotConnection) {
    const current = this.recoveries.get(connection.id) ?? { timer: null, attempts: 0 };
    if (current.timer) return;
    const wait = Math.min(5 * 60_000, 30_000 * 2 ** Math.min(4, current.attempts++));
    current.timer = setTimeout(() => {
      current.timer = null;
      void this.retry(connection.workspaceId, connection.id).catch(() => { if (this.recoveries.get(connection.id) === current) this.scheduleRecovery(connection); });
    }, wait);
    current.timer.unref?.();
    this.recoveries.set(connection.id, current);
  }
  private clearRecovery(id: string) {
    const current = this.recoveries.get(id);
    if (current?.timer) clearTimeout(current.timer);
    this.recoveries.delete(id);
  }
  private reconnect(link: Link) {
    if (link.retry || link.stopped || !link.connection.enabled) return;
    const wait = Math.min(60_000, 1000 * 2 ** Math.min(6, link.attempts++));
    link.retry = setTimeout(() => {
      link.retry = null;
      void this.connect(link).catch(() => { if (!link.stopped) { link.state = 'error'; link.error = 'WHATSAPP_RECONNECT_FAILED'; this.reconnect(link); } });
    }, wait);
    link.retry.unref?.();
  }
  private fail(link: Link, code: string) {
    link.error = code; link.state = 'error'; this.changed(link.connection.workspaceId);
    void link.socket?.end(new Error(code));
  }
  private async persistPending(link: Link) {
    const { BufferJSON } = await import('@whiskeysockets/baileys');
    const json = JSON.stringify(link.pending, BufferJSON.replacer);
    if (Buffer.byteLength(json) > 2 * 1024 * 1024) throw new Error('WHATSAPP_PENDING_LIMIT');
    await desktopSecretService.set(this.pendingKey(link), json);
  }
  private mutatePending(link: Link, operation: () => Promise<void>) {
    const run = link.saveTail.catch(() => undefined).then(async () => { if (link.stopped) return; await operation(); });
    link.saveTail = run;
    return run;
  }
  private async nameGroup(link: Link, chat: string): Promise<void> {
    const socket = link.socket, epoch = link.epoch;
    if (!socket || link.stopped || !validJid(chat) || link.chats.get(chat) !== chat) return;
    const requests = this.groupNames.get(link) ?? new Map();
    this.groupNames.set(link, requests);
    const previous = requests.get(chat);
    if (previous && previous.epoch === epoch && (previous.pending || previous.retryAt > Date.now())) return;
    const request = { epoch, pending: true, retryAt: 0 };
    requests.set(chat, request);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const metadata = await Promise.race([
        Promise.resolve().then(() => socket.groupMetadata(chat)),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 15_000); timer.unref?.(); }),
      ]);
      const subject = typeof metadata?.subject === 'string' ? metadata.subject.trim() : '';
      // A live group event or the new connection always wins over an older lookup.
      if (!subject || link.stopped || link.socket !== socket || link.epoch !== epoch || link.chats.get(chat) !== chat) return;
      link.chats.set(chat, subject.slice(0, 120));
      this.changed(link.connection.workspaceId);
    } catch {
      // A directory lookup must never interrupt message delivery. Retry on a later message.
    } finally {
      clearTimeout(timer);
      request.pending = false;
      request.retryAt = Date.now() + 30_000;
    }
  }

  private async receive(link: Link, message: WAMessage) {
    const chat = message.key.remoteJid ?? '';
    const sender = whatsAppInboundSender(message.key, link.socket?.user?.id);
    if (!sender || !message.message) return;
    const { normalizeMessageContent } = await import('@whiskeysockets/baileys');
    const content = normalizeMessageContent(message.message);
    // The owner answering an approval request with 1/2 in their own chat ("Message yourself").
    if (message.key.fromMe && this.selfChats(link).includes(chat) && await this.ownerReply(link, chat, content as Record<string, unknown> | undefined).catch(() => false)) return;
    if (!message.key.fromMe) this.rememberSender(link, chat, sender, message.pushName);
    // A third-party bot answering an open question is consumed here, never routed as a customer message.
    if (!message.key.fromMe && this.externalReply(link, chat, sender, content as Record<string, unknown> | undefined)) return;
    if (!content?.conversation && !content?.extendedTextMessage && !content?.imageMessage && !content?.documentMessage && !content?.audioMessage) return;
    const discovered = link.chats.size < 1000 && !link.chats.has(chat);
    if (discovered) {
      // A group first seen through a message is named after its subject, never after whoever wrote in it.
      const group = chat.endsWith('@g.us');
      link.chats.set(chat, (group ? chat : message.pushName || chat).slice(0, 120));
    }
    if (chat.endsWith('@g.us') && link.chats.get(chat) === chat) void this.nameGroup(link, chat);
    const bindings = (await this.routes(link.connection.id)).filter(binding => binding.enabled && binding.externalChatId === chat);
    const body = String(content?.conversation ?? content?.extendedTextMessage?.text ?? content?.imageMessage?.caption ?? content?.documentMessage?.caption ?? '');
    const quotedRoute = await this.quotedRoute(content as Record<string, unknown> | undefined, bindings);
    if (!bindings.some(binding => senderAllowed(binding, sender, null) && (content?.audioMessage || channelPrefixAllowed(binding, body) || binding.id === quotedRoute))) { if (discovered) this.changed(link.connection.workspaceId); return; }
    await this.mutatePending(link, async () => {
      if (link.pending.some(item => item.key.id === message.key.id && item.key.remoteJid === chat)) return;
      if (link.pending.length >= PENDING_LIMIT) throw new Error('WHATSAPP_PENDING_LIMIT');
      const saved = { key: message.key, message: message.message, messageTimestamp: message.messageTimestamp, pushName: message.pushName };
      link.pending.push(saved);
      try { await this.persistPending(link); } catch (error) { link.pending.pop(); throw error; }
    });
    void this.drain(link);
  }
  private async drain(link: Link) {
    if (link.stopped) return;
    if (link.draining) { link.wakeDrain?.(); return; }
    link.draining = true;
    const blockedChats = new Set<string>();
    const active = new Map<string, Promise<void>>();
    let retry = false;
    const deliver = async (message: WAMessage) => {
      try { await this.dispatch(link, message); }
      catch (error) {
        const code = error instanceof Error ? error.message : '';
        if (!['CHANNEL_ATTACHMENT_TOO_LARGE', 'CHANNEL_ATTACHMENT_DENIED', 'BOT_AUDIO_UNREADABLE', 'BOT_AUDIO_NOT_READY', 'BOT_AUDIO_EMPTY'].includes(code)) throw error;
        link.error = code;
        const affected = (await this.routes(link.connection.id)).filter(binding => binding.externalChatId === message.key.remoteJid);
        if (code.startsWith('BOT_AUDIO_')) {
          // Raised where the affected bots live, including workspaces that reuse this account.
          for (const workspaceId of new Set(affected.length ? affected.map(binding => binding.workspaceId) : [link.connection.workspaceId])) {
            await attentionService.raiseOnce({ workspaceId, nodeId: null, category: 'message', severity: 'warning',
              title: m['bots.audio_failed_title'](), body: code === 'BOT_AUDIO_NOT_READY' ? m['bots.audio_not_ready']() : m['bots.audio_unreadable'](),
              sourceType: 'bot_audio', sourceId: link.connection.id, correlationId: `bot_audio:${link.connection.id}`, action: { target: 'bots' } });
          }
        }
        for (const binding of affected) await channelBindingRepository.update(binding.id, { lastError: code });
        this.changedRoutes(link.connection, affected);
      }
      await this.mutatePending(link, async () => {
        const old = link.pending;
        link.pending = old.filter(item => !(item.key.id === message.key.id && item.key.remoteJid === message.key.remoteJid));
        try { await this.persistPending(link); } catch (error) { link.pending = old; throw error; }
      });
    };
    try {
      while (!link.stopped) {
        await link.saveTail.catch(() => undefined);
        // At most three chats work concurrently. Each chat retains FIFO order;
        // new arrivals can use a free slot while another chat downloads a file.
        for (const message of link.pending) {
          if (active.size >= 3) break;
          const chat = message.key.remoteJid ?? '';
          if (active.has(chat) || blockedChats.has(chat)) continue;
          const run = deliver(message).catch(() => { blockedChats.add(chat); retry = true; })
            .finally(() => active.delete(chat));
          active.set(chat, run);
        }
        if (!active.size) break;
        const incoming = new Promise<void>(resolve => { link.wakeDrain = resolve; });
        await Promise.race([...active.values(), incoming]);
        link.wakeDrain = undefined;
      }
    } finally {
      // Never release the drain while an earlier delivery is still in flight.
      await Promise.allSettled([...active.values()]);
      link.wakeDrain = undefined; link.draining = false;
      if (retry && !link.stopped) {
        link.error = 'WHATSAPP_MESSAGE_PENDING'; this.changed(link.connection.workspaceId);
        if (!link.drainRetry) { link.drainRetry = setTimeout(() => { link.drainRetry = null; void this.drain(link); }, 15_000); link.drainRetry.unref?.(); }
      }
    }
  }
  private async dispatch(link: Link, message: WAMessage) {
    const { normalizeMessageContent } = await import('@whiskeysockets/baileys');
    const chat = message.key.remoteJid ?? '', sender = whatsAppInboundSender(message.key, link.socket?.user?.id);
    if (!sender) return;
    const content = normalizeMessageContent(message.message);
    const audio = content?.audioMessage;
    const media = content?.imageMessage ?? content?.documentMessage ?? audio;
    let body = String(content?.conversation ?? content?.extendedTextMessage?.text ?? ('caption' in (media ?? {}) ? (media as { caption?: string }).caption : '') ?? '').slice(0, 8000);
    const chatRoutes = (await this.routes(link.connection.id)).filter(binding => binding.enabled && binding.externalChatId === chat);
    const quotedRoute = await this.quotedRoute(content as Record<string, unknown> | undefined, chatRoutes);
    let bindings = chatRoutes.filter(binding => senderAllowed(binding, sender, null) && (audio || channelPrefixAllowed(binding, body) || binding.id === quotedRoute));
    if (!bindings.length) return;
    let audioBytes: Buffer | null = null;
    if (audio) {
      if (Number(audio.fileLength ?? 0) > 10 * 1024 * 1024 || Number(audio.seconds ?? 0) > 300) throw new Error('CHANNEL_ATTACHMENT_TOO_LARGE');
      if (audio.url && !allowedWhatsAppMediaUrl(audio.url)) throw new Error('CHANNEL_ATTACHMENT_DENIED');
      audioBytes = await downloadWhatsAppMedia(message);
      const { botAudioService } = await import('./BotAudioService.js');
      body = await botAudioService.transcribe(audioBytes);
      const { voicePrefixBody } = await import('../../domain/bot-voice-prefix.js');
      const matches = bindings.map(binding => ({ binding, body: voicePrefixBody(body, binding.replyPrefixes) })).filter(item => channelPrefixAllowed(item.binding, item.body));
      if (matches.length !== 1) return; // Never guess between two spoken bot names.
      bindings = [matches[0].binding]; body = matches[0].body;
    }
    const quoted = quotedWhatsAppMessage(message);
    type PreparedQuote = { meta: WhatsAppQuote; bytes: Buffer | null; filename: string; mimeType: string };
    let quotePreparation: Promise<PreparedQuote | null> | null = null;
    const prepareQuote = (): Promise<PreparedQuote | null> => quotePreparation ??= (async () => {
      if (!quoted) return null;
      const q = normalizeMessageContent(quoted.input?.message);
      const media = q?.imageMessage ?? q?.documentMessage ?? q?.audioMessage;
      if (!quoted.input || !media) return { meta: quoted.meta, bytes: null, filename: '', mimeType: '' };
      try {
        if (Number(media.fileLength ?? 0) > 10 * 1024 * 1024 || q?.audioMessage && Number(q.audioMessage.seconds ?? 0) > 300) throw new Error('CHANNEL_ATTACHMENT_TOO_LARGE');
        if (media.url && !allowedWhatsAppMediaUrl(media.url)) throw new Error('CHANNEL_ATTACHMENT_DENIED');
        const bytes = await downloadWhatsAppMedia(quoted.input);
        let text = quoted.meta.text;
        if (q?.audioMessage) {
          const { botAudioService } = await import('./BotAudioService.js');
          text = (await botAudioService.transcribe(bytes)).slice(0, 4000);
        }
        const mimeType = media.mimetype ?? 'application/octet-stream';
        const filename = String(q?.documentMessage?.fileName ?? (q?.audioMessage ? `quoted-voice.${mimeType.includes('mpeg') ? 'mp3' : mimeType.includes('wav') ? 'wav' : 'ogg'}` : `quoted-photo.${mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg'}`)).slice(0, 180);
        return { meta: { ...quoted.meta, text }, bytes, filename, mimeType };
      } catch (error) {
        // An expired/unsupported quoted file is not an endless connection retry.
        // Its absence remains explicit input data; a model must ask for a resend.
        const code = error instanceof Error ? error.message : '';
        const unavailableReason = code === 'BOT_AUDIO_NOT_READY' ? 'audio_not_ready' : code.startsWith('BOT_AUDIO_') ? 'audio_unreadable' : 'download_failed';
        if (code === 'BOT_AUDIO_NOT_READY') await attentionService.raiseOnce({ workspaceId: link.connection.workspaceId, nodeId: null, category: 'message', severity: 'warning',
          title: m['bots.audio_failed_title'](), body: m['bots.audio_not_ready'](), sourceType: 'bot_audio', sourceId: link.connection.id,
          correlationId: `bot_audio:${link.connection.id}`, action: { target: 'bots' } });
        return { meta: { ...quoted.meta, unavailable: true, unavailableReason }, bytes: null, filename: '', mimeType: '' };
      }
    })();
    for (const binding of bindings) {
      await this.requireRoute(binding);
      const externalId = `${chat}:${message.key.id}`;
      const previous = await channelRepository.findExternal(binding.workspaceId, directChannel(binding.nodeId), binding.id, externalId.slice(0, 120));
      const attachments: WorkspaceAttachment[] = Array.isArray(previous?.meta.attachments) ? previous.meta.attachments as WorkspaceAttachment[] : [];
      const uploaded: WorkspaceAttachment[] = [];
      try {
        const preparedQuote = !previous ? await prepareQuote() : null;
        if (media && !previous) {
          if (Number(media.fileLength ?? 0) > 10 * 1024 * 1024) throw new Error('CHANNEL_ATTACHMENT_TOO_LARGE');
          if (media.url && !allowedWhatsAppMediaUrl(media.url)) throw new Error('CHANNEL_ATTACHMENT_DENIED');
          const bytes = audioBytes ?? await downloadWhatsAppMedia(message);
          const filename = content?.documentMessage?.fileName ?? (audio ? `voice-message.${audio.mimetype?.includes('mpeg') ? 'mp3' : audio.mimetype?.includes('wav') ? 'wav' : 'ogg'}` : 'photo.jpg');
          const file = new File([new Uint8Array(bytes)], filename.slice(0, 180), { type: media.mimetype ?? 'application/octet-stream' });
          const attachment = await workspaceAttachmentService.create(binding.workspaceId, WorkspaceAttachmentDto.fromFile(file));
          attachments.push(attachment); uploaded.push(attachment);
        }
        if (preparedQuote?.bytes) {
          const file = new File([new Uint8Array(preparedQuote.bytes)], preparedQuote.filename, { type: preparedQuote.mimeType });
          const attachment = await workspaceAttachmentService.create(binding.workspaceId, WorkspaceAttachmentDto.fromFile(file));
          attachments.push(attachment); uploaded.push(attachment);
        }
        const latest = await channelBindingRepository.find(binding.workspaceId, binding.id);
        if (link.stopped || !latest?.enabled || latest.integrationId !== link.connection.id || latest.nodeId !== binding.nodeId || latest.externalChatId !== chat || !senderAllowed(latest, sender, null) || !(channelPrefixAllowed(latest, body) || latest.id === quotedRoute)) continue;
        const scope = (await import('./BotSafetyService.js')).botSafetyService.bindingScope(latest);
        const ownerProof = await botOwnerMessageService.issue(latest, scope, message.key, link.socket?.user?.id);
        const participant = (message.key.participant ?? (chat.endsWith('@g.us') ? sender : '')).replace(/:\d+@/, '@');
        const origin = whatsAppOriginSchema.safeParse({ id: message.key.id, chatId: chat, fromMe: message.key.fromMe === true,
          participant: validJid(participant) ? participant : null, preview: channelTextChunks(body, 512)[0] ?? '' });
        await channelService.postExternal(binding.workspaceId, binding.nodeId, { body, via: 'whatsapp', bindingId: binding.id,
          ...(origin.success ? { whatsappOrigin: origin.data } : {}), ...(preparedQuote ? { quote: preparedQuote.meta } : {}),
          ...(ownerProof ? { ownerProof } : {}), expectedBindingScope: scope,
          sender: (message.pushName || sender).slice(0, 120), senderId: sender, externalId, attachments });
        await channelBindingRepository.update(binding.id, { lastInboundAt: new Date().toISOString(), lastError: null });
      } finally {
        for (const attachment of uploaded) await workspaceAttachmentService.remove(binding.workspaceId, WorkspaceAttachmentDeleteDto.fromAttachment(attachment)).catch(() => undefined);
      }
    }
  }
  /**
   * Accounts linked in this workspace first, then accounts linked in other workspaces that a bot here may
   * reuse without scanning a new QR code. Only the owner workspace links, relinks or removes an account.
   */
  async list(workspaceId: string) {
    const [connections, workspaces] = await Promise.all([botConnectionRepository.list(), workspaceRepository.listWorkspaces()]);
    const owners = new Map(workspaces.map(workspace => [workspace.id, workspace]));
    const visible = connections.filter(connection => owners.has(connection.workspaceId));
    const ordered = [...visible.filter(connection => connection.workspaceId === workspaceId),
      ...visible.filter(connection => connection.workspaceId !== workspaceId)
        .sort((a, b) => owners.get(a.workspaceId)!.name.localeCompare(owners.get(b.workspaceId)!.name))];
    return Promise.all(ordered.map(async connection => {
      const link = this.links.get(connection.id), owner = owners.get(connection.workspaceId)!, shared = connection.workspaceId !== workspaceId;
      const usedBy = [...new Set((await this.routes(connection.id)).map(binding => binding.workspaceId))]
        .filter(id => id !== connection.workspaceId && owners.has(id)).map(id => ({ workspaceId: id, workspaceName: owners.get(id)!.name }));
      const own = link?.socket?.user?.id?.split(/[:@]/)[0] ?? '';
      const state = owner.suspendedAt ? 'paused' : shared && link?.state === 'qr' ? 'offline' : link?.state ?? 'offline';
      return { ...connection, state, error: shared && !connection.enabled ? 'WHATSAPP_RELINK_REQUIRED' : link?.error ?? null,
        account: /^\d{5,22}$/.test(own) ? own : null, shared, ownerWorkspaceName: owner.name, usedBy,
        chats: [...(link?.chats.entries() ?? [])].map(([id, name]) => ({ id, name })) };
    }));
  }
  retry(workspaceId: string, id: string) {
    return this.withLifecycle(id, () => this.retryOnce(workspaceId, id));
  }
  private async retryOnce(workspaceId: string, id: string) {
    const connection = await botConnectionRepository.find(workspaceId, id);
    const workspace = await workspaceRepository.getWorkspace(workspaceId);
    if (!connection || !workspace || workspace.suspendedAt) throw new Error('BOT_CONNECTION_UNAVAILABLE');
    await this.starts.get(id)?.catch(() => undefined);
    const link = this.links.get(id);
    if (link) {
      link.stopped = true; link.epoch++;
      for (const timer of [link.retry, link.disconnectTimer, link.drainRetry]) if (timer) clearTimeout(timer);
      await link.socket?.end(undefined); await link.zapo?.close();
      await link.saveTail.catch(() => undefined);
      await link.auth.close().catch(() => undefined);
      this.links.delete(id);
    }
    // A revoked legacy session cannot resume. Seed the new transport without
    // deleting saved chats, routes, history or another connection's credentials.
    if (!connection.enabled) {
      await botOwnerMessageService.revoke(workspaceId, id);
      await desktopSecretService.delete(`automation:whatsapp:zapo:${workspaceId}:${id}`);
      const { ZapoSecureStore } = await import('../../infrastructure/integrations/ZapoSecureStore.js');
      const fresh = await ZapoSecureStore.open(workspaceId, id, desktopSecretService, { allowInteractiveUnlock: true });
      await fresh.close();
    }
    await botConnectionRepository.enable(workspaceId, id);
    connection.enabled = true;
    await this.openOnce(connection, true);
    this.changed(workspaceId);
    return { id };
  }
  async status(workspaceId: string, id: string) {
    if (!await botConnectionRepository.find(workspaceId, id)) return this.sharedStatus(workspaceId, id);
    const connection = await this.require(workspaceId, id), link = await this.open(connection);
    const { default: QRCode } = await import('qrcode');
    return { id, state: link.state, error: link.error, qr: link.qr ? await QRCode.toDataURL(link.qr, { margin: 2, width: 256 }) : null, shared: false };
  }
  /** Another workspace reuses a live session; it never receives the pairing QR code. */
  private async sharedStatus(workspaceId: string, id: string) {
    const [connection, workspace] = await Promise.all([botConnectionRepository.findById(id), workspaceRepository.getWorkspace(workspaceId)]);
    const owner = connection ? await workspaceRepository.getWorkspace(connection.workspaceId) : null;
    if (!connection || !workspace || !owner) throw new Error('BOT_CONNECTION_UNAVAILABLE');
    if (owner.suspendedAt) return { id, state: 'paused', error: null, qr: null, shared: true };
    if (!connection.enabled) return { id, state: 'offline', error: 'WHATSAPP_RELINK_REQUIRED', qr: null, shared: true };
    const link = await this.open(connection).catch(() => this.links.get(id) ?? null);
    return { id, state: !link || link.state === 'qr' ? 'offline' : link.state, error: link?.error ?? null, qr: null, shared: true };
  }
  disconnect(workspaceId: string, id: string) {
    return this.withLifecycle(id, () => this.disconnectOnce(workspaceId, id));
  }
  private async disconnectOnce(workspaceId: string, id: string) {
    // A removed account is never reopened by a pending recovery.
    this.clearRecovery(id);
    const connection = await botConnectionRepository.find(workspaceId, id);
    if (!connection) throw new Error('BOT_CONNECTION_NOT_FOUND');
    await botOwnerMessageService.revoke(workspaceId, id);
    await this.starts.get(id)?.catch(() => undefined);
    const link = this.links.get(id);
    if (link) {
      link.stopped = true;
      link.epoch++;
      if (link.retry) clearTimeout(link.retry);
      if (link.disconnectTimer) clearTimeout(link.disconnectTimer);
      if (link.drainRetry) clearTimeout(link.drainRetry);
      await link.socket?.end(undefined);
      await link.zapo?.close();
      await link.saveTail.catch(() => undefined);
      await link.auth.forget();
      await desktopSecretService.delete(`automation:whatsapp:${workspaceId}:${id}`);
      await desktopSecretService.delete(`automation:whatsapp:zapo:${workspaceId}:${id}`);
      await desktopSecretService.delete(this.pendingKey(link));
      this.links.delete(id);
    } else {
      await desktopSecretService.delete(`automation:whatsapp:${workspaceId}:${id}`);
      await desktopSecretService.delete(`automation:whatsapp:zapo:${workspaceId}:${id}`);
      await desktopSecretService.delete(`automation:whatsapp:pending:${workspaceId}:${id}`);
    }
    // Removing an account removes its routes everywhere, including workspaces that reused it.
    const routes = await this.routes(id);
    for (const binding of routes) await channelBindingRepository.delete(binding.workspaceId, binding.id);
    await botConnectionRepository.remove(workspaceId, id);
    await this.resolveConnectionNotice({ id, workspaceId, name: '', kind: 'whatsapp', enabled: false }, link);
    this.changedRoutes(connection, routes);
  }
  async disconnectWorkspace(workspaceId: string) {
    for (const connection of await botConnectionRepository.list(workspaceId)) await this.disconnect(workspaceId, connection.id);
  }
  private rememberSender(link: Link, chat: string, sender: string, pushName?: string | null) {
    if (!chat.endsWith('@g.us') || sender === chat) return;
    const chats = link.recentSenders ??= new Map();
    let senders = chats.get(chat);
    if (!senders) { if (chats.size >= 200) chats.delete(chats.keys().next().value!); senders = new Map(); chats.set(chat, senders); }
    senders.delete(sender);
    senders.set(sender, { name: String(pushName ?? '').replace(/[\u0000-\u001f]/g, '').slice(0, 80), at: Date.now() });
    if (senders.size > 30) senders.delete(senders.keys().next().value!);
  }

  /** Chats of a linked account and who spoke recently in one of them, for the owner's third-party bot setup. */
  async externalTargets(workspaceId: string, connectionId: string, chatId?: string) {
    const connection = await botConnectionRepository.findById(connectionId);
    if (!connection?.enabled) throw new Error('BOT_CONNECTION_UNAVAILABLE');
    if (connection.workspaceId !== workspaceId) await this.require(connection.workspaceId, connection.id);
    const link = this.links.get(connectionId);
    const chats = [...(link?.chats ?? new Map<string, string>()).entries()].map(([id, name]) => ({ id, name })).filter(chat => validJid(chat.id)).slice(0, 1000);
    const senders = chatId ? [...(link?.recentSenders?.get(chatId) ?? new Map()).entries()].reverse()
      .map(([id, value]) => ({ id, name: value.name, lastSeenAt: new Date(value.at).toISOString() })) : [];
    return { state: link?.state ?? 'offline', chats, senders };
  }

  /**
   * Sends one question to a third-party bot in an owner-fixed chat and waits for its reply.
   * A reply that quotes the question is taken at once; otherwise the next messages from the
   * configured bot are collected for a short settle window. Returns null when nothing arrives.
   */
  async askExternal(workspaceId: string, nodeId: string, route: BotExternalRoute, question: string, questionId: string, signal?: AbortSignal): Promise<string | null> {
    const key = `${route.connectionId}:${route.chatId}`;
    const previous = this.externalQueues.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.askExternalOnce(workspaceId, nodeId, route, question, questionId, signal));
    this.externalQueues.set(key, run);
    void run.finally(() => { if (this.externalQueues.get(key) === run) this.externalQueues.delete(key); }).catch(() => undefined);
    return run;
  }

  /** The linked account's own chat, by phone JID and by private identity (LID) when known. */
  private selfChats(link: Link): string[] {
    const user = link.socket?.user as { id?: string; lid?: string } | undefined;
    const phone = user?.id?.split(/[:@]/)[0] ?? '', lid = user?.lid?.split(/[:@]/)[0] ?? '';
    return [...(/^\d{5,22}$/.test(phone) ? [`${phone}@s.whatsapp.net`] : []), ...(/^\d{5,22}$/.test(lid) ? [`${lid}@lid`] : [])];
  }

  /** Puts an owner decision prompt in the linked account's own chat; returns its message ID for quoted 1/2 replies. */
  async notifyOwner(connectionId: string, text: string, key: string): Promise<string | null> {
    const connection = await botConnectionRepository.findById(connectionId);
    if (!connection?.enabled) return null;
    await this.require(connection.workspaceId, connection.id);
    const link = await this.open(connection);
    const self = this.selfChats(link)[0];
    if (link.state !== 'connected' || !link.socket || !self) return null;
    const sent = await link.socket.sendMessage(self, { text: formatWhatsAppText(text).slice(0, 4_000) }, { messageId: whatsAppOutputId(key, 'owner-notice', 'text') });
    return sent?.key.id ?? null;
  }

  /**
   * 1/2 (or yes/no) from the owner in their own chat decides the quoted request, or the only one
   * pending on this account. Anything else in that chat is left alone.
   */
  private async ownerReply(link: Link, chat: string, content: Record<string, unknown> | undefined): Promise<boolean> {
    const text = String(content?.conversation ?? (content?.extendedTextMessage as { text?: string } | undefined)?.text ?? '').trim();
    const decision = text.length <= 24 ? ownerDecision(text) : null;
    if (!decision) return false;
    const { botOwnerRequestService, ownerRequestOf } = await import('./BotOwnerRequestService.js');
    const pending = await botOwnerRequestService.pendingForConnection(link.connection.id);
    if (!pending.length) return false;
    const quoted = Object.values(content ?? {}).map(value => (value && typeof value === 'object' ? (value as { contextInfo?: { stanzaId?: string | null } }).contextInfo?.stanzaId : null)).find(Boolean);
    const locale = await settingsService.locale();
    const reply = (body: string) => link.socket?.sendMessage(chat, { text: body }, { messageId: whatsAppOutputId(`owner-reply:${link.connection.id}`, `${Date.now()}`, body.slice(0, 40)) }).catch(() => undefined);
    let target = null;
    if (quoted) {
      target = pending.find(question => ownerRequestOf(question)?.noticeId === quoted) ?? null;
      if (!target) return false;
    } else if (pending.length === 1) target = pending[0];
    else { await reply(m['bots.owner_request_whatsapp_pick']({ count: pending.length }, { locale })); return true; }
    try {
      await botOwnerRequestService.decide(target.workspaceId, target.id, decision, 'whatsapp');
      await reply(decision === 'approve' ? m['bots.owner_request_whatsapp_approved']({}, { locale }) : m['bots.owner_request_whatsapp_denied']({}, { locale }));
    } catch { await reply(m['bots.owner_request_whatsapp_decided']({}, { locale })); }
    return true;
  }

  private async askExternalOnce(workspaceId: string, nodeId: string, route: BotExternalRoute, question: string, questionId: string, signal?: AbortSignal): Promise<string | null> {
    signal?.throwIfAborted();
    const connection = await botConnectionRepository.findById(route.connectionId);
    if (!connection?.enabled) throw new Error('BOT_CONNECTION_UNAVAILABLE');
    await this.require(connection.workspaceId, connection.id);
    const link = await this.open(connection);
    if (link.state !== 'connected' || !link.socket) throw new Error('WHATSAPP_NOT_CONNECTED');
    const own = link.socket.user?.id ?? '';
    if (route.botSenders.some(sender => sameWhatsAppAccount(sender, own))) throw new Error('BOT_EXTERNAL_ROUTE_INVALID');
    // A typed phone number also matches the participant's private group identity (LID).
    const phones = [...new Set([...route.botSenders, route.chatId].filter(jid => jid.endsWith('@s.whatsapp.net')))];
    const lids = phones.length ? await (link.zapo?.lidsFor(phones) ?? Promise.resolve([])).catch(() => [] as string[]) : [];
    const senders = [...new Set([...route.botSenders, ...lids])];
    // A private chat may come back under the contact's private identity (LID) instead of its number.
    const chats = route.chatId.endsWith('@g.us') ? [route.chatId] : [...new Set([route.chatId, ...lids.filter(lid => senders.includes(lid))])];
    const keys = chats.map(chat => `${route.connectionId}:${chat}`);
    const mention = route.mention && route.chatId.endsWith('@g.us') ? route.botSenders[0] : null;
    const text = [route.prefix, mention ? `@${mention.split('@')[0]}` : '', question].filter(Boolean).join(' ').slice(0, 4_000);
    let finish!: (answer: string | null) => void;
    const answer = new Promise<string | null>(resolve => { finish = resolve; });
    const wait: ExternalWait = { chatId: route.chatId, senders, questionId, replies: [], settle: null, finish };
    // Registered before sending, so a fast reply cannot be missed.
    for (const key of keys) this.externalWaits.set(key, wait);
    const timeout = setTimeout(() => finish(wait.replies.length ? wait.replies.join('\n') : null), route.timeoutSeconds * 1000);
    const abort = () => finish(null);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      await autonomyPolicyService.execute({ workspaceId, capability: 'integration', operation: 'whatsapp.linked.send_message',
        target: route.chatId, mutation: true, risk: 'external_publication', actorType: 'agent', actorId: nodeId,
        input: { externalRouteId: route.id, messageId: questionId }, network: { url: 'https://web.whatsapp.com/', method: 'POST' }, certainty: 'semantic' }, async () => {
        if (link.stopped) throw new Error('BOT_CONNECTION_UNAVAILABLE');
        const sent = await link.socket!.sendMessage(route.chatId, { text, ...(mention ? { mentions: [mention] } : {}) }, { messageId: questionId });
        if (!sent?.key.id) throw new Error('WHATSAPP_DELIVERY_UNCONFIRMED');
        return { messageIds: [sent.key.id] };
      });
      const reply = await answer;
      signal?.throwIfAborted();
      return reply ? reply.slice(0, BOT_EXTERNAL.maxAnswerCharacters) : null;
    } finally {
      clearTimeout(timeout); if (wait.settle) clearTimeout(wait.settle);
      signal?.removeEventListener('abort', abort);
      for (const key of keys) if (this.externalWaits.get(key) === wait) this.externalWaits.delete(key);
    }
  }

  /** True when the message is the configured third-party bot answering the open question in this chat. */
  private externalReply(link: Link, chat: string, sender: string, content: Record<string, unknown> | undefined): boolean {
    const wait = this.externalWaits.get(`${link.connection.id}:${chat}`);
    if (!wait || !wait.senders.some(item => sameWhatsAppAccount(item, sender))) return false;
    const reply = externalReplyText(content);
    if (!reply) return true;
    wait.replies.push(reply.slice(0, BOT_EXTERNAL.maxAnswerCharacters));
    const contexts = Object.values(content ?? {}).map(value => (value && typeof value === 'object' ? (value as { contextInfo?: { stanzaId?: string | null } }).contextInfo : undefined));
    const quotesQuestion = contexts.some(context => context?.stanzaId === wait.questionId);
    if (wait.settle) clearTimeout(wait.settle);
    if (quotesQuestion) wait.finish(wait.replies.join('\n'));
    else { wait.settle = setTimeout(() => wait.finish(wait.replies.join('\n')), BOT_EXTERNAL.settleMs); wait.settle.unref?.(); }
    return true;
  }

  async send(workspaceId: string, nodeId: string, bindingId: string, body: string, messageId: string, artifacts: BotArtifact[] = [], source?: import('../../domain/channels.js').ChannelMessage, beforeDispatch?: () => Promise<void>, actor: 'agent' | 'user' = 'agent', mentions: string[] = []) {
    const binding = await channelBindingRepository.find(workspaceId, bindingId);
    if (!binding?.enabled || binding.kind !== 'whatsapp' || binding.nodeId !== nodeId || !validJid(binding.externalChatId)) throw new Error('BOT_CONNECTION_UNAVAILABLE');
    const connection = await this.requireRoute(binding), link = await this.open(connection);
    if (link.state !== 'connected' || !link.socket) throw new Error('WHATSAPP_NOT_CONNECTED');
    let quoted: WAMessage | undefined;
    if (source?.authorKind === 'external' && source.workspaceId === workspaceId && source.channel === directChannel(nodeId) && source.meta.bindingId === binding.id) {
      const origin = persistedWhatsAppOrigin(source.meta, binding.externalChatId);
      const legacyId = typeof source.meta.externalId === 'string' && source.meta.externalId.startsWith(binding.externalChatId + ':')
        ? source.meta.externalId.slice(binding.externalChatId.length + 1) : '';
      const value = origin ?? (!source.meta.whatsappOrigin && /^[^\s\u0000-\u001f]{1,128}$/u.test(legacyId)
        ? { id: legacyId, chatId: binding.externalChatId, fromMe: false, participant: typeof source.meta.senderId === 'string' && validJid(source.meta.senderId) ? source.meta.senderId : null,
          preview: channelTextChunks(source.body, 512)[0] ?? '' } : null);
      if (value && value.chatId === binding.externalChatId && source.meta.externalId === `${value.chatId}:${value.id}`.slice(0, 120)) {
        quoted = { key: { id: value.id, remoteJid: value.chatId, fromMe: value.fromMe, ...(value.participant ? { participant: value.participant } : {}) }, message: { conversation: value.preview } };
      }
    }
    const { integrationExecutionService } = await import('./IntegrationExecutionService.js');
    const files: Array<BotArtifact & { bytes: Buffer }> = [];
    for (const artifact of artifacts) {
      if (!artifact.sha256) throw new Error('BOT_ARTIFACT_INVALID');
      const bytes = await integrationExecutionService.readBotArtifact(workspaceId, nodeId, artifact.path, artifact.sha256);
      files.push({ ...artifact, bytes });
    }
    await autonomyPolicyService.execute({ workspaceId, capability: 'integration', operation: 'whatsapp.linked.send_message',
      target: binding.externalChatId, mutation: true, risk: 'external_publication', actorType: actor, actorId: actor === 'agent' ? nodeId : null,
      input: { bindingId, messageId }, network: { url: 'https://web.whatsapp.com/', method: 'POST' }, certainty: 'semantic' }, async () => {
      const latest = await channelBindingRepository.find(workspaceId, bindingId);
      if (!latest?.enabled || latest.externalChatId !== binding.externalChatId || link.stopped) throw new Error('BOT_CONNECTION_UNAVAILABLE');
      const { botArtifactText } = await import('../../domain/bot-artifacts.js');
      const text = formatWhatsAppText(botArtifactText(body, artifacts));
      const ids: string[] = [];
      const dispatch = async (...args: Parameters<WhatsAppTransport['sendMessage']>) => {
        try { return await link.socket!.sendMessage(...args); } catch (error) {
          // The transport refuses a link whose session stopped before writing
          // anything. While no part of this reply left, it can wait and be
          // sent once the account reopens, instead of being marked uncertain.
          if (!ids.length && error instanceof Error && error.message === 'WHATSAPP_CONNECTION_STALE') throw new Error('WHATSAPP_NOT_CONNECTED');
          throw error;
        }
      };
      if (text) {
        const id = whatsAppOutputId(binding.id, messageId, 'text');
        await beforeDispatch?.();
        const sent = await dispatch(binding.externalChatId, { text: text.slice(0, 60_000), ...(mentions.length ? { mentions: mentions.slice(0, 5) } : {}) }, { messageId: id, ...(quoted ? { quoted } : {}) });
        if (!sent?.key.id) throw new Error('WHATSAPP_DELIVERY_UNCONFIRMED');
        ids.push(sent.key.id); this.rememberSent(sent.key.id, binding.id);
      }
      if (!text && !files.length) throw new Error('BOT_ARTIFACT_INVALID');
      for (const [index, file] of files.entries()) {
        const fileId = whatsAppOutputId(binding.id, messageId, `file:${index}`);
        const payload = file.image && file.mimeType !== 'image/gif'
          ? { image: file.bytes, mimetype: file.mimeType, caption: file.name }
          : { document: file.bytes, mimetype: file.mimeType, fileName: file.name };
        await beforeDispatch?.();
        const receipt = await dispatch(binding.externalChatId, payload, { messageId: fileId, ...(quoted ? { quoted } : {}) });
        if (!receipt?.key.id) throw new Error('WHATSAPP_DELIVERY_UNCONFIRMED');
        ids.push(receipt.key.id); this.rememberSent(receipt.key.id, binding.id);
      }
      return { messageIds: ids };
    });
  }
}
const globalState = globalThis as typeof globalThis & { __orkestraiWhatsAppBots?: WhatsAppBotService };
export const whatsappBotService = globalState.__orkestraiWhatsAppBots ??= new WhatsAppBotService();
