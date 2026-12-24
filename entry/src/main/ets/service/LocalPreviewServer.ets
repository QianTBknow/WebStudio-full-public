import { common, Want } from '@kit.AbilityKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { socket } from '@kit.NetworkKit';
import { util } from '@kit.ArkTS';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

const DOMAIN: number = 0x0004;
const TAG: string = 'WebStudioPreview';
const AUTH_PREFIX: string = '/__ws_preview_open__/';
const COOKIE_NAME: string = 'ws_preview';

/**
 * 仅回环的临时 HTTP 服务：给“在系统浏览器中打开”提供当前项目。
 * 只监听 127.0.0.1，使用随机端口 + 随机 token + HttpOnly cookie；
 * 浏览器先访问带 token 的一次性地址，跳转到项目根路径后 cookie 生效。
 *
 * 该功能只在联网完整版中使用。离线发布版已移除本服务。
 */
export class LocalPreviewServer {
  private ctx: common.UIAbilityContext;
  private projectsRoot: string = '';
  private server: socket.TCPSocketServer | null = null;
  private siteRoot: string = '';
  private currentProjectId: string = '';
  private token: string = '';
  private port: number = 0;

  constructor(ctx: common.UIAbilityContext) {
    this.ctx = ctx;
    this.projectsRoot = ctx.filesDir + '/projects';
  }

