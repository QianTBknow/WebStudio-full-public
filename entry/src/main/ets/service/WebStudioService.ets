import { common } from '@kit.AbilityKit';
import { display, window } from '@kit.ArkUI';
import { fileIo as fs, picker } from '@kit.CoreFileKit';
import { zlib, BusinessError, pasteboard, deviceInfo } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ApiResult, ProjectMeta, FsEntry, AppInfo, BridgeParams, DeviceProfile } from '../common/Protocol';
import { LocalPreviewServer } from './LocalPreviewServer';

const DOMAIN: number = 0x0002;
const TAG: string = 'WebStudio';

/**
 * 原生能力服务：项目 / 文件系统 / 压缩包。
 *
 * 设计说明：ArkWeb 的异步桥接方法在返回 Promise<string> 时实测拿不到字符串
 * （JS 侧拿到的是 0），因此这里把主入口做成同步方法；压缩包这类必须异步的
 * 操作改成「启动任务 + 轮询」两步，避免依赖异步桥接的返回值。
 */
class ZipSelfTestResult {
  files: number = 0;
  ok: boolean = false;
}

class ZipTask {
  id: string = '';
  state: string = 'pending';
  message: string = '';
  data: Object | null = null;
}

export class WebStudioService {
  private static instance: WebStudioService = new WebStudioService();
  private ctx: common.UIAbilityContext | null = null;
  private projectsRoot: string = '';
  private cacheRoot: string = '';
  private tasks: Map<string, ZipTask> = new Map<string, ZipTask>();
  private localPreview: LocalPreviewServer | null = null;
  private foldAngles: number[] = [];

  static getInstance(): WebStudioService {
    return WebStudioService.instance;
  }

  init(ctx: common.UIAbilityContext): void {
    this.ctx = ctx;
    this.projectsRoot = ctx.filesDir + '/projects';
    this.cacheRoot = ctx.cacheDir;
    this.ensureDir(this.projectsRoot);
    this.ensureDir(this.cacheRoot);
    hilog.info(DOMAIN, TAG, 'service init, root=%{public}s', this.projectsRoot);
  }

  // ---------------- bridge entry ----------------

  call(method: string, paramsJson: string): string {
    const result = new ApiResult();
    try {
      const params: BridgeParams = (paramsJson !== undefined && paramsJson.length > 0)
        ? JSON.parse(paramsJson) as BridgeParams
        : {} as BridgeParams;
      result.data = this.dispatch(method, params);
      result.ok = true;
    } catch (e) {
      const err = e as BusinessError;
      result.ok = false;
      result.error = (err && err.message) ? err.message : JSON.stringify(e);
      hilog.error(DOMAIN, TAG, 'call %{public}s failed: %{public}s', method, result.error);
    }
    const out: string = JSON.stringify(result);
    hilog.info(DOMAIN, TAG, 'ret len=%{public}d head=%{public}s', out.length, out.substring(0, 36));
    return out;
  }

  private dispatch(method: string, p: BridgeParams): Object {
    switch (method) {
      case 'app.info':
        return this.appInfo();
      case 'device.profile':
        return this.deviceProfile();
      case 'project.list':
        return this.listProjects();
      case 'project.create':
        return this.createProject(p);
      case 'project.delete':
        this.deleteProject(this.requireId(p));
        return this.appInfo();
      case 'project.rename':
        return this.renameProject(p);
      case 'fs.tree':
        return this.tree(this.requireId(p));
      case 'fs.read':
        return this.readFile(p);
      case 'fs.write':
        this.writeFile(p);
        return this.appInfo();
      case 'fs.mkdir':
        this.mkdirEntry(p);
        return this.appInfo();
      case 'fs.remove':
        this.removeEntry(p);
        return this.appInfo();
      case 'fs.rename':
        this.renameEntry(p);
        return this.appInfo();
      case 'zip.exportStart':
        return this.startExport(p);
      case 'zip.importStart':
        return this.startImport(p);
      case 'file.importStart':
        return this.startImportFiles(p);
      case 'zip.selftestStart':
        return this.startSelftest(p);
      case 'zip.poll':
        return this.pollTask(p);
      case 'clipboard.write':
        return this.clipboardWrite(p);
      case 'clipboard.read':
        return this.clipboardRead();
      case 'theme.set':
        this.applySystemBars(p.theme !== undefined ? p.theme : 'dark');
        return this.appInfo();
      case 'browser.openSystem':
        this.openSystemBrowser(p);
        return this.appInfo();
      default:
        throw new Error('unknown method: ' + method);
    }
  }

