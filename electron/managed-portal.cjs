const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { managedPortalPartition, isAllowedPortalUrl, shouldOpenPortalInCanvas, publicPortalUrl } = require('./portal-policy.cjs');
const { portalPresentation } = require('./portal-presentation.cjs');

const MAX_RESULT_CHARS = 500_000;
const { INIT_SCRIPT, SNAPSHOT_SCRIPT } = require('./portal-dom.cjs');
const WORLD = 734;
const REST_AFTER_MS = 30_000;
const PARENT_VISIBILITY_EVENTS = ['hide', 'show', 'minimize', 'restore'];

async function boundedNative(operation, timeoutMs = 5000, onTimeout) {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => {
        onTimeout?.();
        reject(new Error('Portal renderer did not respond. Reload this Portal before retrying.'));
      }, timeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}

function publicError(error) {
  return String(error?.message ?? error).replace(/[\r\n]+/g, ' ').slice(0, 2000) || 'Managed browser command failed.';
}

function bounded(value) {
  const serialized = JSON.stringify(value);
  if (serialized.length <= MAX_RESULT_CHARS) return value;
  return { truncated: true, content: serialized.slice(0, MAX_RESULT_CHARS) };
}

function createManagedPortalExecutor({ WebContentsView, View, BrowserWindow, session, diagnostics, onState, onOpenRequest }) {
  const sessions = new Map();
  const queues = new Map();
  const opening = new Map();
  const parentBindings = new WeakMap();
  let closingAll;
  let closed = false;

  function detachParent(managed) {
    const parent = managed.parent;
    if (!parent) return;
    const binding = parentBindings.get(parent);
    binding?.portals.delete(managed);
    if (binding && !binding.portals.size) {
      parent.removeListener('closed', binding.onClosed);
      for (const event of PARENT_VISIBILITY_EVENTS) parent.removeListener(event, binding.onVisibilityChange);
      parentBindings.delete(parent);
    }
    if (!parent.isDestroyed()) parent.contentView.removeChildView(managed.clip);
    managed.lastParent = parent;
    managed.parent = null;
  }

  function attachParent(managed, parent) {
    detachParent(managed);
    parent.contentView.addChildView(managed.clip);
    managed.parent = parent;
    let binding = parentBindings.get(parent);
    if (!binding) {
      const portals = new Set();
      const onVisibilityChange = () => {
        for (const portal of portals) if (portal.parent === parent) layout(portal);
      };
      const onClosed = () => {
        for (const portal of portals) if (portal.parent === parent) {
          portal.parent = null;
          portal.visible = false;
          restLater(portal);
        }
        portals.clear();
        for (const event of PARENT_VISIBILITY_EVENTS) parent.removeListener(event, onVisibilityChange);
        parentBindings.delete(parent);
      };
      binding = { portals, onClosed, onVisibilityChange };
      parentBindings.set(parent, binding);
      parent.once('closed', onClosed);
      for (const event of PARENT_VISIBILITY_EVENTS) parent.on(event, onVisibilityChange);
    }
    binding.portals.add(managed);
  }

  function nativeOperation(tab, operation) {
    tab.nativeOperations ??= new Set();
    tab.nativeOperations.add(operation);
    const remove = () => tab.nativeOperations.delete(operation);
    void operation.then(remove, remove);
    return operation;
  }

  function requireOpen(tab) {
    if (closed || tab.managed.disposed || tab.closing || tab.window.isDestroyed()) throw new Error('Portal is closing. No new action was performed.');
  }

  async function closeTab(tab) {
    tab.closing = true;
    clearTimeout(tab.presentationRetryTimer);
    tab.documentReady = false;
    tab.presentationEpoch++;
    tab.view.setVisible(false);
    tab.managed.clip.removeChildView(tab.view);
    // Native capture callbacks must drain before their WebContents is destroyed.
    // Marking the tab closed first prevents continuations from starting more work.
    await boundedNative(Promise.allSettled([...tab.nativeOperations ?? []]), 5500).catch(() => {});
    if (!tab.window.isDestroyed()) tab.window.destroy();
  }

  function dispose(managed) {
    if (managed.disposal) return managed.disposal;
    managed.disposed = true;
    managed.visible = false;
    cancelRest(managed);
    managed.clip.setVisible(false);
    detachParent(managed);
    managed.cleanup?.();
    managed.disposal = Promise.all([...managed.tabs.values()].map(closeTab)).then(async () => {
      await managed.flushStorage?.();
      if (sessions.get(managed.key) === managed) sessions.delete(managed.key);
    });
    return managed.disposal;
  }

  function world(tab, expression) {
    requireOpen(tab);
    if (!tab.documentReady || tab.loadError) throw new Error('Portal page is loading or unavailable. Navigate again after the server is ready.');
    if (tab.pendingWorld) throw new Error('Portal previous command is still unresolved. Navigate again before retrying actions.');
    const operation = nativeOperation(tab, tab.window.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `${INIT_SCRIPT}; ${expression}` }], true));
    void operation.then(() => { if (tab.pendingWorld === operation) tab.pendingWorld = null; }, () => {
      if (tab.pendingWorld === operation) tab.pendingWorld = null;
    });
    return boundedNative(operation, 5000, () => { tab.pendingWorld = operation; });
  }

  // Portal pages keep running at full speed while hidden, so agents can work on
  // them. Left alone, a page nobody looks at keeps decoding its videos and
  // animations forever. After a while off screen and unused it goes to rest, as
  // a background browser tab does, and wakes before it is shown or used again.
  function onScreen(managed) {
    return Boolean(managed.parent && !managed.parent.isDestroyed() && managed.parent.isVisible()
      && !managed.parent.isMinimized?.() && managed.geometry && managed.visible);
  }

  function cancelRest(managed) {
    clearTimeout(managed.restTimer);
    managed.restTimer = undefined;
  }

  function restLater(managed) {
    // Geometry changes do not count as use of a hidden page.
    if (managed.disposed || managed.resting || managed.restTimer) return;
    managed.restTimer = setTimeout(() => {
      managed.restTimer = undefined;
      if (managed.disposed || managed.resting || managed.uses || onScreen(managed)) return;
      if ([...managed.tabs.values()].some(tab => tab.window.webContents.isDevToolsOpened?.())) { restLater(managed); return; }
      setResting(managed, true);
    }, REST_AFTER_MS);
    managed.restTimer.unref?.();
  }

  // Chromium tells a page that it was hidden or shown only when throttling is on
  // at that moment, and only inside a window. Showing and hiding the surface in
  // one tick delivers it without painting anything.
  function setResting(managed, resting) {
    if (Boolean(managed.resting) === resting) return;
    managed.resting = resting;
    const tabs = [...managed.tabs.values()].filter(tab => !tab.closing && !tab.capturing && !tab.window.isDestroyed());
    const window = managed.parent ?? managed.lastParent;
    const attached = Boolean(managed.parent);
    const usable = window && !window.isDestroyed();
    if (usable && !attached) window.contentView.addChildView(managed.clip, 0);
    if (resting) for (const tab of tabs) tab.window.webContents.setBackgroundThrottling(true);
    for (const tab of tabs) tab.view.setVisible(true);
    managed.clip.setVisible(true);
    if (!resting) for (const tab of tabs) tab.window.webContents.setBackgroundThrottling(false);
    managed.clip.setVisible(false);
    for (const tab of tabs) tab.view.setVisible(Boolean(tab.presented));
    if (usable && !attached) window.contentView.removeChildView(managed.clip);
  }

  async function whileInUse(managed, operation) {
    managed.uses = (managed.uses ?? 0) + 1;
    cancelRest(managed);
    setResting(managed, false);
    try { return await operation(); } finally {
      managed.uses--;
      if (!managed.uses && !onScreen(managed)) restLater(managed);
    }
  }

  function layout(managed) {
    if (managed.disposed) return;
    if (!onScreen(managed)) {
      managed.clip.setVisible(false);
      if (!managed.uses) restLater(managed);
      return;
    }
    cancelRest(managed);
    setResting(managed, false);
    // DOM transforms and native View geometry cannot be committed atomically.
    // The renderer presents its cached page during motion without changing the
    // session or revoking the agent's access to the visible Portal.
    if (managed.geometry.moving) { managed.clip.setVisible(false); return; }
    const { frame, metrics, previewOnly } = portalPresentation(managed.geometry);
    if (!frame.width || !frame.height) { managed.clip.setVisible(false); return; }
    managed.clip.setBounds(frame);
    const tab = managed.tabs.get(managed.activeTabId);
    if (!tab) return;
    if (!tab.documentReady || tab.capturing || tab.presentationPending) { managed.clip.setVisible(false); return; }
    const contentBounds = { x: 0, y: 0, width: frame.width, height: frame.height };
    const boundsKey = JSON.stringify(contentBounds);
    if (tab.boundsKey !== boundsKey) { tab.view.setBounds(contentBounds); tab.boundsKey = boundsKey; }
    const presentationKey = JSON.stringify(metrics);
    if (tab.retryPresentationKey !== presentationKey) {
      clearTimeout(tab.presentationRetryTimer);
      tab.presentationRetryCount = 0;
      tab.retryPresentationKey = presentationKey;
    }
    if (tab.presentationKey !== presentationKey) {
      managed.clip.setVisible(false);
      if (tab.presentationPending || tab.failedPresentationKey === presentationKey) return;
      tab.presentationPending = true;
      const epoch = tab.presentationEpoch;
      tab.presentationFlight = debuggerCommand(tab, 'Emulation.setDeviceMetricsOverride', metrics).then(async () => {
        if (epoch !== tab.presentationEpoch || !tab.documentReady) return;
        // Pump a correctly sized frame while the enclosing native View is hidden.
        // stayHidden would leave an initially hidden renderer without a frame.
        await capturePresentedPage(tab);
        if (epoch !== tab.presentationEpoch || !tab.documentReady) return;
        tab.presentationKey = presentationKey;
        tab.failedPresentationKey = undefined;
      }).catch((error) => {
        if (managed.disposed || epoch !== tab.presentationEpoch) return;
        tab.failedPresentationKey = presentationKey;
        if ((tab.presentationRetryCount ?? 0) < 2) {
          tab.presentationRetryCount = (tab.presentationRetryCount ?? 0) + 1;
          tab.presentationRetryTimer = setTimeout(() => {
            if (managed.disposed || tab.closing || epoch !== tab.presentationEpoch) return;
            tab.failedPresentationKey = undefined;
            layout(managed);
          }, 250 * tab.presentationRetryCount);
        } else diagnostics?.write?.('warn', 'managed-portal', 'Could not apply Portal presentation.', { nodeId: managed.nodeId, reason: publicError(error) });
      }).finally(() => {
        tab.presentationPending = false;
        if (!tab.window.isDestroyed()) layout(managed);
      });
      return;
    }
    if (previewOnly) { managed.clip.setVisible(false); return; }
    for (const candidate of managed.tabs.values()) {
      const visible = candidate === tab;
      if (candidate.presented !== visible) { candidate.view.setVisible(visible); candidate.presented = visible; }
    }
    managed.clip.setVisible(true);
  }

  async function debuggerCommand(tab, method, parameters) {
    requireOpen(tab);
    const dbg = tab.window.webContents.debugger;
    if (!dbg.isAttached()) dbg.attach('1.3');
    return boundedNative(nativeOperation(tab, dbg.sendCommand(method, parameters)));
  }

  async function capturePresentedPage(tab) {
    // did-finish-load can precede the first compositor surface. Retry only this
    // transient native error; never wait indefinitely or retry a closed page.
    for (let attempt = 0; ; attempt++) {
      if (tab.managed.disposed || tab.window.isDestroyed() || !tab.documentReady) throw new Error('Portal page is loading or unavailable.');
      requireOpen(tab);
      try { return await boundedNative(nativeOperation(tab, tab.window.webContents.capturePage()), 2000); }
      catch (error) {
        if (attempt >= 19 || !/Current display surface not available|UnknownVizError/.test(String(error?.message))) throw error;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
  }

  // A Portal never shown since launch has no compositor surface, so an agent
  // could not capture it while the owner stayed in Chat or Focus. Its first
  // frame is drawn in a hidden window that is never displayed or focused.
  let captureHost = null;
  let captureHostReady;
  let captureHostFlight = Promise.resolve();
  async function hiddenCaptureHost() {
    if (!BrowserWindow) return null;
    if (!captureHost || captureHost.isDestroyed()) {
      captureHost = new BrowserWindow({
        show: false, width: 1440, height: 1000, skipTaskbar: true, focusable: false, paintWhenInitiallyHidden: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      });
      captureHostReady = captureHost.loadURL('about:blank');
    }
    await boundedNative(captureHostReady, 2000);
    return captureHost;
  }

  function withHiddenSurface(tab, operation) {
    // Every detached capture needs a live compositor host, including a Portal
    // with saved Canvas geometry. Serialize its use across Portals as well as
    // within each tab so fresh native frames never share a capture surface.
    const next = captureHostFlight.then(async () => {
      requireOpen(tab);
      const host = await hiddenCaptureHost();
      if (!host) return operation(false);
      host.contentView.addChildView(tab.view);
      tab.view.setBounds({ x: 0, y: 0, width: 1440, height: 1000 });
      tab.view.setVisible(true);
      // Reparenting can hide the native widget after construction applied its
      // preferences. Reassert through the live WebContents so Electron updates
      // the platform view's hidden-but-painting state as well as its scheduler.
      tab.window.webContents.setBackgroundThrottling(false);
      try { return await operation(true); } finally {
        tab.view.setVisible(false);
        if (!host.isDestroyed()) host.contentView.removeChildView(tab.view);
      }
    });
    captureHostFlight = next.then(() => undefined, () => undefined);
    return next;
  }

  // Motion previews copy the frame already on screen. The logical-page capture
  // below detaches the view, resets device metrics and relays the page out,
  // which made the live Portal blink whenever a preview was refreshed. Agent
  // screenshots keep using it; a preview is skipped when nothing is presented.
  async function capturePreview(tab, maxDimension) {
    requireOpen(tab);
    if (!tab.documentReady) return null;
    await Promise.resolve(tab.presentationFlight).catch(() => {});
    if (!tab.documentReady) return null;
    const geometry = tab.managed.geometry;
    if (!geometry || tab.closing || tab.capturing || tab.presentationPending || !tab.presented || !tab.presentationKey) return null;
    const { frame } = portalPresentation(geometry);
    // A clipped frame would be stretched over the whole node by the renderer.
    if (frame.x !== geometry.bounds.x || frame.y !== geometry.bounds.y
      || frame.width !== geometry.bounds.width || frame.height !== geometry.bounds.height) return null;
    let image;
    try { image = await boundedNative(nativeOperation(tab, tab.window.webContents.capturePage(undefined, { stayHidden: true })), 2000); }
    catch { return null; }
    if (!image || image.isEmpty()) return null;
    const size = image.getSize();
    const scale = Math.min(1, maxDimension / Math.max(size.width, size.height, 1));
    const output = scale < 1
      ? image.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)), quality: 'good' })
      : image;
    return `data:image/jpeg;base64,${output.toJPEG(85).toString('base64')}`;
  }

  function capturePage(tab, rect, maxDimension, protect = false) {
    const next = (tab.captureFlight || Promise.resolve()).catch(() => {}).then(() => captureDetachedPage(tab, rect, maxDimension, protect));
    tab.captureFlight = next;
    return next.finally(() => { if (tab.captureFlight === next) tab.captureFlight = undefined; });
  }

  async function captureDetachedPage(tab, rect, maxDimension, protect) {
    const { managed, view } = tab;
    if (managed.disposed || tab.window.isDestroyed()) throw new Error('The Portal tab was closed.');
    if (!tab.documentReady) throw new Error('Portal page is loading or unavailable.');
    const epoch = tab.presentationEpoch;
    // Full screenshots temporarily resize the native widget to the logical page.
    // Never let that widget participate in the window's visible view hierarchy.
    tab.capturing = true;
    let result;
    try {
      await tab.presentationFlight;
      if (managed.disposed || tab.window.isDestroyed()) throw new Error('The Portal tab was closed.');
      view.setVisible(false); tab.presented = false;
      managed.clip.removeChildView(view);
      if (managed.activeTabId === tab.id) managed.clip.setVisible(false);
      result = await captureLogicalPage(tab, rect, maxDimension, protect);
    } finally {
      if (!managed.disposed && !tab.closing && !tab.window.isDestroyed()) {
        tab.boundsKey = undefined;
        tab.presentationKey = undefined;
        tab.failedPresentationKey = undefined;
        managed.clip.addChildView(view);
        tab.capturing = false;
        layout(managed);
        await tab.presentationFlight;
      }
    }
    // Navigation can replace the masked document, including during restoration.
    if (epoch !== tab.presentationEpoch) throw new Error('Portal page changed during capture. Retry on the current page.');
    return result;
  }

  async function captureLogicalPage(tab, rect, maxDimension, protect) {
    const scroll = await world(tab, '({ x: scrollX, y: scrollY, density: devicePixelRatio, width: innerWidth, height: innerHeight })');
    const viewport = tab.managed.geometry?.viewport ?? { width: scroll.width, height: scroll.height };
    const area = rect ?? { x: 0, y: 0, ...viewport };
    const scale = maxDimension ? Math.min(1, maxDimension / (Math.max(area.width, area.height) * scroll.density)) : 1;
    // Capture the logical page, not just the slice visible beside Canvas controls.
    const screenshot = () => debuggerCommand(tab, 'Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, clip: { ...area, x: area.x + scroll.x, y: area.y + scroll.y, scale },
    });
    const capture = async () => {
      // Pump only after attaching to the hidden host, never on an unhosted
      // view or in parallel with CDP's temporary screenshot viewport.
      return withHiddenSurface(tab, async hosted => {
        if (!hosted) return screenshot();
        // Establish the newly attached widget's original surface before a
        // metrics resize allocates another LocalSurfaceId (cold Aura hosts).
        await capturePresentedPage(tab);
        // CDP's screenshot temporarily resizes a hidden native widget and then
        // waits for a newly presented surface; Aura can never present it there.
        // Apply the same logical clip explicitly, then copy a native frame while
        // capturePage holds its visible-capture lease. The page's layout viewport
        // stays fixed, including for cropped captures and a zoomed Canvas.
        await debuggerCommand(tab, 'Emulation.setDeviceMetricsOverride', {
          width: viewport.width, height: viewport.height, deviceScaleFactor: 0,
          mobile: false, scale: 1, dontSetVisibleSize: true,
          viewport: { ...area, x: area.x + scroll.x, y: area.y + scroll.y, scale },
        });
        tab.view.setBounds({ x: 0, y: 0, width: Math.max(1, Math.ceil(area.width * scale)), height: Math.max(1, Math.ceil(area.height * scale)) });
        try {
          // An offscreen node may have changed its logical viewport since the
          // page last painted. Refresh masks after any responsive reflow.
          if (protect) await world(tab, 'globalThis.__orkestraiControlledPortal.mask(true)');
          const image = await capturePresentedPage(tab);
          if (!image || image.isEmpty()) throw new Error('Portal returned an empty screenshot.');
          return { data: image.toPNG().toString('base64') };
        } finally {
          tab.view.setBounds({ x: 0, y: 0, width: 1440, height: 1000 });
          if (tab.managed.geometry) await debuggerCommand(tab, 'Emulation.setDeviceMetricsOverride', portalPresentation(tab.managed.geometry).metrics);
          else await debuggerCommand(tab, 'Emulation.clearDeviceMetricsOverride');
        }
      });
    };
    let result;
    if (protect) {
      await world(tab, 'globalThis.__orkestraiControlledPortal.mask(true)');
      try {
        // Capture a newly composited frame after the synchronous mask update.
        // A requestAnimationFrame promise can stall hidden isolated-world scripts.
        result = await capture();
      } finally { await world(tab, 'globalThis.__orkestraiControlledPortal.mask(false)').catch(() => {}); }
    } else result = await capture();
    const { data } = result;
    const png = Buffer.from(data, 'base64');
    return { dataUrl: `data:image/png;base64,${data}`, width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  }

  function configureContents(contents, managed, tabId) {
    contents.setWindowOpenHandler(({ url, disposition, referrer, postBody }) => {
      if (url !== 'about:blank' && !hostAllowed(url, managed.profile.allowedHosts, contents.getURL())) return { action: 'deny' };
      if (onOpenRequest && managed.parent && managed.visible && shouldOpenPortalInCanvas(url, disposition)) {
        onOpenRequest({ sourceWebContentsId:contents.id,url }); return { action:'deny' };
      }
      if (managed.tabs.size >= 20) return { action: 'deny' };
      // Adopt Electron's guest: replacing it breaks window.opener and popup bootstrap.
      return { action:'allow', createWindow:(options) => {
        const tab = createNativeTab(managed, true, undefined, options.webPreferences, options.webContents);
        setImmediate(() => {
          if (tab.window.isDestroyed()) return;
          // Link-driven opens may not supply a pre-created guest or initiate navigation.
          if (!options.webContents && url !== 'about:blank') {
            void tab.window.webContents.loadURL(url, {
              httpReferrer: referrer,
              ...(postBody ? { postData: postBody.data, extraHeaders: `content-type: ${postBody.contentType}${postBody.boundary ? `; boundary=${postBody.boundary}` : ''}` } : {}),
            }).catch(() => undefined);
          }
          layout(managed); onState?.(managed.workspaceId, managed.nodeId, state(managed));
        });
        return tab.window.webContents;
      } };
    });
    contents.on('will-navigate', (event, url) => {
      if (!isAllowedPortalUrl(url) || !hostAllowed(url, managed.profile.allowedHosts, contents.getURL())) event.preventDefault();
    });
    contents.on('will-redirect', (event, url) => {
      if (!hostAllowed(url, managed.profile.allowedHosts, contents.getURL())) event.preventDefault();
    });
    for (const event of ['did-navigate', 'did-navigate-in-page', 'did-finish-load', 'page-title-updated']) {
      contents.on(event, () => {
        if (managed.disposed) return;
        if (event === 'did-finish-load') {
          const tab = managed.tabs.get(tabId);
          if (tab) tab.documentRevision++;
        }
        onState?.(managed.workspaceId, managed.nodeId, state(managed));
      });
    }
    contents.on('did-navigate', (_event, url) => {
      const tab = managed.tabs.get(tabId);
      if (tab) tab.url = url;
    });
    contents.on('page-title-updated', (_event, title) => {
      const tab = managed.tabs.get(tabId);
      if (tab) tab.title = String(title).slice(0, 300);
    });
  }

  function hostAllowed(candidate, allowedHosts, _currentUrl) {
    try {
      const url = new URL(candidate);
      const allowed = new Set((allowedHosts ?? []).filter(Boolean).map((host) => String(host).toLowerCase()));
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && (allowed.size === 0 || allowed.has(url.hostname.toLowerCase()));
    } catch { return false; }
  }

  async function load(tab, url, timeoutMs) {
    requireOpen(tab);
    if (!hostAllowed(url, tab.managed.profile.allowedHosts, tab.window.webContents.getURL())) throw new Error('Navigation host is not allowed by this Portal.');
    let timer;
    try { await Promise.race([
      tab.window.loadURL(url),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Portal navigation timed out.')), timeoutMs); }),
    ]); } finally { clearTimeout(timer); }
    tab.url = tab.window.webContents.getURL();
    tab.title = tab.window.webContents.getTitle();
  }

  function createNativeTab(managed, activate, persistedId, preferences = {}, webContents) {
    if (closed || managed.disposed) throw new Error('Portal is closing. No new tab was created.');
    const tabId = persistedId && !managed.tabs.has(persistedId) ? persistedId : crypto.randomUUID();
    if (managed.tabs.size >= 20) throw new Error('Portal tab limit reached.');
    const view = new WebContentsView({
      ...(webContents ? { webContents } : {}),
      webPreferences: {
        ...preferences,
        partition: managed.partition, nodeIntegration: false, nodeIntegrationInSubFrames: false,
        contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
        backgroundThrottling: false,
      },
    });
    const contents = view.webContents;
    // Page zoom is shared by origin within a session. Canvas zoom must never use it.
    contents.setZoomFactor(1);
    const window = { webContents: contents, loadURL: (url) => contents.loadURL(url),
      isDestroyed: () => contents.isDestroyed(), destroy: () => contents.close() };
    view.setBounds({ x: 0, y: 0, width: 1440, height: 1000 });
    view.setVisible(false); managed.clip.addChildView(view);
    const tab = { id: tabId, managed, window, view, url: 'about:blank', title: '', documentRevision: 0,
      documentReady: false, presentationEpoch: 0 };
    managed.tabs.set(tabId, tab);
    configureContents(window.webContents, managed, tabId);
    const invalidateDocument = () => {
      clearTimeout(tab.presentationRetryTimer);
      tab.presentationRetryCount = 0;
      tab.documentReady = false;
      tab.loadError = false;
      tab.pendingWorld = null;
      tab.presentationEpoch++;
      tab.presentationKey = undefined;
      tab.failedPresentationKey = undefined;
      layout(managed);
    };
    contents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) invalidateDocument();
    });
    contents.on('render-process-gone', invalidateDocument);
    contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) {
        tab.loadError = true;
        tab.documentReady = false;
        layout(managed);
      }
    });
    contents.on('dom-ready', () => {
      if (managed.disposed || tab.closing || tab.loadError) return;
      tab.documentReady = true;
      layout(managed);
    });
    contents.on('did-finish-load', () => {
      if (managed.disposed || tab.closing || tab.loadError) return;
      // Older builds persisted Canvas scale as per-origin browser zoom.
      if (contents.getZoomFactor() !== 1) contents.setZoomFactor(1);
      tab.documentReady = true;
      layout(managed);
    });
    contents.on('destroyed', () => {
      managed.tabs.delete(tabId);
      managed.clip.removeChildView(view);
      if (managed.activeTabId === tabId) managed.activeTabId = managed.tabs.keys().next().value;
      if (managed.parent) { layout(managed); onState?.(managed.workspaceId,managed.nodeId,state(managed)); }
    });
    if (activate || !managed.activeTabId) managed.activeTabId = tabId;
    return tab;
  }

  async function createTab(managed, url, activate, persistedId) {
    const tab = createNativeTab(managed, activate, persistedId);
    // A failed load still leaves an inspectable page that the user can retry.
    if (url && url !== 'about:blank') await load(tab, url, 30_000).catch(() => { tab.url = url; });
    return tab;
  }

  async function getManagedNow(request) {
    if (closed) throw new Error('Portal is closing. No new action was performed.');
    const key = `${request.workspaceId}:${request.nodeId}:${request.profile.profileScope}:${request.profile.profileId}`;
    let managed = sessions.get(key);
    if (managed?.disposed) { await managed.disposal; managed = undefined; }
    if (!managed) {
      for (const old of sessions.values()) {
        if (old.workspaceId === request.workspaceId && old.nodeId === request.nodeId) await dispose(old);
      }
      if (closed) throw new Error('Portal is closing. No new action was performed.');
      const partition = managedPortalPartition(request.workspaceId, request.nodeId, request.profile.profileId, request.profile.profileScope);
      managed = { key, partition, workspaceId: request.workspaceId, nodeId: request.nodeId,
        profile: request.profile, tabs: new Map(), activeTabId: null,
        clip: new View(), parent: null, geometry: null, visible: false };
      sessions.set(key, managed);
      const portalSession = session.fromPartition(partition);
      portalSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      const flushCookies = () => {
        void portalSession.flushStorageData();
        void Promise.resolve(portalSession.cookies.flushStore()).catch(() => undefined);
      };
      managed.flushStorage = () => {
        portalSession.flushStorageData();
        return boundedNative(Promise.resolve(portalSession.cookies.flushStore()), 2000).catch(() => {
          diagnostics?.write?.('warn', 'managed-portal', 'Portal cookie flush did not complete before shutdown.', { nodeId: managed.nodeId });
        });
      };
      portalSession.cookies.on('changed', flushCookies);
      managed.cleanup = () => portalSession.cookies.removeListener('changed', flushCookies);
      const restorableTabs = Array.isArray(request.initialTabs)
        ? request.initialTabs
            .filter((tab) => tab && typeof tab.id === 'string' && isAllowedPortalUrl(tab.url))
            .slice(0, 20)
        : [];
      for (const persisted of restorableTabs) {
        if (!hostAllowed(persisted.url, managed.profile.allowedHosts, request.initialUrl)) continue;
        try {
          await createTab(managed, persisted.url, persisted.id === request.initialActiveTabId, persisted.id);
        } catch (error) {
          diagnostics?.write?.('warn', 'managed-portal', 'Could not restore a Portal tab.', {
            nodeId: request.nodeId,
            tabId: persisted.id,
            error: 'Portal tab could not be restored.',
          });
        }
      }
      if (managed.tabs.size === 0) await createTab(managed, request.initialUrl, true);
      if (!managed.tabs.has(managed.activeTabId)) managed.activeTabId = managed.tabs.keys().next().value;
    } else {
      managed.profile = request.profile;
    }
    return managed;
  }

  async function getManaged(request) {
    if (closed) throw new Error('Portal is closing. No new action was performed.');
    const key = `${request.workspaceId}:${request.nodeId}`;
    if (opening.has(key)) await opening.get(key);
    const promise = getManagedNow(request);
    opening.set(key, promise);
    try {
      const managed = await promise;
      if (closed || managed.disposed) throw new Error('Portal is closing. No new action was performed.');
      return managed;
    } finally { if (opening.get(key) === promise) opening.delete(key); }
  }

  function activeTab(managed) {
    const tab = managed.tabs.get(managed.activeTabId);
    if (!tab || tab.window.isDestroyed()) throw new Error('The active Portal tab is unavailable.');
    return tab;
  }

  function state(managed) {
    const tab = managed.tabs.get(managed.activeTabId);
    return {
      url: publicPortalUrl(tab?.window.webContents.getURL() || tab?.url || 'about:blank'),
      webContentsId: tab?.window.webContents.id,
      visible: !!managed.parent?.isVisible() && managed.visible,
      paused: managed.pauseLocked || managed.profile.paused,
      title: tab?.window.webContents.getTitle() || tab?.title || '',
      activeTabId: managed.activeTabId,
      documentRevision: tab?.documentRevision ?? 0,
      tabs: [...managed.tabs.values()].filter((item) => !item.window.isDestroyed()).map((item) => ({
        id: item.id, url: publicPortalUrl(item.window.webContents.getURL() || item.url), title: item.window.webContents.getTitle() || item.title,
      })),
    };
  }

  async function ensureSnapshot(tab) {
    return world(tab, 'globalThis.__orkestraiControlledPortal.snapshot()');
  }

  async function withRef(tab, ref, expression) {
    return world(tab, `(() => { const el = globalThis.__orkestraiControlledPortal.resolve(${JSON.stringify(ref)}); ${expression} })()`);
  }

  async function waitFor(tab, args, timeoutMs) {
    if (args.delayMs !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(args.delayMs, timeoutMs)));
      return { waitedMs: Math.min(args.delayMs, timeoutMs) };
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (args.urlIncludes && tab.window.webContents.getURL().includes(args.urlIncludes)) return { matched: 'url' };
      const matched = await world(tab, `(() => ({ ref: ${args.ref ? `!!globalThis.__orkestraiControlledPortal.resolve(${JSON.stringify(args.ref)})` : 'false'}, text: ${args.text ? `globalThis.__orkestraiControlledPortal.extract({kind:'text'}).includes(${JSON.stringify(args.text)})` : 'false'} }))()`).catch(() => ({}));
      if ((args.ref && matched.ref) || (args.text && matched.text)) return { matched: args.ref ? 'ref' : 'text' };
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('Portal wait condition timed out.');
  }

  async function execute(request) {
    try {
      const managed = await getManaged(request);
      if (managed.profile.paused || managed.pauseLocked) throw new Error('Portal control is paused by the user.');
      if (managed.profile.allowBackground !== true && (!managed.parent?.isVisible() || !managed.visible)) throw new Error('Open this Portal or explicitly enable background control.');
      return await whileInUse(managed, () => perform(managed, request));
    } catch (error) {
      if (request.action === 'type' && request.args.passwordOrigin) return { ok: false, error: 'Portal password entry could not be confirmed. Take another snapshot before retrying.' };
      return { ok: false, error: /^Portal |^Open this Portal|^Protected |^Navigation host|^Arbitrary /.test(error.message || '') ? publicError(error) : 'Portal action could not be confirmed.' };
    }
  }

  async function perform(managed, request) {
    let tab = activeTab(managed);
    let result;
    switch (request.action) {
      case 'navigate':
        await load(tab, String(request.args.url), request.timeoutMs);
        result = { navigated: publicPortalUrl(tab.window.webContents.getURL()) };
        break;
      case 'tabs': {
        const operation = request.args.operation;
        if (operation === 'new') tab = await createTab(managed, String(request.args.url), true);
        if (operation === 'activate') {
          if (!managed.tabs.has(request.args.tabId)) throw new Error('Portal tab not found.');
          managed.activeTabId = request.args.tabId;
        }
        if (operation === 'close') {
          if (managed.tabs.size <= 1) throw new Error('A Portal must keep at least one tab.');
          const closing = managed.tabs.get(request.args.tabId);
          if (!closing) throw new Error('Portal tab not found.');
          await closeTab(closing);
          if (managed.activeTabId === request.args.tabId) managed.activeTabId = managed.tabs.keys().next().value;
        }
        result = state(managed).tabs;
        break;
      }
      case 'snapshot': result = { url: publicPortalUrl(tab.window.webContents.getURL()), title: tab.window.webContents.getTitle(), elements: await ensureSnapshot(tab) }; break;
      case 'click': result = await world(tab, `globalThis.__orkestraiControlledPortal.act(${JSON.stringify(request.args.ref)}, 'click', {})`); break;
      case 'type': {
        result = await world(tab, `globalThis.__orkestraiControlledPortal.act(${JSON.stringify(request.args.ref)}, 'type', ${JSON.stringify(request.args)})`);
        if (request.args.submit) tab.window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'ENTER' }), tab.window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'ENTER' });
        break;
      }
      case 'select': result = await world(tab, `globalThis.__orkestraiControlledPortal.act(${JSON.stringify(request.args.ref)}, 'select', ${JSON.stringify(request.args)})`); break;
      case 'upload': {
        const marker = crypto.randomUUID();
        await withRef(tab, request.args.ref, `if (el.type !== 'file') throw new Error('Not a file input'); el.setAttribute('data-orkestrai-upload', ${JSON.stringify(marker)});`);
        const selector = `[data-orkestrai-upload="${marker}"]`;
        const dbg = tab.window.webContents.debugger;
        const owned = !dbg.isAttached();
        if (owned) dbg.attach('1.3');
        try {
        const { root } = await dbg.sendCommand('DOM.getDocument', { depth: -1, pierce: true });
        const { nodeId } = await dbg.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector });
        if (!nodeId) throw new Error('Upload element reference is stale.');
        await dbg.sendCommand('DOM.setFileInputFiles', { nodeId, files: request.args.paths });
        } finally {
          await world(tab, `document.querySelector(${JSON.stringify(selector)})?.removeAttribute('data-orkestrai-upload')`).catch(() => {});
          if (owned && dbg.isAttached()) dbg.detach();
        }
        result = { uploaded: request.args.paths.map((file) => path.basename(file)) };
        break;
      }
      case 'download': {
        const directory = String(request.args.downloadDirectory);
        fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
        result = await new Promise((resolve, reject) => {
          const portalSession = tab.window.webContents.session;
          let activeItem;
          const timer = setTimeout(() => { portalSession.removeListener('will-download', listener); activeItem?.cancel(); reject(new Error('Portal download timed out.')); }, request.timeoutMs);
          const listener = (_event, item, source) => {
            if (source?.id !== tab.window.webContents.id) return;
            if (activeItem) { item.cancel(); return; }
            activeItem = item;
            const safeName = path.basename(String(request.args.filename || item.getFilename())).slice(0, 255);
            const savePath = path.join(directory, safeName);
            if (!safeName || ['.', '..'].includes(safeName) || fs.existsSync(savePath)) {
              item.cancel(); clearTimeout(timer); portalSession.removeListener('will-download', listener);
              reject(new Error('Portal download cannot overwrite an existing file.')); return;
            }
            item.setSavePath(savePath);
            item.once('done', (_doneEvent, status) => {
              clearTimeout(timer); portalSession.removeListener('will-download', listener);
              status === 'completed' ? resolve({ path: savePath, status }) : reject(new Error(`Download ${status}.`));
            });
          };
          portalSession.on('will-download', listener);
          void withRef(tab, request.args.ref, `el.click(); return true;`).catch((error) => { clearTimeout(timer); portalSession.removeListener('will-download', listener); activeItem?.cancel(); reject(error); });
        });
        break;
      }
      case 'wait': result = await waitFor(tab, request.args, request.timeoutMs); break;
      case 'screenshot': {
        result = await capturePage(tab, undefined, undefined, true);
        if (result.dataUrl.length > 28_000_000) throw new Error('Portal screenshot exceeds the 20 MB capture limit.');
        break;
      }
      case 'extract': {
        result = await world(tab, `globalThis.__orkestraiControlledPortal.extract(${JSON.stringify(request.args)})`);
        break;
      }
      case 'dom': result = await world(tab, 'globalThis.__orkestraiControlledPortal.safeDom()'); break;
      case 'eval': throw new Error('Arbitrary scripts are disabled for managed agent control. Use typed Portal tools.');
      default: throw new Error('Unsupported managed Portal action.');
    }
    if (managed.disposed) throw new Error('Portal closed before the result could be confirmed.');
    layout(managed);
    onState?.(managed.workspaceId, managed.nodeId, state(managed));
    return { ok: true, result: request.action === 'screenshot' ? result : bounded(result), state: state(managed) };
  }

  async function surface(request, parent, lease) {
    const managed = await getManaged(request);
    managed.lease = lease;
    if (managed.parent !== parent) {
      attachParent(managed, parent);
    }
    layout(managed); return state(managed);
  }

  function setGeometry(workspaceId, nodeId, geometry, lease) {
    for (const managed of sessions.values()) if (managed.workspaceId === workspaceId && managed.nodeId === nodeId && managed.lease === lease) {
      managed.geometry = geometry; managed.visible = geometry.visible; layout(managed);
    }
  }

  function detach(workspaceId, nodeId, lease) {
    for (const managed of sessions.values()) if (managed.workspaceId === workspaceId && managed.nodeId === nodeId && managed.lease === lease) {
      managed.visible = false; layout(managed);
      detachParent(managed);
    }
  }

  async function inspect(request) {
    const managed = await getManaged(request); const tab = activeTab(managed);
    return whileInUse(managed, async () => ({ ...state(managed), element: request.args.ref ? await world(tab, `globalThis.__orkestraiControlledPortal.inspect(${JSON.stringify(request.args.ref)})`) : null }));
  }

  async function userCommand(request, method, args) {
    const managed = await getManaged(request);
    if (method === 'close') { await dispose(managed); return null; }
    return whileInUse(managed, () => performUserCommand(managed, method, args));
  }

  async function performUserCommand(managed, method, args) {
    const tab = activeTab(managed);
    if (method === 'navigate') { await load(tab, args.url, 30000); return state(managed); }
    if (method === 'inspectScript') { requireOpen(tab); return nativeOperation(tab, tab.window.webContents.executeJavaScript(String(args.code), true)); }
    if (method === 'capture') return (await capturePage(tab, args.rect)).dataUrl;
    if (method === 'preview') {
      const requested = Number(args.maxDimension);
      return capturePreview(tab, Number.isInteger(requested) && requested >= 160 && requested <= 4096 ? requested : 1600);
    }
    if (method === 'state') return state(managed);
    if (method === 'devtools') {
      // The owner's web inspector for this Portal tab, toggled in its own window.
      requireOpen(tab);
      const contents = tab.window.webContents;
      if (contents.isDevToolsOpened()) contents.closeDevTools();
      else contents.openDevTools({ mode: 'detach', activate: true });
      return { open: contents.isDevToolsOpened() };
    }
    if (method === 'pause' || method === 'resume') { managed.pauseLocked = method === 'pause'; return state(managed); }
    if (method === 'activate') {
      if (!managed.tabs.has(args.tabId)) throw new Error('Portal tab not found.');
      managed.activeTabId = args.tabId; layout(managed); return state(managed);
    }
    throw new Error('Unsupported Portal surface operation.');
  }

  async function queuedExecute(request) {
    if (closed) return { ok: false, error: 'Portal is closing. No new action was performed.' };
    const key = `${request.workspaceId}:${request.nodeId}`;
    const deadline = Date.now() + request.timeoutMs;
    const next = (queues.get(key) || Promise.resolve()).catch(() => {}).then(() => {
      if (Date.now() >= deadline) return { ok: false, error: 'Portal command expired before execution. No action was performed.' };
      return execute(request);
    });
    queues.set(key, next);
    try { return await next; } finally { if (queues.get(key) === next) queues.delete(key); }
  }

  function closeAll() {
    closed = true;
    closingAll ??= Promise.all([...sessions.values()].map(dispose)).finally(() => {
      if (captureHost && !captureHost.isDestroyed()) captureHost.destroy();
      captureHost = null;
    });
    return closingAll;
  }

  function diagnosticRenderers() {
    const rows = [];
    for (const managed of sessions.values()) for (const tab of managed.tabs.values()) {
      const contents = tab.window.webContents;
      if (contents.isDestroyed()) continue;
      rows.push({ workspaceId: managed.workspaceId, nodeId: managed.nodeId, tabId: tab.id,
        webContentsId: contents.id, osProcessId: contents.getOSProcessId(),
        visible: Boolean(managed.parent?.isVisible()) && managed.visible && managed.activeTabId === tab.id,
        paused: managed.pauseLocked || managed.profile.paused, parentWebContentsId: managed.parent?.webContents?.id ?? null,
        clipBounds: managed.clip.getBounds?.() ?? null, tabBounds: tab.view.getBounds?.() ?? null,
        clipVisible: managed.clip.getVisible?.() ?? null, tabVisible: tab.view.getVisible?.() ?? null,
        geometryVisible: managed.geometry?.visible ?? null, geometryMoving: managed.geometry?.moving ?? null });
      if (rows.length >= 256) return rows;
    }
    return rows;
  }
  return { execute: queuedExecute, inspect, surface, setGeometry, detach, userCommand, closeAll, diagnosticRenderers };
}

module.exports = { createManagedPortalExecutor, SNAPSHOT_SCRIPT };
