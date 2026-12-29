import { common } from '@kit.AbilityKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { findSiteDir } from './SitePaths';

const DOMAIN: number = 0x0003;
const TAG: string = 'WebStudioScheme';
const SCHEME_PREFIX: string = 'app://site/';

/**
 * 本地虚拟站点：把 app://site/<projectId>/<path> 映射到应用沙箱里的项目文件，
 * 把 app://site/ide/<path> 映射到打包在 rawfile 里的 IDE 内核。
 *
 * 这样 HTML 里的相对路径、ES Module、图片、字体都能像正常网站一样加载。
 */
export class PreviewScheme {
  private ctx: common.UIAbilityContext | null = null;
  private projectsRoot: string = '';

  init(ctx: common.UIAbilityContext): void {
    this.ctx = ctx;
    this.projectsRoot = ctx.filesDir + '/projects';
  }

  handle(event: OnInterceptRequestEvent): WebResourceResponse | null {
    let url: string = '';
    try {
      url = event.request.getRequestUrl();
    } catch (e) {
      return null;
    }
    if (!url.startsWith(SCHEME_PREFIX)) {
      return null;
    }
    hilog.info(DOMAIN, TAG, 'serve %{public}s', url);

    let rest = url.substring(SCHEME_PREFIX.length);
    const qIndex = rest.indexOf('?');
    if (qIndex >= 0) {
      rest = rest.substring(0, qIndex);
    }
    const hashIndex = rest.indexOf('#');
    if (hashIndex >= 0) {
      rest = rest.substring(0, hashIndex);
    }
    if (rest.length === 0) {
      rest = 'ide/index.html';
    }
    if (rest.indexOf('..') >= 0) {
      return this.fail(403, 'forbidden');
    }
    try {
      if (rest === 'ide' || rest.startsWith('ide/')) {
        const inner = rest === 'ide' ? 'index.html' : rest.substring('ide/'.length);
        return this.serveRawfile(inner);
      }
      const slash = rest.indexOf('/');
      if (slash <= 0) {
        return this.fail(404, 'project not found');
      }
      const projectId = rest.substring(0, slash);
      let rel = rest.substring(slash + 1);
      if (rel.length === 0 || rel.endsWith('/')) {
        rel = rel + 'index.html';
      }
      const ctxRef = this.ctx;
      if (ctxRef === null) {
        return this.fail(500, 'service not initialized');
      }
      const siteDir = findSiteDir(ctxRef, projectId);
      if (siteDir.length === 0) {
        return this.fail(404, 'project not found: ' + projectId);
      }
      let full = siteDir + '/' + rel;
      if (!fs.accessSync(full)) {
        return this.fail(404, 'not found: ' + rel);
      }
      const st = fs.statSync(full);
      if (st.isDirectory()) {
        full = full + '/index.html';
        if (!fs.accessSync(full)) {
          return this.fail(404, 'not found: ' + rel);
        }
      }
      if (/\.html?$/i.test(full)) {
        return this.serveHtml(full, projectId);
      }
      return this.serveFile(full);
    } catch (e) {
      hilog.error(DOMAIN, TAG, 'serve %{public}s failed: %{public}s', url, JSON.stringify(e));
      return this.fail(500, 'internal error');
    }
  }

  private serveRawfile(path: string): WebResourceResponse {
    const ctx = this.ctx;
    if (ctx === null) {
      return this.fail(500, 'service not initialized');
    }
    try {
      const bytes: Uint8Array = ctx.resourceManager.getRawFileContentSync('webide/' + path);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      return this.ok(this.mimeOf(path), buffer);
    } catch (e) {
      return this.fail(404, 'rawfile not found: ' + path);
    }
  }

  private serveHtml(full: string, projectId: string): WebResourceResponse {
    let html = fs.readTextSync(full);
    // 浏览器预览（应用内/独立 WebView）直接打开 app:// 页面时，补一个 base，
    // 让页面里的 /assets、/css 这类根路径资源也能落在当前项目下。
    if (!/<base[\s/>]/i.test(html)) {
      const base = '<base href="app://site/' + projectId + '/">';
      const headTag = /<head[^>]*>/i.exec(html);
      if (headTag) {
        const at = headTag.index + headTag[0].length;
        html = html.slice(0, at) + base + html.slice(at);
      } else {
        const htmlTag = /<html[^>]*>/i.exec(html);
        if (htmlTag) {
          const at = htmlTag.index + htmlTag[0].length;
          html = html.slice(0, at) + '<head>' + base + '</head>' + html.slice(at);
        } else {
          html = base + html;
        }
      }
    }
    const res = new WebResourceResponse();
    res.setResponseCode(200);
    res.setResponseEncoding('UTF-8');
    res.setResponseMimeType('text/html');
    res.setResponseData(html);
    const headers: Header[] = [
      { headerKey: 'Cache-Control', headerValue: 'no-store' },
      { headerKey: 'Access-Control-Allow-Origin', headerValue: '*' }
    ];
    res.setResponseHeader(headers);
    return res;
  }

  private serveFile(full: string): WebResourceResponse {
    const file = fs.openSync(full, fs.OpenMode.READ_ONLY);
    try {
      const st = fs.statSync(file.fd);
      const buffer = new ArrayBuffer(st.size);
      if (st.size > 0) {
        fs.readSync(file.fd, buffer);
      }
      return this.ok(this.mimeOf(full), buffer);
    } finally {
      fs.closeSync(file);
    }
  }

  private ok(mime: string, data: ArrayBuffer): WebResourceResponse {
    const res = new WebResourceResponse();
    res.setResponseCode(200);
    res.setResponseEncoding('UTF-8');
    res.setResponseMimeType(mime);
    res.setResponseData(data);
    const headers: Header[] = [
      { headerKey: 'Cache-Control', headerValue: 'no-store' },
      { headerKey: 'Access-Control-Allow-Origin', headerValue: '*' }
    ];
    res.setResponseHeader(headers);
    return res;
  }

  private fail(code: number, message: string): WebResourceResponse {
    const res = new WebResourceResponse();
    res.setResponseCode(code);
    res.setResponseEncoding('UTF-8');
    res.setResponseMimeType('text/plain');
    res.setResponseData(message);
    return res;
  }

  private mimeOf(path: string): string {
    const lower = path.toLowerCase();
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      return 'text/html';
    }
    if (lower.endsWith('.css')) {
      return 'text/css';
    }
    if (lower.endsWith('.js') || lower.endsWith('.mjs')) {
      return 'text/javascript';
    }
    if (lower.endsWith('.json')) {
      return 'application/json';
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
    if (lower.endsWith('.mp4')) {
      return 'video/mp4';
    }
    if (lower.endsWith('.mp3')) {
      return 'audio/mpeg';
    }
    if (lower.endsWith('.wasm')) {
      return 'application/wasm';
    }
    return 'application/octet-stream';
  }
}