  async openInSystemBrowser(projectId: string, relPath: string): Promise<void> {
    const port = await this.ensureStarted(projectId);
    let rel = (relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (rel.length === 0) {
      rel = 'index.html';
    }
    if (rel.indexOf('..') >= 0) {
      throw new Error('invalid preview path');
    }
    const authUrl = 'http://127.0.0.1:' + port.toString() + AUTH_PREFIX + this.token +
      '?path=' + encodeURIComponent(rel);
    const want: Want = {
      action: 'ohos.want.action.viewData',
      entities: ['entity.system.browsable'],
      uri: authUrl,
      type: 'text/html'
    };
    hilog.info(DOMAIN, TAG, 'open system browser project=%{public}s port=%{public}d path=%{public}s',
      projectId, port, rel);
    await this.ctx.startAbility(want);
  }

  private async ensureStarted(projectId: string): Promise<number> {
    if (this.server !== null && this.currentProjectId === projectId && this.port > 0) {
      return this.port;
    }
    await this.stop();
    const siteRoot = this.projectsRoot + '/' + projectId + '/site';
    if (!fs.accessSync(siteRoot)) {
      throw new Error('project site not found: ' + projectId);
    }
    const token = this.makeToken();
    let srv: socket.TCPSocketServer | null = null;
    try {
      srv = socket.constructTCPSocketServerInstance();
      srv.on('connect', (conn: socket.TCPSocketConnection) => {
        this.handleConnection(conn);
      });
      srv.on('error', (err: BusinessError) => {
        hilog.error(DOMAIN, TAG, 'local preview server error: %{public}s', JSON.stringify(err));
      });
      await srv.listen({ address: '127.0.0.1', port: 0, family: 1 });
      const address: socket.NetAddress = await srv.getLocalAddress();
      const port: number = address.port === undefined ? 0 : address.port;
      if (port <= 0) {
        throw new Error('local preview server port not available');
      }
      this.server = srv;
      this.siteRoot = siteRoot;
      this.currentProjectId = projectId;
      this.token = token;
      this.port = port;
      hilog.info(DOMAIN, TAG, 'local preview server listening on 127.0.0.1:%{public}d', port);
      return port;
    } catch (e) {
      if (srv !== null) {
        try {
          await srv.close();
        } catch (closeErr) {
          hilog.warn(DOMAIN, TAG, 'close failed preview server: %{public}s', JSON.stringify(closeErr));
        }
      }
      const err = e as BusinessError;
      throw new Error(err && err.message ? err.message : 'preview server failed');
    }
  }

  private async stop(): Promise<void> {
    const srv = this.server;
    this.server = null;
    this.port = 0;
    this.siteRoot = '';
    this.currentProjectId = '';
    this.token = '';
    if (srv !== null) {
      try {
        await srv.close();
      } catch (e) {
        hilog.warn(DOMAIN, TAG, 'stop preview server: %{public}s', JSON.stringify(e));
      }
    }
  }

  private makeToken(): string {
    return util.generateRandomUUID(false).replace(/-/g, '');
  }

  private handleConnection(conn: socket.TCPSocketConnection): void {
    let raw: string = '';
    let handled: boolean = false;
    conn.on('message', (info: socket.SocketMessageInfo) => {
      if (handled) {
        return;
      }
      try {
        raw += new util.TextDecoder().decodeToString(new Uint8Array(info.message));
      } catch (e) {
        this.sendError(conn, 400, 'Bad Request');
        handled = true;
        return;
      }
      if (raw.indexOf('\r\n\r\n') < 0) {
        return;
      }
      handled = true;
      this.handleRequest(conn, raw).catch((err: BusinessError) => {
        hilog.error(DOMAIN, TAG, 'handle preview request failed: %{public}s', JSON.stringify(err));
        this.sendError(conn, 500, 'Internal Server Error');
      });
    });
    conn.on('error', (err: BusinessError) => {
      hilog.warn(DOMAIN, TAG, 'preview connection error: %{public}s', JSON.stringify(err));
    });
  }

  private async handleRequest(conn: socket.TCPSocketConnection, raw: string): Promise<void> {
    const headerEnd = raw.indexOf('\r\n\r\n');
    const head = raw.substring(0, headerEnd);
    const lines = head.split('\r\n');
    const first = lines.length > 0 ? lines[0] : '';
    const parts = first.split(' ');
    const method = parts.length > 0 ? parts[0] : 'GET';
    const target = parts.length > 1 ? parts[1] : '/';
    if (method !== 'GET' && method !== 'HEAD') {
      await this.sendError(conn, 405, 'Method Not Allowed');
      return;
    }

    if (target.startsWith(AUTH_PREFIX)) {
      const rest = target.substring(AUTH_PREFIX.length);
      const q = rest.indexOf('?');
      const gotToken = q >= 0 ? rest.substring(0, q) : rest;
      if (gotToken !== this.token) {
        await this.sendError(conn, 403, 'Forbidden');
        return;
      }
      const query = q >= 0 ? rest.substring(q + 1) : '';
      let rel = this.cleanRel(this.queryParam(query, 'path'));
      if (rel.length === 0) {
        rel = 'index.html';
      }
      const location = '/' + this.encodePath(rel);
      const header = 'HTTP/1.1 302 Found\r\n' +
        'Location: ' + location + '\r\n' +
        'Set-Cookie: ' + COOKIE_NAME + '=' + this.token + '; Path=/; HttpOnly; SameSite=Lax\r\n' +
        'Cache-Control: no-store\r\n' +
        'Content-Length: 0\r\n' +
        'Connection: close\r\n\r\n';
      await this.sendText(conn, header);
      await this.closeConnection(conn);
      return;
    }

    if (!this.isAuthorized(lines)) {
      await this.sendError(conn, 403, 'Forbidden');
      return;
    }

    let pathPart = target;
    const q = pathPart.indexOf('?');
    if (q >= 0) {
      pathPart = pathPart.substring(0, q);
    }
    const h = pathPart.indexOf('#');
    if (h >= 0) {
      pathPart = pathPart.substring(0, h);
    }
    let rel = this.cleanRel(pathPart);
    if (rel.length === 0) {
      rel = 'index.html';
    }
    let filePath = this.siteRoot + '/' + rel;
    if (!fs.accessSync(filePath)) {
      await this.sendError(conn, 404, 'Not Found');
      return;
    }
    let stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      filePath = filePath.replace(/\/+$/, '') + '/index.html';
      if (!fs.accessSync(filePath)) {
        await this.sendError(conn, 404, 'Not Found');
        return;
      }
      stat = fs.statSync(filePath);
    }
    if (!stat.isFile()) {
      await this.sendError(conn, 404, 'Not Found');
      return;
    }
    const size: number = stat.size;
    const header = 'HTTP/1.1 200 OK\r\n' +
      'Content-Type: ' + this.mimeFor(filePath) + '\r\n' +
      'Content-Length: ' + size.toString() + '\r\n' +
      'Cache-Control: no-store\r\n' +
      'Connection: close\r\n\r\n';
    await this.sendText(conn, header);
    if (method === 'HEAD') {
      await this.closeConnection(conn);
      return;
    }
    try {
      const buf: ArrayBuffer = this.readFile(filePath, size);
      if (buf.byteLength > 0) {
        await conn.send({ data: buf });
      }
    } catch (e) {
      hilog.error(DOMAIN, TAG, 'read preview file failed: %{public}s', JSON.stringify(e));
    }
    await this.closeConnection(conn);
  }

