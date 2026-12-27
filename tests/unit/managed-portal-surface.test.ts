import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { portalProfileFromPayload } from '../../src/lib/modules/agent-room/contracts/schemas/managed-portal.schema.js';

const require = createRequire(import.meta.url);
const { createManagedPortalExecutor } = require('../../electron/managed-portal.cjs');
const { createPortalSurfaceHandler } = require('../../electron/portal-surface-request.cjs');

type FakeImage = {
  toPNG: () => Buffer;
  toDataURL: () => string; getSize: () => { width: number; height: number }; isEmpty: () => boolean;
  resize: (size: { width: number; height: number }) => FakeImage; toJPEG: (quality: number) => Buffer;
};

function nativeImage(width: number, height: number): FakeImage {
  return {
    toPNG: () => { const png = Buffer.alloc(24); png.writeUInt32BE(width, 16); png.writeUInt32BE(height, 20); return png; },
    toDataURL: () => 'data:image/png;base64,', getSize: () => ({ width, height }), isEmpty: () => false,
    resize: vi.fn((size: { width: number; height: number }) => nativeImage(size.width, size.height)),
    toJPEG: () => Buffer.from(`jpeg:${width}x${height}`),
  };
}

class Contents extends EventEmitter {
  id = Math.random();
  url = 'about:blank';
  destroyed = false;
  handler: (details: Record<string, unknown>) => any = () => ({ action: 'deny' });
  getURL() { return this.url; }
  getTitle() { return 'Portal fixture'; }
  isDestroyed() { return this.destroyed; }
  setZoomFactor = vi.fn();
  setBackgroundThrottling = vi.fn();
  getZoomFactor = () => 1;
  capturePage = vi.fn(async (_rect?: unknown, _options?: unknown): Promise<any> => nativeImage(800, 600));
  debugger = { isAttached: () => true, sendCommand: vi.fn(async (_method: string, _parameters?: Record<string, unknown>): Promise<any> => ({})) };
  setWindowOpenHandler(handler: typeof this.handler) { this.handler = handler; }
  async loadURL(url: string) {
    this.emit('did-start-navigation', {}, url, false, true);
    this.url = url;
    this.emit('did-navigate', {}, url);
    this.emit('dom-ready');
    this.emit('did-finish-load');
  }
  executeJavaScriptInIsolatedWorld = vi.fn(async (): Promise<any> => ({ x: 0, y: 0, density: 1, width: 800, height: 600 }));
  close() { this.destroyed = true; this.emit('destroyed'); }
}

class View {
  children = new Set<View>();
  visible = false;
  setBounds = vi.fn();
  setVisible(visible: boolean) { this.visible = visible; }
  addChildView(view: View) { this.children.add(view); }
  removeChildView(view: View) { this.children.delete(view); }
}

class ContentsView extends View {
  static instances: ContentsView[] = [];
  webContents: Contents;
  constructor(public options: { webContents?: Contents; webPreferences: Record<string, unknown> }) {
    super();
    this.webContents = options.webContents ?? new Contents();
    ContentsView.instances.push(this);
  }
}

class CaptureHost {
  static instances: CaptureHost[] = [];
  contentView = new View();
  closed = false;
  constructor(public options: Record<string, unknown>) { CaptureHost.instances.push(this); }
  loadURL = vi.fn(async () => {});
  isDestroyed() { return this.closed; }
  destroy() { this.closed = true; }
}

const active: Array<ReturnType<typeof createManagedPortalExecutor>> = [];
afterEach(async () => {
  await Promise.all(active.splice(0).map((executor) => executor.closeAll()));
  ContentsView.instances = [];
  CaptureHost.instances = [];
});

async function setup(BrowserWindow?: unknown) {
  const cookies = Object.assign(new EventEmitter(), { flushStore: vi.fn(async () => {}) });
  const onOpenRequest = vi.fn();
  const executor = createManagedPortalExecutor({
    WebContentsView: ContentsView, View, BrowserWindow,
    session: { fromPartition: () => ({ cookies, flushStorageData: vi.fn(), setPermissionRequestHandler: vi.fn() }) },
    onOpenRequest,
  });
  active.push(executor);
  const parent = Object.assign(new EventEmitter(), {
    contentView: new View(), isVisible: () => true, isDestroyed: () => false,
  });
  const request = {
    workspaceId: randomUUID(), nodeId: randomUUID(), initialUrl: 'https://example.com/',
    profile: { profileId: 'default', profileScope: 'private', allowedHosts: ['example.com'], paused: false, allowBackground: false },
    action: 'snapshot', args: {}, timeoutMs: 1000,
  };
  const lease = randomUUID();
  const state = await executor.surface(request, parent, lease);
  executor.setGeometry(request.workspaceId, request.nodeId, {
    bounds: { x: 100, y: 100, width: 800, height: 600 },
    clip: { x: 100, y: 100, width: 500, height: 350 }, zoom: 1, visible: true,
  }, lease);
  await new Promise(resolve => setImmediate(resolve));
  return { executor, parent, request, lease, state, onOpenRequest, contents: ContentsView.instances[0].webContents };
}