  // ---------------- clipboard ----------------

  private clipboardWrite(p: BridgeParams): Object {
    const text = p.content !== undefined ? p.content : '';
    const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text);
    pasteboard.getSystemPasteboard().setDataSync(data);
    return this.appInfo();
  }

  private clipboardRead(): string {
    const data = pasteboard.getSystemPasteboard().getDataSync();
    const text = data.getPrimaryText();
    return text !== undefined ? text : '';
  }

  /** 让系统状态栏/导航栏颜色跟随 Web 的深色/浅色主题。 */
  private applySystemBars(theme: string): void {
    const dark = theme !== 'light';
    const ctx = this.ctx;
    if (ctx === null) {
      return;
    }
    window.getLastWindow(ctx).then((win: window.Window) => {
      const props: window.SystemBarProperties = {
        statusBarColor: dark ? '#FF0F1115' : '#FFF6F7F9',
        statusBarContentColor: dark ? '#FFE6E9EF' : '#FF1C2230',
        navigationBarColor: dark ? '#FF0F1115' : '#FFF6F7F9',
        navigationBarContentColor: dark ? '#FFE6E9EF' : '#FF1C2230'
      };
      win.setWindowSystemBarProperties(props).catch((err: BusinessError) => {
        hilog.error(DOMAIN, TAG, 'setWindowSystemBarProperties failed: %{public}s', JSON.stringify(err));
      });
      try {
        win.setWindowBackgroundColor(dark ? '#FF171A21' : '#FFFFFFFF');
      } catch (err) {
        hilog.error(DOMAIN, TAG, 'setWindowBackgroundColor failed: %{public}s', JSON.stringify(err));
      }
      win.setSpecificSystemBarEnabled('navigationIndicator', false, false).catch((err: BusinessError) => {
        hilog.error(DOMAIN, TAG, 'hide navigationIndicator failed: %{public}s', JSON.stringify(err));
      });
    }).catch((err: BusinessError) => {
      hilog.error(DOMAIN, TAG, 'getLastWindow failed: %{public}s', JSON.stringify(err));
    });
  }

  // ---------------- projects ----------------

  private appInfo(): AppInfo {
    const ctx = this.requireCtx();
    const info: AppInfo = {
      filesDir: ctx.filesDir,
      cacheDir: ctx.cacheDir,
      version: '1.0.0'
    };
    return info;
  }

  setFoldAngles(angles: number[]): void {
    this.foldAngles = angles;
  }

  /** 给 Web 侧的原始设备画像；机型/屏幕形态分类统一在 JS 中完成，便于维护和测试。 */
  deviceProfile(): DeviceProfile {
    const profile = new DeviceProfile();
    profile.deviceType = deviceInfo.deviceType;
    profile.marketName = deviceInfo.marketName;
    profile.productModel = deviceInfo.productModel;
    profile.productModelAlias = deviceInfo.productModelAlias;
    profile.foldAngles = this.foldAngles;
    try {
      profile.foldable = display.isFoldable();
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'display.isFoldable failed: %{public}s', JSON.stringify(err));
    }
    try {
      profile.foldStatus = display.getFoldStatus();
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'display.getFoldStatus failed: %{public}s', JSON.stringify(err));
    }
    try {
      profile.foldDisplayMode = display.getFoldDisplayMode();
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'display.getFoldDisplayMode failed: %{public}s', JSON.stringify(err));
    }
    try {
      const d: display.Display = display.getDefaultDisplaySync();
      profile.screenWidth = d.width;
      profile.screenHeight = d.height;
      profile.rotation = d.rotation;
      profile.density = d.densityPixels;
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'display.getDefaultDisplaySync failed: %{public}s', JSON.stringify(err));
    }
    if (profile.foldable) {
      try {
        const crease = display.getCurrentFoldCreaseRegion();
        let maxArea = 0;
        for (const rect of crease.creaseRects) {
          const area = rect.width * rect.height;
          if (area > maxArea) {
            maxArea = area;
            profile.creaseWidth = rect.width;
            profile.creaseHeight = rect.height;
          }
        }
      } catch (e) {
        const err = e as BusinessError;
        hilog.warn(DOMAIN, TAG, 'display.getCurrentFoldCreaseRegion failed: %{public}s', JSON.stringify(err));
      }
    }
    return profile;
  }

  private listProjects(): ProjectMeta[] {
    const out: ProjectMeta[] = [];
    const names = fs.listFileSync(this.projectsRoot);
    for (const name of names) {
      const dir = this.projectsRoot + '/' + name;
      try {
        const st = fs.statSync(dir);
        if (!st.isDirectory()) {
          continue;
        }
        const metaFile = dir + '/project.json';
        if (fs.accessSync(metaFile)) {
          const meta = JSON.parse(fs.readTextSync(metaFile)) as ProjectMeta;
          meta.id = name;
          out.push(meta);
        }
      } catch (e) {
        hilog.warn(DOMAIN, TAG, 'skip broken project %{public}s', name);
      }
    }
    out.sort((a: ProjectMeta, b: ProjectMeta) => b.updatedAt - a.updatedAt);
    return out;
  }

  private createProject(p: BridgeParams): ProjectMeta {
    const name = (p.name !== undefined && p.name.length > 0) ? p.name : '未命名项目';
    const id = 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1000).toString(36);
    const dir = this.projectsRoot + '/' + id;
    this.ensureDir(dir + '/site');
    const now = Date.now();
    const meta: ProjectMeta = {
      id: id,
      name: name,
      entry: 'index.html',
      createdAt: now,
      updatedAt: now
    };
    this.writeText(dir + '/project.json', JSON.stringify(meta));
    return meta;
  }

  private deleteProject(id: string): void {
    this.rmrf(this.projectsRoot + '/' + id);
  }

  private renameProject(p: BridgeParams): ProjectMeta {
    const id = this.requireId(p);
    const meta = this.readMeta(id);
    if (p.name !== undefined && p.name.length > 0) {
      meta.name = p.name;
    }
    meta.updatedAt = Date.now();
    this.writeText(this.projectsRoot + '/' + id + '/project.json', JSON.stringify(meta));
    return meta;
  }

  private readMeta(id: string): ProjectMeta {
    const text = fs.readTextSync(this.projectsRoot + '/' + id + '/project.json');
    const meta = JSON.parse(text) as ProjectMeta;
    meta.id = id;
    return meta;
  }

  private touch(id: string): void {
    try {
      const meta = this.readMeta(id);
      meta.updatedAt = Date.now();
      this.writeText(this.projectsRoot + '/' + id + '/project.json', JSON.stringify(meta));
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'touch project failed');
    }
  }

  // ---------------- files ----------------

  private siteDir(id: string): string {
    return this.projectsRoot + '/' + id + '/site';
  }

  private tree(id: string): FsEntry[] {
    const out: FsEntry[] = [];
    this.walk(this.siteDir(id), '', out);
    out.sort((a: FsEntry, b: FsEntry) => {
      if (a.isDir !== b.isDir) {
        return a.isDir ? -1 : 1;
      }
      return a.path.localeCompare(b.path);
    });
    return out;
  }

  private walk(dir: string, base: string, out: FsEntry[]): void {
    let names: string[] = [];
    try {
      names = fs.listFileSync(dir);
    } catch (e) {
      return;
    }
    for (const name of names) {
      const full = dir + '/' + name;
      const rel = base.length === 0 ? name : base + '/' + name;
      try {
        const st = fs.statSync(full);
        const entry: FsEntry = {
          path: rel,
          name: name,
          isDir: st.isDirectory(),
          size: st.size
        };
        out.push(entry);
        if (entry.isDir) {
          this.walk(full, rel, out);
        }
      } catch (e) {
        hilog.warn(DOMAIN, TAG, 'stat failed %{public}s', full);
      }
    }
  }

  private readFile(p: BridgeParams): string {
    const id = this.requireId(p);
    const rel = this.requireRel(p);
    const full = this.siteDir(id) + '/' + rel;
    if (rel === '' || rel.endsWith('/')) {
      throw new Error('not a file: ' + rel);
    }
    return fs.readTextSync(full);
  }

  private writeFile(p: BridgeParams): void {
    const id = this.requireId(p);
    const rel = this.requireRel(p);
    const full = this.siteDir(id) + '/' + rel;
    const parent = full.substring(0, full.lastIndexOf('/'));
    this.ensureDir(parent);
    this.writeText(full, p.content !== undefined ? p.content : '');
    this.touch(id);
  }

  private mkdirEntry(p: BridgeParams): void {
    const id = this.requireId(p);
    const rel = this.requireRel(p);
    this.ensureDir(this.siteDir(id) + '/' + rel);
    this.touch(id);
  }

  private removeEntry(p: BridgeParams): void {
    const id = this.requireId(p);
    const rel = this.requireRel(p);
    const full = this.siteDir(id) + '/' + rel;
    this.rmrf(full);
    this.touch(id);
  }

  private renameEntry(p: BridgeParams): void {
    const id = this.requireId(p);
    const from = this.requireRel(p, p.oldPath);
    const to = this.requireRel(p, p.newPath);
    const root = this.siteDir(id);
    const toParent = to.includes('/') ? root + '/' + to.substring(0, to.lastIndexOf('/')) : root;
    this.ensureDir(toParent);
    fs.renameSync(root + '/' + from, root + '/' + to);
    this.touch(id);
  }

  // ---------------- zip（异步任务 + 轮询） ----------------

  private startExport(p: BridgeParams): string {
    const id = this.requireId(p);
    const task = new ZipTask();
    task.id = 't' + Date.now().toString(36);
    this.tasks.set(task.id, task);
    this.exportZip(id, task);
    return task.id;
  }

  private startImport(p: BridgeParams): string {
    const task = new ZipTask();
    task.id = 'i' + Date.now().toString(36);
    this.tasks.set(task.id, task);
    this.importZip(p, task);
    return task.id;
  }

  /** 从系统文件管理器挑选 HTML/CSS/JS/图片，直接建成一个项目。 */
  private startImportFiles(p: BridgeParams): string {
    const task = new ZipTask();
    task.id = 'f' + Date.now().toString(36);
    this.tasks.set(task.id, task);
    this.importFiles(p, task);
    return task.id;
  }

  private async importFiles(p: BridgeParams, task: ZipTask): Promise<void> {
    try {
      const docPicker = new picker.DocumentViewPicker(this.requireCtx());
      const selectOpt: picker.DocumentSelectOptions = {
        maxSelectNumber: 20
      };
      const uris: string[] = await docPicker.select(selectOpt);
      if (uris === undefined || uris.length === 0) {
        task.state = 'error';
        task.message = '已取消';
        return;
      }
      let firstName = 'page.html';
      for (const uri of uris) {
        const parts = uri.split('/');
        const name = parts[parts.length - 1];
        if (name !== undefined && name.length > 0) {
          firstName = name;
          break;
        }
      }
      const createParams: BridgeParams = { name: '导入 ' + firstName, template: 'import' } as BridgeParams;
      const meta = this.createProject(createParams);
      const site = this.siteDir(meta.id);
      let entry = '';
      for (const uri of uris) {
        const parts = uri.split('/');
        const rawName = parts[parts.length - 1];
        if (rawName === undefined || rawName.length === 0) {
          continue;
        }
        const name = decodeURIComponent(rawName);
        const dest = site + '/' + name;
        const src = fs.openSync(uri, fs.OpenMode.READ_ONLY);
        fs.copyFileSync(src.fd, dest);
        fs.closeSync(src);
        if (entry.length === 0 && (name.endsWith('.html') || name.endsWith('.htm'))) {
          entry = name;
        }
      }
      if (entry.length === 0) {
        const list = fs.listFileSync(site);
        for (const item of list) {
          if (item.endsWith('.html')) {
            entry = item;
            break;
          }
        }
      }
      if (entry.length === 0) {
        this.writeText(site + '/index.html', '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>无标题文档</title>\n</head>\n\n<body>\n</body>\n</html>\n');
        entry = 'index.html';
      }
      meta.entry = entry;
      this.writeText(this.projectsRoot + '/' + meta.id + '/project.json', JSON.stringify(meta));
      task.state = 'done';
      task.data = meta;
    } catch (e) {
      const err = e as BusinessError;
      hilog.error(DOMAIN, TAG, 'import files failed: %{public}s', err && err.message ? err.message : JSON.stringify(e));
      task.state = 'error';
      task.message = err && err.message ? err.message : '导入失败';
    }
  }

  private startSelftest(p: BridgeParams): string {
    const task = new ZipTask();
    task.id = 's' + Date.now().toString(36);
    this.tasks.set(task.id, task);
    this.zipSelftest(this.requireId(p), task);
    return task.id;
  }

  /** 压缩 → 解压 → 比对文件数，验证 zip 链路（不经过系统文件选择器）。 */
  private async zipSelftest(id: string, task: ZipTask): Promise<void> {
    const stamp = Date.now().toString(36);
    const zipPath = this.cacheRoot + '/selftest_' + stamp + '.zip';
    const outDir = this.cacheRoot + '/selftest_' + stamp;
    try {
      const siteDir = this.siteDir(id);
      const before = this.countFiles(siteDir);
      const zipOpt: zlib.Options = {} as zlib.Options;
      await zlib.compressFile(siteDir, zipPath, zipOpt);
      this.ensureDir(outDir);
      await zlib.decompressFile(zipPath, outDir, zipOpt);
      const root = this.pickExtractRoot(outDir);
      const after = this.countFiles(root);
      task.state = 'done';
      const result = new ZipSelfTestResult();
      result.files = after;
      result.ok = before === after;
      task.data = result;
    } catch (e) {
      const err = e as BusinessError;
      task.state = 'error';
      task.message = err && err.message ? err.message : 'selftest failed';
    } finally {
      this.rmrf(zipPath);
      this.rmrf(outDir);
    }
  }

  private pickExtractRoot(dir: string): string {
    try {
      const children = fs.listFileSync(dir);
      if (children.length === 1) {
        const only = dir + '/' + children[0];
        if (fs.statSync(only).isDirectory()) {
          return only;
        }
      }
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'pickExtractRoot failed');
    }
    return dir;
  }

  private countFiles(dir: string): number {
    let total = 0;
    let names: string[] = [];
    try {
      names = fs.listFileSync(dir);
    } catch (e) {
      return 0;
    }
    for (const name of names) {
      const full = dir + '/' + name;
      try {
        if (fs.statSync(full).isDirectory()) {
          total += this.countFiles(full);
        } else {
          total += 1;
        }
      } catch (e) {
        hilog.warn(DOMAIN, TAG, 'countFiles stat failed');
      }
    }
    return total;
  }

  private pollTask(p: BridgeParams): Object {
    const id = p.projectId !== undefined ? p.projectId : '';
    const task = this.tasks.get(id);
    if (task === undefined) {
      throw new Error('task not found: ' + id);
    }
    return task;
  }

  private async exportZip(id: string, task: ZipTask): Promise<void> {
    try {
      const meta = this.readMeta(id);
      const zipPath = this.cacheRoot + '/export_' + Date.now().toString(36) + '.zip';
      const zipOpt: zlib.Options = {} as zlib.Options;
      await zlib.compressFile(this.siteDir(id), zipPath, zipOpt);
      hilog.info(DOMAIN, TAG, 'zip compressed %{public}s', zipPath);
      const docPicker = new picker.DocumentViewPicker(this.requireCtx());
      const saveOpt: picker.DocumentSaveOptions = {
        newFileNames: [meta.name + '.zip']
      };
      hilog.info(DOMAIN, TAG, 'picker save invoked');
      const uris: string[] = await docPicker.save(saveOpt);
      hilog.info(DOMAIN, TAG, 'picker save returned n=%{public}d', uris ? uris.length : -1);
      if (uris === undefined || uris.length === 0) {
        task.state = 'error';
        task.message = '已取消导出';
        return;
      }
      const dest = fs.openSync(uris[0], fs.OpenMode.WRITE_ONLY | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
      fs.copyFileSync(zipPath, dest.fd);
      fs.closeSync(dest);
      fs.unlinkSync(zipPath);
      task.state = 'done';
      task.message = uris[0];
    } catch (e) {
      const err = e as BusinessError;
      hilog.error(DOMAIN, TAG, 'export failed: %{public}s', err && err.message ? err.message : JSON.stringify(e));
      task.state = 'error';
      task.message = err && err.message ? err.message : '导出失败';
    }
  }

  private async importZip(p: BridgeParams, task: ZipTask): Promise<void> {
    try {
      const docPicker = new picker.DocumentViewPicker(this.requireCtx());
      const selectOpt: picker.DocumentSelectOptions = {
        maxSelectNumber: 1,
        fileSuffixFilters: ['压缩包|.zip']
      };
      const uris: string[] = await docPicker.select(selectOpt);
      if (uris === undefined || uris.length === 0) {
        task.state = 'error';
        task.message = '已取消导入';
        return;
      }
      const stamp = Date.now().toString(36);
      const zipPath = this.cacheRoot + '/import_' + stamp + '.zip';
      const src = fs.openSync(uris[0], fs.OpenMode.READ_ONLY);
      fs.copyFileSync(src.fd, zipPath);
      fs.closeSync(src);

      const extractDir = this.cacheRoot + '/extract_' + stamp;
      this.ensureDir(extractDir);
      const unzipOpt: zlib.Options = {} as zlib.Options;
      await zlib.decompressFile(zipPath, extractDir, unzipOpt);

      let rootDir = extractDir;
      const children = fs.listFileSync(extractDir);
      if (children.length === 1) {
        const only = extractDir + '/' + children[0];
        if (fs.statSync(only).isDirectory()) {
          rootDir = only;
        }
      }

      const name = p.name !== undefined && p.name.length > 0 ? p.name : ('导入项目 ' + stamp);
      const meta: ProjectMeta = {
        id: 'p' + Date.now().toString(36),
        name: name,
        entry: 'index.html',
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      this.ensureDir(this.projectsRoot + '/' + meta.id);
      const siteDir = this.siteDir(meta.id);
      this.rmrf(siteDir);
      fs.renameSync(rootDir, siteDir);
      if (!fs.accessSync(siteDir + '/index.html')) {
        const list = fs.listFileSync(siteDir);
        for (const item of list) {
          if (item.endsWith('.html')) {
            meta.entry = item;
            break;
          }
        }
      }
      this.writeText(this.projectsRoot + '/' + meta.id + '/project.json', JSON.stringify(meta));
      fs.unlinkSync(zipPath);
      this.rmrf(extractDir);
      task.state = 'done';
      task.data = meta;
    } catch (e) {
      const err = e as BusinessError;
      task.state = 'error';
      task.message = err && err.message ? err.message : '导入失败';
    }
  }

  // ---------------- helpers ----------------

  private openSystemBrowser(p: BridgeParams): void {
    const id = this.requireId(p);
    const rel = (p.path !== undefined && p.path.length > 0) ? this.requireRel(p) : 'index.html';
    if (this.localPreview === null) {
      this.localPreview = new LocalPreviewServer(this.requireCtx());
    }
    this.localPreview.openInSystemBrowser(id, rel).catch((err: BusinessError) => {
      hilog.error(DOMAIN, TAG, 'browser.openSystem failed: %{public}s', JSON.stringify(err));
    });
  }

  private requireCtx(): common.UIAbilityContext {
    if (this.ctx === null) {
      throw new Error('service not initialized');
    }
    return this.ctx;
  }

  private requireId(p: BridgeParams): string {
    if (p.projectId === undefined || p.projectId.length === 0) {
      throw new Error('projectId required');
    }
    return p.projectId;
  }

  private requireRel(p: BridgeParams, override?: string): string {
    const raw = override !== undefined ? override : (p.path !== undefined ? p.path : '');
    const parts = raw.split('/');
    const safe: string[] = [];
    for (const part of parts) {
      if (part.length === 0 || part === '.') {
        continue;
      }
      if (part === '..') {
        throw new Error('path traversal is not allowed');
      }
      safe.push(part);
    }
    if (safe.length === 0) {
      throw new Error('path required');
    }
    return safe.join('/');
  }

  private ensureDir(path: string): void {
    if (path.length === 0) {
      return;
    }
    try {
      if (!fs.accessSync(path)) {
        fs.mkdirSync(path, true);
      }
    } catch (e) {
      if (!fs.accessSync(path)) {
        throw e as Error;
      }
    }
  }

  private writeText(path: string, content: string): void {
    const file = fs.openSync(path, fs.OpenMode.WRITE_ONLY | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
    try {
      fs.writeSync(file.fd, content);
    } finally {
      fs.closeSync(file);
    }
  }

  private rmrf(path: string): void {
    try {
      if (!fs.accessSync(path)) {
        return;
      }
      const st = fs.statSync(path);
      if (st.isDirectory()) {
        const names = fs.listFileSync(path);
        for (const name of names) {
          this.rmrf(path + '/' + name);
        }
        fs.rmdirSync(path);
      } else {
        fs.unlinkSync(path);
      }
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'rmrf %{public}s failed: %{public}s', path, err.message);
    }
  }
}