  private isAuthorized(lines: string[]): boolean {
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line.toLowerCase().startsWith('cookie:')) {
        const cookies = line.substring(7).split(';');
        for (let j = 0; j < cookies.length; j++) {
          if (cookies[j].trim() === COOKIE_NAME + '=' + this.token) {
            return true;
          }
        }
      }
    }
    return false;
  }

  private readFile(path: string, size: number): ArrayBuffer {
    const file = fs.openSync(path, fs.OpenMode.READ_ONLY);
    try {
      const buf = new ArrayBuffer(size);
      const n = fs.readSync(file.fd, buf, { offset: 0, length: size });
      return n === size ? buf : buf.slice(0, n);
    } finally {
      fs.closeSync(file);
    }
  }

  private async sendError(conn: socket.TCPSocketConnection, code: number, message: string): Promise<void> {
    const body: Uint8Array = new util.TextEncoder().encodeInto(message);
    const header = 'HTTP/1.1 ' + code.toString() + ' ' + message + '\r\n' +
      'Content-Type: text/plain; charset=utf-8\r\n' +
      'Content-Length: ' + body.byteLength.toString() + '\r\n' +
      'Cache-Control: no-store\r\n' +
      'Connection: close\r\n\r\n';
    await this.sendText(conn, header);
    if (body.byteLength > 0) {
      await conn.send({ data: body.buffer as ArrayBuffer });
    }
    await this.closeConnection(conn);
  }

  private async sendText(conn: socket.TCPSocketConnection, text: string): Promise<void> {
    const bytes = new util.TextEncoder().encodeInto(text);
    await conn.send({ data: bytes.buffer as ArrayBuffer });
  }

  private async closeConnection(conn: socket.TCPSocketConnection): Promise<void> {
    try {
      await conn.close();
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'close preview connection: %{public}s', JSON.stringify(e));
    }
  }

  private cleanRel(raw: string): string {
    let rel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    const q = rel.indexOf('?');
    if (q >= 0) {
      rel = rel.substring(0, q);
    }
    const h = rel.indexOf('#');
    if (h >= 0) {
      rel = rel.substring(0, h);
    }
    try {
      rel = decodeURIComponent(rel);
    } catch (e) {
      // Keep the raw value when decoding fails.
    }
    const pieces = rel.split('/');
    const kept: string[] = [];
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (p.length === 0 || p === '.') {
        continue;
      }
      if (p === '..') {
        return '';
      }
      kept.push(p);
    }
    return kept.join('/');
  }

  private encodePath(rel: string): string {
    const pieces = rel.split('/');
    const encoded: string[] = [];
    for (let i = 0; i < pieces.length; i++) {
      encoded.push(encodeURIComponent(pieces[i]));
    }
    return encoded.join('/');
  }

  private queryParam(query: string, key: string): string {
    const entries = query.split('&');
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const eq = e.indexOf('=');
      const name = eq >= 0 ? e.substring(0, eq) : e;
      if (name === key) {
        try {
          return decodeURIComponent(eq >= 0 ? e.substring(eq + 1) : '');
        } catch (err) {
          return '';
        }
      }
    }
    return '';
  }

  private mimeFor(path: string): string {
    const lower = path.toLowerCase();
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      return 'text/html; charset=utf-8';
    }
    if (lower.endsWith('.css')) {
      return 'text/css; charset=utf-8';
    }
    if (lower.endsWith('.js') || lower.endsWith('.mjs')) {
      return 'text/javascript; charset=utf-8';
    }
    if (lower.endsWith('.json')) {
      return 'application/json; charset=utf-8';
    }
    if (lower.endsWith('.svg')) {
      return 'image/svg+xml';
    }
    if (lower.endsWith('.png')) {
      return 'image/png';
    }
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
      return 'image/jpeg';
    }
    if (lower.endsWith('.gif')) {
      return 'image/gif';
    }
    if (lower.endsWith('.webp')) {
      return 'image/webp';
    }
    if (lower.endsWith('.ico')) {
      return 'image/x-icon';
    }
    if (lower.endsWith('.woff')) {
      return 'font/woff';
    }
    if (lower.endsWith('.woff2')) {
      return 'font/woff2';
    }
    if (lower.endsWith('.ttf')) {
      return 'font/ttf';
    }
    if (lower.endsWith('.otf')) {
      return 'font/otf';
    }
    if (lower.endsWith('.txt')) {
      return 'text/plain; charset=utf-8';
    }
    return 'application/octet-stream';
  }
}