describe('embedded Portal surface lifecycle', () => {
  it.each(['frame', 'window'])('rejects a replaced %s after the asynchronous authorization read', async changed => {
    const { executor, parent, request, lease } = await setup();
    const webContents = { mainFrame: {} };
    const owner = Object.assign(parent, { webContents });
    let currentWindow = owner;
    const surface = vi.spyOn(executor, 'surface');
    const command = vi.spyOn(executor, 'userCommand');
    for (const method of ['attach', 'preview']) {
      const event = { sender: webContents, senderFrame: webContents.mainFrame };
      let finish!: (request: unknown) => void;
      const requestFor = vi.fn(() => new Promise(resolve => { finish = resolve; }));
      currentWindow = owner;
      const handler = createPortalSurfaceHandler({ getMainWindow: () => currentWindow, getExecutor: () => executor, requestFor });
      const pending = handler(event, { workspaceId: request.workspaceId, nodeId: request.nodeId, lease, method });
      expect(requestFor).toHaveBeenCalledOnce();
      if (changed === 'frame') webContents.mainFrame = {};
      else currentWindow = Object.assign(new EventEmitter(), { contentView: parent.contentView, webContents,
        isVisible: () => true, isDestroyed: () => false });
      finish(request);
      await expect(pending).rejects.toThrow('current trusted app frame');
      expect(surface).not.toHaveBeenCalled();
      expect(command).not.toHaveBeenCalled();
    }
  });

  it.each(['deleted Portal node', 'Core unavailable'])('releases the view after %s without any database authorization request', async reason => {
    const { executor, parent, request, lease } = await setup();
    const webContents = { mainFrame: {} };
    const owner = Object.assign(parent, { webContents });
    const requestFor = vi.fn(async () => { throw new Error(reason); });
    const handler = createPortalSurfaceHandler({ getMainWindow: () => owner, getExecutor: () => executor, requestFor });
    const input = { workspaceId: request.workspaceId, nodeId: request.nodeId, lease, method: 'detach' };
    await handler({ sender: webContents, senderFrame: webContents.mainFrame }, input);
    expect(requestFor).not.toHaveBeenCalled();
    expect(parent.contentView.children.size).toBe(0);
    expect(parent.listenerCount('closed')).toBe(0);
    await expect(handler({ sender: webContents, senderFrame: webContents.mainFrame }, { ...input, method: 'attach' })).rejects.toThrow(reason);
    expect(requestFor).toHaveBeenCalledOnce();
    expect(parent.contentView.children.size).toBe(0);
  });

  it('refuses another sender, subframe, malformed identity or stale lease without releasing the current view', async () => {
    const { executor, parent, request, lease } = await setup();
    const webContents = { mainFrame: {} };
    const owner = Object.assign(parent, { webContents });
    const requestFor = vi.fn();
    const handler = createPortalSurfaceHandler({ getMainWindow: () => owner, getExecutor: () => executor, requestFor });
    const input = { workspaceId: request.workspaceId, nodeId: request.nodeId, lease, method: 'detach' };
    const event = { sender: webContents, senderFrame: webContents.mainFrame };
    await expect(handler({ ...event, sender: {} }, input)).rejects.toThrow('trusted app window');
    await expect(handler({ ...event, senderFrame: {} }, input)).rejects.toThrow('trusted app window');
    await expect(handler(event, { ...input, nodeId: 'invalid' })).rejects.toThrow('identity');
    await expect(handler(event, { ...input, lease: 'invalid' })).rejects.toThrow('lease');
    await handler(event, { ...input, lease: randomUUID() });
    expect(parent.contentView.children.size).toBe(1);
    expect(parent.listenerCount('closed')).toBe(1);
    expect(requestFor).not.toHaveBeenCalled();
    await handler(event, input);
    expect(parent.contentView.children.size).toBe(0);
    expect(parent.listenerCount('closed')).toBe(0);
  });

  it('releases window listeners through repeated Canvas detach and close', async () => {
    const { executor, parent, request, lease } = await setup();
    for (let round = 0; round < 50; round++) {
      expect(parent.listenerCount('closed')).toBe(1);
      executor.detach(request.workspaceId, request.nodeId, lease);
      expect(parent.listenerCount('closed')).toBe(0);
      await executor.surface(request, parent, lease);
    }
    await executor.userCommand(request, 'close', {});
    expect(parent.listenerCount('closed')).toBe(0);
  });

  it('shares one parent listener across attached Portals and removes it after the last close', async () => {
    const { executor, parent, request, lease } = await setup();
    const requests = [request];
    for (let index = 1; index < 8; index++) {
      const next = { ...request, nodeId: randomUUID() };
      await executor.surface(next, parent, lease);
      requests.push(next);
      expect(parent.listenerCount('closed')).toBe(1);
    }
    for (const next of requests.slice(0, -1)) {
      await executor.userCommand(next, 'close', {});
      expect(parent.listenerCount('closed')).toBe(1);
    }
    await executor.userCommand(requests.at(-1), 'close', {});
    expect(parent.listenerCount('closed')).toBe(0);
  });

  it('unsubscribes the previous parent and releases Portals when their new window closes', async () => {
    const { executor, parent, request, lease } = await setup();
    const next = Object.assign(new EventEmitter(), { contentView: new View(), isVisible: () => true, isDestroyed: () => false });
    await executor.surface(request, next, lease);
    expect(parent.listenerCount('closed')).toBe(0);
    expect(next.listenerCount('closed')).toBe(1);
    next.emit('closed');
    expect(next.listenerCount('closed')).toBe(0);
    expect((await executor.inspect(request)).visible).toBe(false);
  });

  it('hosts every offscreen capture even when the Portal retains Canvas geometry', async () => {
    const { executor, request, contents, lease } = await setup(CaptureHost);
    executor.setGeometry(request.workspaceId, request.nodeId, {
      bounds: { x: 0, y: 0, width: 800, height: 600 }, clip: { x: 0, y: 0, width: 800, height: 600 },
      viewport: { width: 800, height: 600 }, zoom: 1, visible: false,
    }, lease);
    const view = ContentsView.instances[0];
    contents.capturePage.mockImplementation(async () => {
      expect(CaptureHost.instances[0]?.contentView.children.has(view)).toBe(true);
      expect(view.visible).toBe(true);
      return nativeImage(800, 600);
    });
    for (let i = 0; i < 3; i++) {
      expect(await executor.execute({ ...request, profile: { ...request.profile, allowBackground: true }, action: 'screenshot' })).toMatchObject({ ok: true });
      expect(CaptureHost.instances[0].contentView.children.size).toBe(0);
    }
    expect(CaptureHost.instances).toHaveLength(1);
    expect(CaptureHost.instances[0].loadURL).toHaveBeenCalledExactlyOnceWith('about:blank');
    expect(contents.setBackgroundThrottling).toHaveBeenCalledWith(false);
    expect(CaptureHost.instances[0].options).toMatchObject({ show: false, focusable: false, paintWhenInitiallyHidden: true, webPreferences: { backgroundThrottling: false } });
  });

  it('serializes the shared hidden compositor across different Portals', async () => {
    const { executor, request } = await setup(CaptureHost);
    const background = { ...request, profile: { ...request.profile, allowBackground: true }, action: 'screenshot' };
    const second = { ...background, nodeId: randomUUID() };
    await executor.inspect(second);
    let finish!: (value: FakeImage) => void;
    let calls = 0;
    for (const view of ContentsView.instances) view.webContents.capturePage.mockImplementation(async () => {
      if (!CaptureHost.instances[0]?.contentView.children.has(view)) return nativeImage(800, 600);
      expect(CaptureHost.instances[0].contentView.children.size).toBe(1);
      if (++calls === 1) return new Promise(resolve => { finish = resolve; });
      return nativeImage(800, 600);
    });
    const firstCapture = executor.execute(background);
    const secondCapture = executor.execute(second);
    await new Promise(resolve => setImmediate(resolve));
    expect(calls).toBe(1);
    finish(nativeImage(800, 600));
    expect(await Promise.all([firstCapture, secondCapture])).toEqual([
      expect.objectContaining({ ok: true }), expect.objectContaining({ ok: true }),
    ]);
    expect(calls).toBe(4);
    expect(CaptureHost.instances[0].contentView.children.size).toBe(0);
  });

  it('copies motion previews from the presented frame without detaching the page or reducing agent screenshots', async () => {
    const { executor, request, contents, lease } = await setup();
    executor.setGeometry(request.workspaceId, request.nodeId, {
      bounds: { x: 100, y: 100, width: 800, height: 600 },
      clip: { x: 100, y: 100, width: 800, height: 600 },
      viewport: { width: 800, height: 600 }, zoom: 1, visible: true,
    }, lease);
    await new Promise(resolve => setImmediate(resolve));
    contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({ x: 0, y: 0, density: 2, width: 800, height: 600 });
    contents.debugger.sendCommand.mockImplementation(async (method, parameters) => {
      if (method !== 'Page.captureScreenshot') return {};
      const clip = parameters!.clip as { width: number; height: number; scale: number };
      const png = Buffer.alloc(24);
      png.writeUInt32BE(Math.round(clip.width * clip.scale * 2), 16);
      png.writeUInt32BE(Math.round(clip.height * clip.scale * 2), 20);
      return { data: png.toString('base64') };
    });
    const view = ContentsView.instances[0];
    const commands = contents.debugger.sendCommand.mock.calls.length;
    const frame = nativeImage(1600, 1200);
    contents.capturePage.mockResolvedValueOnce(frame);
    const preview = await executor.userCommand(request, 'preview', { maxDimension: 1000 });
    expect(contents.capturePage).toHaveBeenLastCalledWith(undefined, { stayHidden: true });
    expect(frame.resize).toHaveBeenCalledWith(expect.objectContaining({ width: 1000, height: 750 }));
    expect(Buffer.from(preview.split(',')[1], 'base64').toString()).toBe('jpeg:1000x750');
    // No logical-page capture, device-metrics reset or re-presentation.
    expect(contents.debugger.sendCommand).toHaveBeenCalledTimes(commands);
    expect(view.visible).toBe(true);

    executor.setGeometry(request.workspaceId, request.nodeId, {
      bounds: { x: 100, y: 100, width: 800, height: 600 },
      clip: { x: 100, y: 100, width: 500, height: 350 },
      viewport: { width: 800, height: 600 }, zoom: 1, visible: true,
    }, lease);
    await new Promise(resolve => setImmediate(resolve));
    const captures = contents.capturePage.mock.calls.length;
    // A clipped frame would be stretched over the node; keep the last preview.
    expect(await executor.userCommand(request, 'preview', { maxDimension: 1000 })).toBeNull();
    expect(contents.capturePage).toHaveBeenCalledTimes(captures);

    expect(await executor.execute({ ...request, action: 'screenshot' })).toMatchObject({ ok: true });
    const screenshot = contents.debugger.sendCommand.mock.calls.filter(([method]) => method === 'Page.captureScreenshot').at(-1)!;
    expect(screenshot[1]).toMatchObject({ clip: { width: 800, height: 600, scale: 1 } });
  });

  it.each(['outside the viewport', 'minimized window', 'detached surface'])('operates an unconfigured Portal in %s without focusing or replacing its page', async reason => {
    const { executor, request, contents, parent, lease } = await setup();
    const profile = portalProfileFromPayload({ portalProfileScope: 'private', portalAllowedHosts: ['example.com'] });
    const views = ContentsView.instances.length;
    const load = vi.spyOn(contents, 'loadURL');
    if (reason === 'outside the viewport') executor.setGeometry(request.workspaceId, request.nodeId, {
      bounds: { x: 100, y: 100, width: 800, height: 600 }, zoom: 1, visible: false,
    }, lease);
    if (reason === 'minimized window') vi.spyOn(parent, 'isVisible').mockReturnValue(false);
    if (reason === 'detached surface') executor.detach(request.workspaceId, request.nodeId, lease);
    expect(await executor.execute({ ...request, profile })).toMatchObject({ ok: true });
    expect(await executor.execute({ ...request, profile, action: 'click', args: { ref: 'e1' } })).toMatchObject({ ok: true });
    expect(ContentsView.instances).toHaveLength(views);
    expect(load).not.toHaveBeenCalled();
    expect(contents.getURL()).toBe(request.initialUrl);
    const reads = contents.executeJavaScriptInIsolatedWorld.mock.calls.length;
    expect(await executor.execute({ ...request, profile: { ...profile, allowBackground: false } })).toMatchObject({
      ok: false, error: 'Open this Portal or explicitly enable background control.',
    });
    expect(contents.executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(reads);
    expect(await executor.execute({ ...request, profile: { ...profile, paused: true } })).toMatchObject({
      ok: false, error: 'Portal control is paused by the user.',
    });
  });

  it('does not invent a host restriction from the initial URL, but retains explicit restrictions', async () => {
    const { executor, request, contents } = await setup();
    const unrestricted = { ...request, profile: { ...request.profile, allowedHosts: [] } };
    await executor.userCommand(unrestricted, 'navigate', { url: 'http://[::1]:53455/login' });
    expect(contents.getURL()).toBe('http://[::1]:53455/login');
    await expect(executor.userCommand({ ...request, initialUrl: contents.getURL(),
      profile: { ...request.profile, allowedHosts: ['127.0.0.1'] } }, 'navigate', { url: contents.getURL() })).rejects.toThrow(/host is not allowed/);
  });
  it('preserves the live document and native presentation during same-document SPA navigation', async () => {
    const { executor, request, contents, parent } = await setup();
    const before = await executor.userCommand(request, 'state', {});
    const load = vi.spyOn(contents, 'loadURL');
    const captures = contents.capturePage.mock.calls.length;
    const presentations = contents.debugger.sendCommand.mock.calls.length;
    const view = ContentsView.instances[0];
    const clip = [...parent.contentView.children][0];
    for (const path of ['/settings', '/settings?tab=team', '/settings?tab=team#members', '/']) {
      contents.url = `https://example.com${path}`;
      contents.emit('did-start-navigation', {}, contents.url, true, true);
      contents.emit('did-navigate-in-page', {}, contents.url, true);
      const current = await executor.userCommand(request, 'state', {});
      expect(current).toMatchObject({ url: contents.url, documentRevision: before.documentRevision,
        activeTabId: before.activeTabId, webContentsId: before.webContentsId });
      expect(clip.visible).toBe(true);
      expect(clip.children.has(view)).toBe(true);
    }
    expect(load).not.toHaveBeenCalled();
    expect(contents.capturePage).toHaveBeenCalledTimes(captures);
    expect(contents.debugger.sendCommand).toHaveBeenCalledTimes(presentations);
    await executor.userCommand(request, 'navigate', { url: 'https://example.com/next-document' });
    expect(load).toHaveBeenCalledOnce();
    expect((await executor.userCommand(request, 'state', {})).documentRevision).toBe(before.documentRevision + 1);
  });

  it('drains a pending native read before closing and rejects late work without recreating tabs', async () => {
    const { executor, request, contents, parent, lease } = await setup();
    let finish!: (result: []) => void;
    contents.executeJavaScriptInIsolatedWorld.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = executor.execute(request);
    await new Promise(resolve => setImmediate(resolve));
    const count = ContentsView.instances.length;
    const closing = executor.closeAll();
    expect(executor.closeAll()).toBe(closing);
    expect(contents.isDestroyed()).toBe(false);
    expect(await executor.execute(request)).toMatchObject({ ok: false, error: expect.stringContaining('closing') });
    await expect(executor.surface(request, parent, lease)).rejects.toThrow('closing');
    expect(ContentsView.instances).toHaveLength(count);
    finish([]);
    expect(await pending).toMatchObject({ ok: false });
    await closing;
    expect(contents.isDestroyed()).toBe(true);
    expect(parent.contentView.children.size).toBe(0);
  });

  it('does not run a second action while a timed-out renderer operation is unresolved', async () => {
    const { executor, request, contents } = await setup();
    vi.useFakeTimers();
    try {
      let finish!: (result: {}) => void;
      contents.executeJavaScriptInIsolatedWorld.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      const first = executor.execute({ ...request, action: 'click', args: { ref: 'button' }, timeoutMs: 10000 });
      await vi.advanceTimersByTimeAsync(5100);
      expect(await first).toMatchObject({ ok: false, error: expect.stringContaining('did not respond') });
      const count = contents.executeJavaScriptInIsolatedWorld.mock.calls.length;
      expect(await executor.execute({ ...request, action: 'click', args: { ref: 'button' } })).toMatchObject({ ok: false, error: expect.stringContaining('unresolved') });
      expect(contents.executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(count);
      finish({});
      await Promise.resolve();
      expect(await executor.execute(request)).toMatchObject({ ok: true });
    } finally { vi.useRealTimers(); }
  });

  it('fails reads promptly after a dev server load failure, then permits navigation and retry', async () => {
    const { executor, request, contents } = await setup();
    contents.emit('did-start-navigation', {}, request.initialUrl, false, true);
    contents.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', request.initialUrl, true);
    contents.emit('dom-ready'); contents.emit('did-finish-load');
    expect(await executor.execute(request)).toMatchObject({ ok: false, error: expect.stringContaining('unavailable') });
    expect(await executor.execute({ ...request, action: 'navigate', args: { url: request.initialUrl } })).toMatchObject({ ok: true });
    expect(await executor.execute(request)).toMatchObject({ ok: true });
  });

  it('bounds native compositor stalls so later commands are not stuck behind a screenshot forever', async () => {
    const { executor, request, contents } = await setup();
    vi.useFakeTimers();
    try {
      contents.capturePage.mockImplementation(() => new Promise(() => {}));
      contents.debugger.sendCommand.mockImplementation(async () => { throw new Error('Current display surface not available'); });
      const result = executor.execute({ ...request, action: 'screenshot' });
      await vi.advanceTimersByTimeAsync(8000);
      expect(await result).toMatchObject({ ok: false });
      expect(await executor.execute({ ...request, action: 'tabs', args: { operation: 'list' } })).toMatchObject({ ok: true });
    } finally { vi.useRealTimers(); }
  });

  it('does not present or capture a page between main-frame navigation and DOM readiness', async () => {
    const { executor, parent, request, lease, contents } = await setup();
    const calls = contents.debugger.sendCommand.mock.calls.length;
    contents.emit('did-start-navigation', {}, 'https://example.com/next', false, true);
    executor.setGeometry(request.workspaceId, request.nodeId, {
      bounds: { x: 100, y: 100, width: 400, height: 300 },
      clip: { x: 100, y: 100, width: 400, height: 300 }, viewport: { width: 800, height: 600 }, zoom: 0.5, visible: true,
    }, lease);
    expect([...parent.contentView.children][0].visible).toBe(false);
    expect(contents.debugger.sendCommand).toHaveBeenCalledTimes(calls);
    await expect(executor.userCommand(request, 'preview', {})).resolves.toBeNull();
    contents.emit('dom-ready');
    await new Promise(resolve => setImmediate(resolve));
    expect([...parent.contentView.children][0].visible).toBe(true);
    expect(contents.debugger.sendCommand).toHaveBeenLastCalledWith('Emulation.setDeviceMetricsOverride', expect.objectContaining({ dontSetVisibleSize: true }));
  });

  it('does not let a stale presentation completion suppress the next document', async () => {
    const { executor, parent, request, lease, contents } = await setup();
    let finish!: (value: {}) => void;
    contents.debugger.sendCommand.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    executor.setGeometry(request.workspaceId, request.nodeId, {
      bounds: { x: 100, y: 100, width: 400, height: 300 },
      clip: { x: 100, y: 100, width: 400, height: 300 }, viewport: { width: 800, height: 600 }, zoom: 0.5, visible: true,
    }, lease);
    const before = contents.debugger.sendCommand.mock.calls.length;
    contents.emit('render-process-gone', {}, { reason: 'crashed' });
    contents.emit('dom-ready');
    finish({});
    await new Promise(resolve => setImmediate(resolve));
    expect(contents.debugger.sendCommand).toHaveBeenCalledTimes(before + 1);
    expect([...parent.contentView.children][0].visible).toBe(true);
  });

  it.each(['Current display surface not available for capture', 'UnknownVizError'])('retries transient compositor error %s without exposing the page early', async (error) => {
    const { executor, parent, request, lease, contents } = await setup();
    const captures = contents.capturePage.mock.calls.length;
    contents.capturePage.mockRejectedValueOnce(new Error(error));
    executor.setGeometry(request.workspaceId, request.nodeId, {
      bounds: { x: 100, y: 100, width: 400, height: 300 },
      clip: { x: 100, y: 100, width: 400, height: 300 }, viewport: { width: 800, height: 600 }, zoom: 0.5, visible: true,
    }, lease);
    await new Promise(resolve => setImmediate(resolve));
    expect([...parent.contentView.children][0].visible).toBe(false);
    await vi.waitFor(() => expect([...parent.contentView.children][0].visible).toBe(true));
    expect(contents.capturePage).toHaveBeenCalledTimes(captures + 2);
  });

  it('recovers a failed presentation without requiring the user to change geometry', async () => {
    const { executor, parent, request, lease, contents } = await setup();
    contents.debugger.sendCommand.mockRejectedValueOnce(new Error('Temporary compositor failure'));
    executor.setGeometry(request.workspaceId, request.nodeId, {
      bounds: { x: 100, y: 100, width: 400, height: 300 },
      clip: { x: 100, y: 100, width: 400, height: 300 }, viewport: { width: 800, height: 600 }, zoom: 0.5, visible: true,
    }, lease);
    await new Promise(resolve => setImmediate(resolve));
    expect([...parent.contentView.children][0].visible).toBe(false);
    await vi.waitFor(() => expect([...parent.contentView.children][0].visible).toBe(true));
  });

  it('does not race native capture with the logical screenshot on a mounted Portal', async () => {
    const { executor, request, contents } = await setup();
    const png = Buffer.alloc(24); png.writeUInt32BE(800, 16); png.writeUInt32BE(600, 20);
    const before = contents.capturePage.mock.calls.length;
    contents.debugger.sendCommand.mockImplementation(async method => {
      if (method === 'Page.captureScreenshot') expect(contents.capturePage).toHaveBeenCalledTimes(before);
      return { data: png.toString('base64') };
    });
    expect(await executor.execute({ ...request, action: 'screenshot' })).toMatchObject({ ok: true });
  });

  it('discards screenshots if navigation replaces the masked document', async () => {
    const { executor, request, contents } = await setup();
    let finish!: (result: { data: string }) => void;
    contents.debugger.sendCommand.mockImplementation(async method => {
      if (method === 'Page.captureScreenshot') return new Promise(resolve => { finish = resolve; });
      return {};
    });
    const capture = executor.execute({ ...request, action: 'screenshot' });
    await new Promise(resolve => setImmediate(resolve));
    contents.emit('did-start-navigation', {}, 'https://example.com/new', false, true);
    contents.emit('dom-ready');
    const png = Buffer.alloc(24); png.writeUInt32BE(800, 16); png.writeUInt32BE(600, 20);
    finish({ data: png.toString('base64') });
    expect(await capture).toMatchObject({ ok: false, error: expect.stringContaining('page changed during capture') });
  });

  it('hides only native presentation during motion without closing or disabling the shared browser', async () => {
    const { executor, parent, request, lease, contents } = await setup();
    const clip = [...parent.contentView.children][0];
    const geometry = { bounds: { x: 320, y: 140, width: 800, height: 600 }, clip: { x: 320, y: 140, width: 800, height: 400 }, zoom: 1, visible: true };
    executor.setGeometry(request.workspaceId, request.nodeId, { ...geometry, moving: true }, lease);
    expect(clip.visible).toBe(false);
    expect((await executor.execute(request)).ok).toBe(true);
    expect((await executor.inspect(request)).visible).toBe(true);
    executor.setGeometry(request.workspaceId, request.nodeId, { ...geometry, moving: false }, lease);
    await new Promise(resolve => setImmediate(resolve));
    expect(clip.visible).toBe(true);
    expect(clip.setBounds).toHaveBeenLastCalledWith(geometry.clip);
    expect((await executor.inspect(request)).webContentsId).toBe(contents.id);
    expect(ContentsView.instances).toHaveLength(1);
  });
  it('rests a Portal nobody sees or uses, and wakes it before showing or using it', async () => {
    const { executor, parent, request, lease, contents } = await setup();
    const background = { ...request, profile: { ...request.profile, allowBackground: true } };
    const geometry = { bounds: { x: 0, y: 0, width: 800, height: 600 }, clip: { x: 0, y: 0, width: 800, height: 600 }, zoom: 1, visible: true };
    const throttling = contents.setBackgroundThrottling;
    vi.useFakeTimers();
    try {
      executor.setGeometry(request.workspaceId, request.nodeId, geometry, lease);
      await vi.advanceTimersByTimeAsync(120_000);
      executor.setGeometry(request.workspaceId, request.nodeId, { ...geometry, moving: true }, lease);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(throttling).not.toHaveBeenCalled();

      executor.setGeometry(request.workspaceId, request.nodeId, { ...geometry, visible: false }, lease);
      await vi.advanceTimersByTimeAsync(29_000);
      expect((await executor.execute(background)).ok).toBe(true);
      await vi.advanceTimersByTimeAsync(29_000);
      expect(throttling).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(throttling.mock.calls).toEqual([[true]]);

      expect((await executor.execute(background)).ok).toBe(true);
      expect(throttling).toHaveBeenLastCalledWith(false);
      executor.detach(request.workspaceId, request.nodeId, lease);
      await vi.advanceTimersByTimeAsync(31_000);
      expect(throttling).toHaveBeenLastCalledWith(true);
      expect(parent.contentView.children.size).toBe(0);

      await executor.surface(request, parent, lease);
      executor.setGeometry(request.workspaceId, request.nodeId, geometry, lease);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(throttling).toHaveBeenLastCalledWith(false);
      expect([...parent.contentView.children][0].visible).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it('rests after the original idle deadline even while hidden geometry keeps changing', async () => {
    const { executor, request, lease, contents } = await setup();
    vi.useFakeTimers();
    try {
      for (let step = 0; step < 4; step++) {
        executor.setGeometry(request.workspaceId, request.nodeId, {
          bounds: { x: -1000 - step, y: 0, width: 800, height: 600 },
          clip: { x: 0, y: 0, width: 0, height: 0 }, zoom: 1, visible: false,
        }, lease);
        await vi.advanceTimersByTimeAsync(10_000);
      }
      expect(contents.setBackgroundThrottling.mock.calls).toEqual([[true]]);
    } finally { vi.useRealTimers(); }
  });

  it.each(['hide', 'minimize'])('rests after the owner window %s event and wakes when restored', async event => {
    const { executor, parent, contents } = await setup();
    const visible = vi.spyOn(parent, 'isVisible');
    const minimized = vi.fn(() => false);
    Object.assign(parent, { isMinimized: minimized });
    vi.useFakeTimers();
    try {
      if (event === 'hide') visible.mockReturnValue(false);
      else minimized.mockReturnValue(true);
      parent.emit(event);
      await vi.advanceTimersByTimeAsync(31_000);
      expect(contents.setBackgroundThrottling).toHaveBeenLastCalledWith(true);
      visible.mockReturnValue(true); minimized.mockReturnValue(false);
      parent.emit(event === 'hide' ? 'show' : 'restore');
      expect(contents.setBackgroundThrottling).toHaveBeenLastCalledWith(false);
      expect([...parent.contentView.children][0].visible).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('moves the clipping surface without blinking the active tab or repeatedly resetting its zoom', async () => {
    const { executor, request, lease, contents } = await setup();
    const view = ContentsView.instances[0];
    const visibility = vi.spyOn(view, 'setVisible');
    const initialZoomCalls = contents.setZoomFactor.mock.calls.length;
    for (let x = 0; x < 60; x++) executor.setGeometry(request.workspaceId, request.nodeId, {
      bounds: { x: 100 + x, y: 100, width: 800, height: 600 },
      clip: { x: 100 + x, y: 100, width: 800, height: 600 }, zoom: 1, visible: true,
    }, lease);
    await new Promise(resolve => setImmediate(resolve));
    expect(visibility).not.toHaveBeenCalled();
    expect(contents.setZoomFactor).toHaveBeenCalledTimes(initialZoomCalls);
    expect(view.visible).toBe(true);
    expect((await executor.inspect(request)).webContentsId).toBe(contents.id);
  });
  it('bounds the actual native child and scales its presentation without origin-shared page zoom', async () => {
    const { executor, parent, request, lease, contents } = await setup();
    const view = ContentsView.instances[0];
    const zoomCalls = contents.setZoomFactor.mock.calls.length;
    const geometry = { bounds: { x: -40, y: 100, width: 400, height: 300 },
      clip: { x: 100, y: 140, width: 200, height: 200 }, viewport: { width: 800, height: 600 }, zoom: 0.5, visible: true };
    executor.setGeometry(request.workspaceId, request.nodeId, geometry, lease);
    await new Promise(resolve => setImmediate(resolve));
    expect(view.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 200, height: 200 });
    expect(contents.debugger.sendCommand).toHaveBeenLastCalledWith('Emulation.setDeviceMetricsOverride', {
      width: 800, height: 600, deviceScaleFactor: 0, mobile: false, scale: 0.5, dontSetVisibleSize: true,
    });
    expect(contents.setZoomFactor).toHaveBeenCalledTimes(zoomCalls);
    const clip = [...parent.contentView.children][0];
    executor.setGeometry(request.workspaceId, request.nodeId, { ...geometry, clip: { ...geometry.clip, width: 0 } }, lease);
    expect(clip.visible).toBe(false);
  });

  it('does not resurrect a hidden surface when an asynchronous presentation finishes', async () => {
    const { executor, parent, request, lease, contents } = await setup();
    let finish!: (value: {}) => void;
    contents.debugger.sendCommand.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const geometry = { bounds: { x: 100, y: 100, width: 400, height: 300 },
      clip: { x: 100, y: 100, width: 400, height: 300 }, viewport: { width: 800, height: 600 }, zoom: 0.5, visible: true };
    executor.setGeometry(request.workspaceId, request.nodeId, geometry, lease);
    executor.setGeometry(request.workspaceId, request.nodeId, { ...geometry, visible: false }, lease);
    finish({});
    await new Promise(resolve => setImmediate(resolve));
    expect([...parent.contentView.children][0].visible).toBe(false);
  });

  it('serializes full captures off the visible hierarchy and preserves changes made while capturing', async () => {
    const { executor, parent, request, lease, contents } = await setup();
    const clip = [...parent.contentView.children][0], view = ContentsView.instances[0];
    const geometry = { bounds: { x: 100, y: 100, width: 400, height: 300 },
      clip: { x: 100, y: 100, width: 400, height: 300 }, viewport: { width: 800, height: 600 }, zoom: 0.5, visible: true };
    executor.setGeometry(request.workspaceId, request.nodeId, geometry, lease);
    await new Promise(resolve => setImmediate(resolve));
    const png = Buffer.alloc(24); png.writeUInt32BE(800, 16); png.writeUInt32BE(600, 20);
    const data = { data: png.toString('base64') };
    let finish!: (result: typeof data) => void;
    let captures = 0;
    contents.debugger.sendCommand.mockImplementation(async method => {
      if (method !== 'Page.captureScreenshot') return {};
      expect(clip.visible).toBe(false);
      expect(clip.children.has(view)).toBe(false);
      if (++captures === 1) return new Promise(resolve => { finish = resolve; });
      return data;
    });
    const first = executor.userCommand(request, 'capture', {});
    const second = executor.userCommand(request, 'capture', {});
    await new Promise(resolve => setImmediate(resolve));
    expect(captures).toBe(1);
    executor.setGeometry(request.workspaceId, request.nodeId, { ...geometry, zoom: 0.75, visible: false }, lease);
    finish(data);
    await Promise.all([first, second]);
    expect(captures).toBe(2);
    expect(clip.visible).toBe(false);
    expect(clip.children.has(view)).toBe(true);
    executor.setGeometry(request.workspaceId, request.nodeId, { ...geometry, zoom: 0.75 }, lease);
    await new Promise(resolve => setImmediate(resolve));
    expect(clip.visible).toBe(true);
    expect(contents.debugger.sendCommand).toHaveBeenLastCalledWith('Emulation.setDeviceMetricsOverride', expect.objectContaining({ scale: 0.75 }));
  });

  it('restores presentation after screenshot errors and waits for a correctly sized native frame', async () => {
    const { executor, parent, request, lease, contents } = await setup();
    const clip = [...parent.contentView.children][0], view = ContentsView.instances[0];
    const geometry = { bounds: { x: 100, y: 100, width: 400, height: 300 },
      clip: { x: 100, y: 100, width: 400, height: 300 }, viewport: { width: 800, height: 600 }, zoom: 0.5, visible: true };
    executor.setGeometry(request.workspaceId, request.nodeId, geometry, lease);
    await new Promise(resolve => setImmediate(resolve));
    contents.debugger.sendCommand.mockImplementation(async method => {
      if (method === 'Page.captureScreenshot') throw new Error('Screenshot failed');
      return {};
    });
    let painted!: (image: Awaited<ReturnType<Contents['capturePage']>>) => void;
    contents.capturePage.mockImplementationOnce(() => new Promise(resolve => { painted = resolve; }));
    const capture = executor.userCommand(request, 'capture', {});
    const result = expect(capture).rejects.toThrow('Screenshot failed');
    await new Promise(resolve => setImmediate(resolve));
    expect(clip.children.has(view)).toBe(true);
    expect(clip.visible).toBe(false);
    painted({ toDataURL: () => '', getSize: () => ({ width: 400, height: 300 }) });
    await result;
    expect(clip.visible).toBe(true);
  });

  it('changes document revision only when a document finishes loading, including same-URL reloads', async () => {
    const { executor, request, contents } = await setup();
    const before = (await executor.inspect(request)).documentRevision;
    contents.emit('page-title-updated', {}, 'Unread message');
    await executor.execute(request);
    expect((await executor.inspect(request)).documentRevision).toBe(before);
    contents.emit('did-finish-load');
    expect((await executor.inspect(request)).documentRevision).toBe(before + 1);
  });
  it('executes against the same contents presented in the Canvas, including after remount', async () => {
    const { executor, parent, request, lease, state, contents } = await setup();
    expect((await executor.execute(request)).ok).toBe(true);
    expect(contents.executeJavaScriptInIsolatedWorld).toHaveBeenCalledOnce();
    const newLease = randomUUID();
    expect((await executor.surface(request, parent, newLease)).webContentsId).toBe(state.webContentsId);
    executor.detach(request.workspaceId, request.nodeId, lease);
    expect((await executor.inspect(request)).visible).toBe(true);
    expect(ContentsView.instances).toHaveLength(1);
    executor.detach(request.workspaceId, request.nodeId, newLease);
    expect((await executor.execute(request)).ok).toBe(false);
  });

  it('adopts the popup guest instead of creating another page or OS window', async () => {
    const { executor, request, contents } = await setup();
    const response = contents.handler({ url: 'https://example.com/login', disposition: 'new-window' });
    expect(response.action).toBe('allow');
    const guest = new Contents();
    guest.url = 'https://example.com/login';
    expect(response.createWindow({ webContents: guest, webPreferences: {} })).toBe(guest);
    await new Promise((resolve) => setImmediate(resolve));
    expect((await executor.inspect(request)).webContentsId).toBe(guest.id);
    expect(ContentsView.instances[1].options.webContents).toBe(guest);
    expect(ContentsView.instances[1].options.webPreferences).toMatchObject({
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
    });
    guest.close();
    expect((await executor.inspect(request)).webContentsId).toBe(contents.id);
  });

  it('navigates a link popup when Electron has not supplied a guest', async () => {
    const { executor, request, contents } = await setup();
    const response = contents.handler({ url: 'https://example.com/report', disposition: 'new-window' });
    const guest = response.createWindow({ webPreferences: {} });
    await new Promise((resolve) => setImmediate(resolve));
    expect(guest.url).toBe('https://example.com/report');
    expect((await executor.inspect(request)).tabs).toHaveLength(2);
  });

  it('routes new-tab links to Canvas and rejects privileged popup destinations', async () => {
    const { onOpenRequest, contents } = await setup();
    expect(contents.handler({ url: 'https://example.com/report', disposition: 'foreground-tab' })).toEqual({ action: 'deny' });
    expect(onOpenRequest).toHaveBeenCalledWith({ sourceWebContentsId: contents.id, url: 'https://example.com/report' });
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'https://unapproved.example/login']) {
      expect(contents.handler({ url, disposition: 'new-window' })).toEqual({ action: 'deny' });
    }
    expect(ContentsView.instances).toHaveLength(1);
  });
});
