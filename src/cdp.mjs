const endpoint = '127.0.0.1';

function requireLocalConnection() {
  const flags = [process.env.NODE_OPTIONS ?? '', ...process.execArgv].join(' ');
  const enabled = process.env.NODE_USE_ENV_PROXY === '1' || /(?:^|\s)--use-env-proxy(?:\s|$)/.test(flags);
  const proxy = process.env.http_proxy || process.env.HTTP_PROXY || process.env.https_proxy || process.env.HTTPS_PROXY;
  const excluded = (process.env.no_proxy || process.env.NO_PROXY || '').split(',').map(value => value.trim());
  if (enabled && proxy && !excluded.includes(endpoint) && !excluded.includes('*')) {
    throw Object.assign(new Error('Add 127.0.0.1 to NO_PROXY before connecting to Antigravity.'), {
      code: 'loopback-proxy-not-excluded',
    });
  }
}

export function selectPages(targets, debugPort, hubPorts) {
  const ports = new Set(hubPorts.map(Number));
  return targets.filter(target => {
    if (target?.type !== 'page' || typeof target.id !== 'string') return false;
    try {
      const page = new URL(target.url);
      const socket = new URL(target.webSocketDebuggerUrl);
      // Recent Hub versions also serve HTTP on the verified loopback listener.
      return (page.protocol === 'https:' || page.protocol === 'http:') && page.hostname === endpoint &&
        !page.username && !page.password && ports.has(Number(page.port)) &&
        socket.origin === `ws://${endpoint}:${debugPort}` &&
        socket.pathname === `/devtools/page/${target.id}` && !socket.search && !socket.hash &&
        !socket.username && !socket.password && /^[\w-]+$/.test(target.id);
    } catch {
      return false;
    }
  });
}

export async function listPages(debugPort, hubPorts) {
  requireLocalConnection();
  const response = await fetch(`http://${endpoint}:${debugPort}/json/list`, {
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error('DevTools endpoint unavailable');
  const targets = await response.json();
  if (!Array.isArray(targets)) throw new Error('Invalid DevTools target list');
  return selectPages(targets, debugPort, hubPorts);
}

export class PageSession {
  constructor(target) {
    requireLocalConnection();
    this.socket = new WebSocket(target.webSocketDebuggerUrl);
    this.origin = new URL(target.url).origin;
    this.pending = new Map();
    this.nextId = 0;
    this.ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('DevTools connection timeout'));
        this.socket.close();
      }, 3000);
      this.socket.addEventListener('open', () => {
        clearTimeout(timeout);
        resolve();
      }, { once: true });
      const failed = () => {
        clearTimeout(timeout);
        reject(new Error('DevTools connection failed'));
      };
      this.socket.addEventListener('error', failed, { once: true });
      this.socket.addEventListener('close', failed, { once: true });
    });
    this.socket.addEventListener('close', () => {
      for (const callback of this.pending.values()) callback.reject(new Error('DevTools disconnected'));
      this.pending.clear();
    });
    this.socket.addEventListener('message', ({ data }) => {
      if (typeof data !== 'string') return;
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (!message || typeof message !== 'object') return;
      if (message.method === 'Runtime.bindingCalled' &&
          message.params?.name === '__antigravityMonitorViewChanged' && message.params.payload === '') {
        this.onViewChange?.();
        return;
      }
      const callback = this.pending.get(message.id);
      if (!callback) return;
      if (message.error) callback.reject(new Error('DevTools command failed'));
      else callback.resolve(message.result);
    });
  }

  get connected() {
    return this.socket.readyState === WebSocket.OPEN;
  }

  get closed() {
    return this.socket.readyState >= WebSocket.CLOSING;
  }

  async command(method, params, timeoutMs = 3500) {
    await this.ready;
    if (!this.connected) throw new Error('DevTools connection closed');
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => complete(reject, new Error('DevTools command timed out')), timeoutMs);
      const complete = (callback, value) => {
        clearTimeout(timeout);
        this.pending.delete(id);
        callback(value);
      };
      this.pending.set(id, {
        resolve: value => complete(resolve, value),
        reject: error => complete(reject, error),
      });
      try {
        this.socket.send(JSON.stringify({id, method, params}));
      } catch (error) {
        complete(reject, error);
      }
    });
  }

  async watchViewChanges(callback) {
    await this.command('Runtime.addBinding', {name:'__antigravityMonitorViewChanged'});
    this.onViewChange = callback;
  }

  async evaluate(expression, { awaitPromise = false, timeoutMs = 3500 } = {}) {
    const guarded = `location.origin === ${JSON.stringify(this.origin)} ? (${expression}) : null`;
    const response = await this.command('Runtime.evaluate', {expression:guarded, returnByValue:true, awaitPromise}, timeoutMs);
    if (response.exceptionDetails) throw new Error('Monitor renderer could not evaluate');
    return response.result?.value ?? null;
  }

  close() {
    this.socket.close();
  }
}
