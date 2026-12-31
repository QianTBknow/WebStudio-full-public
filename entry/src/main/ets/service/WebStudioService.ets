import { common, bundleManager, ConfigurationConstant } from '@kit.AbilityKit';
import { display, window } from '@kit.ArkUI';
import { util } from '@kit.ArkTS';
import { fileIo as fs, picker, fileShare, fileUri } from '@kit.CoreFileKit';
import { zlib, BusinessError, pasteboard, deviceInfo } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ApiResult, ProjectMeta, FsEntry, AppInfo, BridgeParams, DeviceProfile, AppSettingsInfo } from '../common/Protocol';
import {
  workspaceRootOf, findSiteDir, outputRootOf, publicBaseDir,
  loadExternalProjects, saveExternalProjects, findExternalProject, ExternalProjectRecord
} from './SitePaths';
import { STUDIO_TEMPLATES, TemplateInfo, findStudioTemplate } from '../templates/TemplateCatalog';
import { ProjectVault } from './ProjectVault';
import {
  SnapshotSummary, SnapshotDiffResult, RestoreSummary
} from './SnapshotCore';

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

class AssetImportResult {
  path: string = '';
  name: string = '';
  bytes: number = 0;
}

interface IconModeStore {
  mode?: string;
}

class AppIconInfo {
  mode: string = 'glass_color';
  systemDark: boolean = false;
  resolved: string = 'glass_color';
  state: string = 'idle';
  message: string = '';
}

export class WebStudioService {
  private static instance: WebStudioService = new WebStudioService();
  private ctx: common.UIAbilityContext | null = null;
  private projectsRoot: string = '';
  private cacheRoot: string = '';
  private tasks: Map<string, ZipTask> = new Map<string, ZipTask>();
  private foldAngles: number[] = [];
  private iconMode: string = 'glass_color';
  private systemDark: boolean = false;
  private iconState: string = 'idle';
  private iconError: string = '';
  private iconApplySeq: number = 0;
  private iconAppliedTarget: string = '';
  private iconPendingTarget: string = '';
  private vault: ProjectVault | null = null;

  static getInstance(): WebStudioService {
    return WebStudioService.instance;
  }

  /** 供原生 ArkUI（模板中心等）直接调用的模板创建入口，不经过 Web 桥接。 */
  createFromTemplate(name: string, templateId: string): ProjectMeta {
    const p: BridgeParams = { name: name, template: templateId };
    return this.createProjectFromTemplate(p);
  }

  private requireVault(): ProjectVault {
    if (this.vault === null) {
      throw new Error('原生版本快照服务尚未初始化');
    }
    return this.vault;
  }

  // 原生项目版本快照（ArkTS）：供原生 SnapshotCenter 与 Web 桥接共同使用。
  listSnapshots(projectId: string): SnapshotSummary[] {
    return this.requireVault().list(projectId);
  }

  createSnapshot(projectId: string, projectName: string, note: string): SnapshotSummary {
    const summary = this.requireVault().create(projectId, projectName, note);
    this.touch(projectId);
    return summary;
  }

  diffSnapshot(projectId: string, snapshotId: string): SnapshotDiffResult {
    return this.requireVault().diff(projectId, snapshotId);
  }

  restoreProjectSnapshot(projectId: string, snapshotId: string): RestoreSummary {
    const result = this.requireVault().restore(projectId, snapshotId);
    this.touch(projectId);
    return result;
  }

  deleteSnapshot(projectId: string, snapshotId: string): void {
    this.requireVault().remove(projectId, snapshotId);
  }

  snapshotsRoot(): string {
    return this.requireCtx().filesDir + '/project-snapshots';
  }

  init(ctx: common.UIAbilityContext): void {
    this.ctx = ctx;
    this.vault = new ProjectVault(ctx.filesDir + '/project-snapshots',
      (id: string): string => this.siteDir(id));
    this.projectsRoot = ctx.filesDir + '/projects';
    this.cacheRoot = ctx.cacheDir;
    this.ensureDir(this.cacheRoot);
    try {
      this.ensureDir(workspaceRootOf(ctx));
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'ensure workspace failed');
    }
    hilog.info(DOMAIN, TAG, 'service init, workspace=%{public}s', workspaceRootOf(ctx));
    this.initIconPreference(ctx);
    this.activateExternalPermissions();
    this.migrateLegacyProjects();
    this.normalizeSiteNames();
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
      case 'template.list':
        return STUDIO_TEMPLATES;
      case 'template.create':
        return this.createProjectFromTemplate(p);
      case 'snapshot.list':
        return this.listSnapshots(this.requireId(p));
      case 'snapshot.create':
        return this.createSnapshot(this.requireId(p), p.name !== undefined ? p.name : '',
          p.note !== undefined ? p.note : '');
      case 'snapshot.diff':
        return this.diffSnapshot(this.requireId(p), p.snapshotId !== undefined ? p.snapshotId : '');
      case 'snapshot.restore':
        return this.restoreProjectSnapshot(this.requireId(p), p.snapshotId !== undefined ? p.snapshotId : '');
      case 'snapshot.remove':
        this.deleteSnapshot(this.requireId(p), p.snapshotId !== undefined ? p.snapshotId : '');
        return this.listSnapshots(this.requireId(p));
      case 'project.delete':
        this.deleteProject(this.requireId(p));
        return this.appInfo();
      case 'project.rename':
        return this.renameProject(p);
      case 'project.openFolderStart':
        return this.startOpenFolder();
      case 'sync.baseLoad':
        return this.loadSyncBaseline(p);
      case 'sync.baseSave':
        return this.saveSyncBaseline(p);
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
      case 'image.importStart':
        return this.startImportImage(p);
      case 'zip.selftestStart':
        return this.startSelftest(p);
      case 'zip.poll':
        return this.pollTask(p);
      case 'settings.get':
        return this.getSettingsInfo();
      case 'settings.set':
        return this.updateSettings(p);
      case 'folder.pickStart':
        return this.startFolderPick(p);
      case 'clipboard.write':
        return this.clipboardWrite(p);
      case 'clipboard.read':
        return this.clipboardRead();
      case 'theme.set':
        this.applySystemBars(p.theme !== undefined ? p.theme : 'dark');
        return this.appInfo();
      case 'icon.get':
        return this.iconInfo();
      case 'icon.set':
        return this.setIconMode(p.iconMode);
      case 'app.exit':
        this.exitApp();
        return this.appInfo();
      default:
        throw new Error('unknown method: ' + method);
    }
  }

  // ---------------- clipboard ----------------

  private exitApp(): void {
    try {
      this.requireCtx().terminateSelf().catch((err: BusinessError) => {
        hilog.error(DOMAIN, TAG, 'app.exit failed: %{public}s', JSON.stringify(err));
      });
    } catch (e) {
      const err = e as BusinessError;
      hilog.error(DOMAIN, TAG, 'app.exit unavailable: %{public}s', err && err.message ? err.message : JSON.stringify(e));
    }
  }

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

  // ---------------- app icon ----------------

  /** 应用图标可选项：与 AppScope/app.json5 的 alternateIcons.name 一一对应。 */
  private isValidIconMode(mode: string): boolean {
    return mode === 'follow' || mode === 'matte' || mode === 'glass' || mode === 'light' ||
      mode === 'ceramic' || mode === 'glass_color';
  }

  private iconPrefFile(): string {
    return this.requireCtx().filesDir + '/icon-mode.json';
  }

  private loadIconMode(): string {
    try {
      const f = this.iconPrefFile();
      if (fs.accessSync(f)) {
        const raw = JSON.parse(fs.readTextSync(f)) as IconModeStore;
        if (raw.mode !== undefined && this.isValidIconMode(raw.mode)) {
          return raw.mode;
        }
      }
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'read icon preference failed');
    }
    return 'glass_color';
  }

  private saveIconMode(): void {
    try {
      const data: IconModeStore = { mode: this.iconMode };
      this.writeText(this.iconPrefFile(), JSON.stringify(data));
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'save icon preference failed');
    }
  }

  private initIconPreference(ctx: common.UIAbilityContext): void {
    this.iconMode = this.loadIconMode();
    this.systemDark = ctx.config.colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK;
    this.applyIconPreference();
  }

  /** 跟随系统深浅色：浅色用 03_light，深色用 05_glass_color。 */
  private resolvedIconMode(): string {
    if (this.iconMode === 'follow') {
      return this.systemDark ? 'glass_color' : 'light';
    }
    return this.iconMode;
  }

  private applyIconPreference(): void {
    const target = this.resolvedIconMode();
    if ((this.iconState === 'pending' && this.iconPendingTarget === target) ||
      (this.iconState === 'applied' && this.iconAppliedTarget === target)) {
      return;
    }
    const seq = ++this.iconApplySeq;
    this.iconState = 'pending';
    this.iconPendingTarget = target;
    this.iconError = '';
    try {
      bundleManager.setAlternateIcon(target).then(() => {
        if (seq !== this.iconApplySeq) {
          return;
        }
        this.iconState = 'applied';
        this.iconAppliedTarget = target;
        this.iconPendingTarget = '';
        hilog.info(DOMAIN, TAG, 'app icon switched to %{public}s', target);
      }).catch((err: BusinessError) => {
        if (seq !== this.iconApplySeq) {
          return;
        }
        this.iconState = 'error';
        this.iconPendingTarget = '';
        this.iconError = err && err.message ? err.message : JSON.stringify(err);
        hilog.warn(DOMAIN, TAG, 'setAlternateIcon failed: %{public}s', this.iconError);
      });
    } catch (e) {
      const err = e as BusinessError;
      this.iconState = 'error';
      this.iconPendingTarget = '';
      this.iconError = err && err.message ? err.message : JSON.stringify(e);
      hilog.warn(DOMAIN, TAG, 'setAlternateIcon exception: %{public}s', this.iconError);
    }
  }

  /** 系统深浅色变化时由 EntryAbility 调用；只有「跟随系统」模式才切换图标。 */
  setSystemColorMode(colorMode: number): void {
    const dark = colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK;
    if (dark === this.systemDark) {
      return;
    }
    this.systemDark = dark;
    if (this.iconMode === 'follow') {
      this.applyIconPreference();
    }
  }

  private iconInfo(): AppIconInfo {
    const info = new AppIconInfo();
    info.mode = this.iconMode;
    info.systemDark = this.systemDark;
    info.resolved = this.resolvedIconMode();
    info.state = this.iconState;
    info.message = this.iconError;
    return info;
  }

  private setIconMode(mode: string | undefined): AppIconInfo {
    if (mode === undefined || !this.isValidIconMode(mode)) {
      throw new Error('unknown icon mode: ' + (mode !== undefined ? mode : ''));
    }
    this.iconMode = mode;
    this.saveIconMode();
    this.applyIconPreference();
    return this.iconInfo();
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
    version: '1.4.0',
      canPickFolder: canIUse('SystemCapability.FileManagement.UserFileService.FolderSelection')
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
    profile.productModelAlias = deviceInfo.sdkApiVersion >= 14 ? deviceInfo.productModelAlias : '';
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
    const names = fs.listFileSync(workspaceRootOf(this.requireCtx()));
    for (const name of names) {
      const dir = workspaceRootOf(this.requireCtx()) + '/' + name;
      try {
        const st = fs.statSync(dir);
        if (!st.isDirectory()) {
          continue;
        }
        const metaFile = dir + '/project.json';
        if (fs.accessSync(metaFile)) {
          const meta = JSON.parse(fs.readTextSync(metaFile)) as ProjectMeta;
          if (meta.id === undefined || meta.id.length === 0) {
            meta.id = name;
          }
          out.push(meta);
        }
      } catch (e) {
        hilog.warn(DOMAIN, TAG, 'skip broken project %{public}s', name);
      }
    }
    const ctx = this.requireCtx();
    for (const item of loadExternalProjects(ctx)) {
      if (item.id.length === 0 || item.uri.length === 0) {
        continue;
      }
      out.push(this.externalToMeta(item));
    }
    out.sort((a: ProjectMeta, b: ProjectMeta) => b.updatedAt - a.updatedAt);
    return out;
  }

  private createProject(p: BridgeParams): ProjectMeta {
    const requested = (p.name !== undefined && p.name.length > 0) ? p.name : '未命名项目';
    const id = 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1000).toString(36);
    // 站点名 = 文件夹名。重名时显示名也要带上唯一后缀，否则列表里几条项目看起来一模一样。
    const folder = this.uniqueFolderName(requested);
    const dir = workspaceRootOf(this.requireCtx()) + '/' + folder;
    this.ensureDir(dir);
    const now = Date.now();
    const meta: ProjectMeta = {
      id: id,
      name: folder,
      entry: 'index.html',
      createdAt: now,
      updatedAt: now
    };
    if (p.template !== undefined && p.template.length > 0) {
      meta.template = p.template;
    }
    this.writeText(dir + '/project.json', JSON.stringify(meta));
    return meta;
  }

  /** 原生模板中心：读取 rawfile 模板文件并一次性写入新项目；任一文件失败会清理半成品项目。 */
  private createProjectFromTemplate(p: BridgeParams): ProjectMeta {
    const templateId = (p.template !== undefined && p.template.length > 0) ? p.template : 'blank';
    const tpl: TemplateInfo | null = findStudioTemplate(templateId);
    if (tpl === null) {
      throw new Error('未知模板：' + templateId);
    }
    const meta: ProjectMeta = this.createProject(p);
    const dir = this.projectDir(meta.id);
    if (dir.length === 0) {
      throw new Error('无法定位新项目目录');
    }
    try {
      for (const rel of tpl.files) {
        const content = this.readRawText('webide/templates/' + templateId + '/' + rel);
        const target = dir + '/' + rel;
        const slash = target.lastIndexOf('/');
        this.ensureDir(target.substring(0, slash));
        this.writeText(target, content);
      }
      this.touch(meta.id);
      return meta;
    } catch (e) {
      // 模板文件缺失或写入失败时，不留下空项目文件夹。
      this.deleteProject(meta.id);
      throw e as Error;
    }
  }

  /** 读取打包资源中的 UTF-8 文本（模板、教学示例等均可复用）。 */
  private readRawText(rawPath: string): string {
    const bytes = this.requireCtx().resourceManager.getRawFileContentSync(rawPath);
    const decoder = util.TextDecoder.create('utf-8');
    return decoder.decodeToString(bytes);
  }

  private deleteProject(id: string): void {
    const ctx = this.requireCtx();
    // 删除项目/移除外部项目时一并清理本地同步基线，避免遗留已删除项目的文本副本。
    this.removeSyncBaseline(id);
    // 隐私一致性：删除项目或移除外部项目时一并清除原生版本快照副本。
    if (this.vault !== null) {
      this.vault.removeAll(id);
    }
    if (findExternalProject(ctx, id) !== null) {
      const kept: ExternalProjectRecord[] = [];
      for (const item of loadExternalProjects(ctx)) {
        if (item.id !== id) {
          kept.push(item);
        }
      }
      saveExternalProjects(ctx, kept);
      // 外部项目只从应用列表移除，绝不删除用户原文件夹。
      return;
    }
    const dir = this.projectDir(id);
    if (dir.length > 0) {
      this.rmrf(dir);
    }
  }

  private renameProject(p: BridgeParams): ProjectMeta {
    const id = this.requireId(p);
    const ctx = this.requireCtx();
    const ext = findExternalProject(ctx, id);
    if (ext !== null) {
      const list = loadExternalProjects(ctx);
      for (const item of list) {
        if (item.id === id) {
          if (p.name !== undefined && p.name.length > 0) {
            item.name = p.name;
          }
          item.updatedAt = Date.now();
          saveExternalProjects(ctx, list);
          return this.externalToMeta(item);
        }
      }
    }
    const meta = this.readMeta(id);
    if (p.name !== undefined && p.name.length > 0) {
      meta.name = p.name;
    }
    meta.updatedAt = Date.now();
    this.writeText(this.projectDir(id) + '/project.json', JSON.stringify(meta));
    return meta;
  }

  private readMeta(id: string): ProjectMeta {
    const ext = findExternalProject(this.requireCtx(), id);
    if (ext !== null) {
      return this.externalToMeta(ext);
    }
    const text = fs.readTextSync(this.projectDir(id) + '/project.json');
    const meta = JSON.parse(text) as ProjectMeta;
    meta.id = id;
    return meta;
  }

  private touch(id: string): void {
    try {
      const ctx = this.requireCtx();
      const ext = findExternalProject(ctx, id);
      if (ext !== null) {
        const list = loadExternalProjects(ctx);
        for (const item of list) {
          if (item.id === id) {
            item.updatedAt = Date.now();
          }
        }
        saveExternalProjects(ctx, list);
        return;
      }
      const meta = this.readMeta(id);
      meta.updatedAt = Date.now();
      this.writeText(this.projectDir(id) + '/project.json', JSON.stringify(meta));
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'touch project failed');
    }
  }

  // ---------------- external project folders ----------------

  private externalToMeta(item: ExternalProjectRecord): ProjectMeta {
    const meta: ProjectMeta = {
      id: item.id,
      name: item.name,
      entry: item.entry,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      external: true
    };
    return meta;
  }

  private isExternalId(id: string): boolean {
    return findExternalProject(this.requireCtx(), id) !== null;
  }

  /** 外部真实项目只跳过明显的缓存/依赖/VCS 目录，避免把整个 node_modules 扫进文件树。 */
  private shouldIgnoreExternalName(name: string): boolean {
    return name === '.git' || name === '.svn' || name === '.hg' || name === 'node_modules' ||
      name === 'oh_modules' || name === '.hvigor' || name === '.idea' || name === '.cache' ||
      name === '.next' || name === '.nuxt' || name === 'coverage' || name === '__MACOSX' ||
      name === '.DS_Store' || name === 'dist' || name === 'build';
  }

  /** 在真实项目里找可预览的 HTML 入口：优先根目录/index.html，其次 src/public，再浅层搜索。 */
  private findExternalEntry(root: string): string {
    const preferred: string[] = [
      'index.html', 'index.htm', 'src/index.html', 'public/index.html'
    ];
    for (const rel of preferred) {
      try {
        if (fs.accessSync(root + '/' + rel) && !fs.statSync(root + '/' + rel).isDirectory()) {
          return rel;
        }
      } catch (e) {
        // try next
      }
    }
    let queue: string[] = [''];
    let fallback: string = '';
    let count: number = 0;
    for (let depth = 0; depth <= 2; depth++) {
      const next: string[] = [];
      for (const rel of queue) {
        const dir = rel.length > 0 ? root + '/' + rel : root;
        let names: string[] = [];
        try {
          names = fs.listFileSync(dir);
        } catch (e) {
          continue;
        }
        for (const name of names) {
          if (count > 6000) {
            return fallback;
          }
          if (this.shouldIgnoreExternalName(name) || name === 'project.json') {
            continue;
          }
          const childRel = rel.length > 0 ? rel + '/' + name : name;
          let isDir = false;
          try {
            isDir = fs.statSync(dir + '/' + name).isDirectory();
          } catch (e) {
            continue;
          }
          if (isDir) {
            if (depth < 2) {
              next.push(childRel);
            }
            continue;
          }
          count++;
          const lower = name.toLowerCase();
          if (lower === 'index.html' || lower === 'index.htm') {
            return childRel;
          }
          if (fallback.length === 0 && (lower.endsWith('.html') || lower.endsWith('.htm'))) {
            fallback = childRel;
          }
        }
      }
      queue = next;
    }
    return fallback;
  }

  private startOpenFolder(): string {
    if (!canIUse('SystemCapability.FileManagement.UserFileService.FolderSelection')) {
      throw new Error('当前设备的系统文件夹选择器不支持选择目录，请使用「导入 zip 项目」或「从手机文件打开」');
    }
    const task = new ZipTask();
    task.id = 'o' + Date.now().toString(36);
    this.tasks.set(task.id, task);
    this.pickOpenFolder(task);
    return task.id;
  }

  /** 通过系统文件夹选择器打开一个真实项目目录；只保存 URI 与访问授权，不复制、不改写 project.json。 */
  private async pickOpenFolder(task: ZipTask): Promise<void> {
    try {
      const ctx = this.requireCtx();
      const docPicker = new picker.DocumentViewPicker(ctx);
      const opt: picker.DocumentSelectOptions = {
        maxSelectNumber: 1,
        selectMode: picker.DocumentSelectMode.FOLDER
      };
      const uris: string[] = await docPicker.select(opt);
      if (uris === undefined || uris.length === 0) {
        task.state = 'error';
        task.message = '已取消';
        return;
      }
      let uri = uris[0];
      while (uri.endsWith('/')) {
        uri = uri.substring(0, uri.length - 1);
      }
      let fsPath = new fileUri.FileUri(uri).path;
      while (fsPath.length > 1 && fsPath.endsWith('/')) {
        fsPath = fsPath.substring(0, fsPath.length - 1);
      }
      hilog.info(DOMAIN, TAG, 'folder selected: mapped path length=%{public}d', fsPath.length);
      try {
        const policy: fileShare.PolicyInfo = {
          uri: uri,
          operationMode: fileShare.OperationMode.READ_MODE | fileShare.OperationMode.WRITE_MODE
        };
        await fileShare.persistPermission([policy]);
      } catch (e) {
        hilog.warn(DOMAIN, TAG, 'external folder persistPermission failed: %{public}s', JSON.stringify(e));
      }
      const records = loadExternalProjects(ctx);
      let existing: ExternalProjectRecord | null = null;
      for (const item of records) {
        if (item.uri === uri) {
          existing = item;
          break;
        }
      }
      if (existing !== null) {
        existing.updatedAt = Date.now();
        saveExternalProjects(ctx, records);
        task.state = 'done';
        task.data = this.externalToMeta(existing);
        return;
      }
      const entry = this.findExternalEntry(fsPath);
      if (entry.length === 0) {
        task.state = 'error';
        task.message = '该文件夹内没有找到 HTML 页面（当前支持打开静态网页项目）';
        return;
      }
      let folderName = this.uriDisplay(uri);
      if (folderName.length === 0) {
        folderName = '外部项目';
      }
      const now = Date.now();
      const record: ExternalProjectRecord = {
        id: 'x' + now.toString(36) + Math.floor(Math.random() * 1000).toString(36),
        name: folderName,
        uri: uri,
        entry: entry,
        createdAt: now,
        updatedAt: now
      };
      records.push(record);
      saveExternalProjects(ctx, records);
      task.state = 'done';
      task.data = this.externalToMeta(record);
      hilog.info(DOMAIN, TAG, 'opened external folder project %{public}s entry=%{public}s', record.name, entry);
    } catch (e) {
      const err = e as BusinessError;
      task.state = 'error';
      task.message = err && err.message ? err.message : '打开文件夹失败';
      hilog.error(DOMAIN, TAG, 'open folder project failed: %{public}s', JSON.stringify(e));
    }
  }

  /** 应用重启后重新激活用户此前通过文件夹选择器持久化的目录授权。 */
  private async activateExternalPermissions(): Promise<void> {
    try {
      const ctx = this.requireCtx();
      const policies: fileShare.PolicyInfo[] = [];
      for (const item of loadExternalProjects(ctx)) {
        if (item.uri.length > 0) {
          policies.push({
            uri: item.uri,
            operationMode: fileShare.OperationMode.READ_MODE | fileShare.OperationMode.WRITE_MODE
          });
        }
      }
      if (policies.length > 0) {
        await fileShare.activatePermission(policies);
        hilog.info(DOMAIN, TAG, 'external permissions activated count=%{public}d', policies.length);
      }
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'activate external permissions failed: %{public}s', JSON.stringify(e));
    }
  }

  // ---------------- offline patch sync baseline ----------------

  private syncBaselinePath(id: string): string {
    const safe = id.replace(/[^a-zA-Z0-9_-]/g, '_');
    return this.requireCtx().filesDir + '/sync-baselines/' + safe + '.json';
  }

  /** 读取项目的离线补丁同步基线（不存在返回空串），与项目文件分开存，不污染项目目录。 */
  private loadSyncBaseline(p: BridgeParams): string {
    const id = this.requireId(p);
    try {
      const file = this.syncBaselinePath(id);
      if (!fs.accessSync(file)) {
        return '';
      }
      return fs.readTextSync(file);
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'load sync baseline failed: %{public}s', JSON.stringify(e));
      return '';
    }
  }

  /** 保存离线同步基线 JSON；writeText 走原子保存，避免基线只写一半。 */
  private saveSyncBaseline(p: BridgeParams): string {
    const id = this.requireId(p);
    const file = this.syncBaselinePath(id);
    this.ensureDir(this.requireCtx().filesDir + '/sync-baselines');
    this.writeText(file, p.content !== undefined ? p.content : '');
    return 'ok';
  }

  private removeSyncBaseline(id: string): void {
    try {
      const file = this.syncBaselinePath(id);
      if (fs.accessSync(file)) {
        fs.unlinkSync(file);
      }
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'remove sync baseline failed: %{public}s', JSON.stringify(e));
    }
  }

  // ---------------- files ----------------

  private siteDir(id: string): string {
    return this.projectDir(id);
  }

  private tree(id: string): FsEntry[] {
    const out: FsEntry[] = [];
    this.walk(this.siteDir(id), '', out, this.isExternalId(id));
    out.sort((a: FsEntry, b: FsEntry) => {
      if (a.isDir !== b.isDir) {
        return a.isDir ? -1 : 1;
      }
      return a.path.localeCompare(b.path);
    });
    return out;
  }

  private walk(dir: string, base: string, out: FsEntry[], external: boolean = false): void {
    let names: string[] = [];
    if (out.length > 6000) {
      return;
    }
    try {
      names = fs.listFileSync(dir);
    } catch (e) {
      return;
    }
    for (const name of names) {
      if (external && this.shouldIgnoreExternalName(name)) {
        continue;
      }
      if (name.startsWith('.ws-save-')) {
        continue;
      }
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
          this.walk(full, rel, out, external);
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
    this.exportZip(id, task, p.toOutput === true);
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

  private startImportImage(p: BridgeParams): string {
    const task = new ZipTask();
    task.id = 'i' + Date.now().toString(36);
    this.tasks.set(task.id, task);
    this.importImage(p, task);
    return task.id;
  }

  /**
   * 可视化编辑「换图片」：通过系统文件选择器选一张本地图片，
   * 复制到当前项目的 assets/ 目录，返回可直接写进 img src 的相对路径。
   * 不申请额外权限、不访问网络。
   */
  private async importImage(p: BridgeParams, task: ZipTask): Promise<void> {
    try {
      const projectId = this.requireId(p);
      const dir = this.siteDir(projectId);
      if (dir.length === 0) {
        throw new Error('项目目录不存在');
      }
      const docPicker = new picker.DocumentViewPicker(this.requireCtx());
      const selectOpt: picker.DocumentSelectOptions = {
        maxSelectNumber: 1,
        fileSuffixFilters: ['图片 (.png, .jpg, .jpeg, .webp, .gif, .bmp, .svg)|.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg']
      };
      const uris: string[] = await docPicker.select(selectOpt);
      if (uris === undefined || uris.length === 0) {
        task.state = 'error';
        task.message = '已取消选择图片';
        return;
      }
      const raw = uris[0].split('/');
      const rawName = raw[raw.length - 1];
      let name = rawName !== undefined ? decodeURIComponent(rawName) : '';
      if (name.length === 0) {
        throw new Error('无法读取所选图片的文件名');
      }
      const lower = name.toLowerCase();
      const allowed: string[] = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg'];
      let isImage = false;
      for (const ext of allowed) {
        if (lower.endsWith(ext)) {
          isImage = true;
          break;
        }
      }
      if (!isImage) {
        throw new Error('请选择 png / jpg / webp / gif / bmp / svg 图片文件');
      }
      // 去掉控制字符和路径分隔符，只保留一个安全的文件名。
      let safe = '';
      for (let i = 0; i < name.length; i++) {
        const ch = name.charAt(i);
        const code = name.charCodeAt(i);
        const bad = ch === '/' || ch === '\\' || ch === ':' || ch === '*' || ch === '?' || ch === '"' ||
          ch === '<' || ch === '>' || ch === '|' || code < 32;
        safe += bad ? '_' : ch;
      }
      const dot = safe.lastIndexOf('.');
      let stem = dot > 0 ? safe.substring(0, dot) : safe;
      const ext = dot > 0 ? safe.substring(dot) : '.png';
      if (stem.length === 0) {
        stem = 'image';
      }
      const assetsDir = dir + '/assets';
      this.ensureDir(assetsDir);
      let finalName = stem + ext;
      let k = 2;
      while (fs.accessSync(assetsDir + '/' + finalName)) {
        finalName = stem + '-' + k.toString() + ext;
        k++;
      }
      const target = assetsDir + '/' + finalName;
      const sourceFile = fs.openSync(uris[0], fs.OpenMode.READ_ONLY);
      try {
        fs.copyFileSync(sourceFile.fd, target);
      } finally {
        fs.closeSync(sourceFile);
      }
      this.touch(projectId);
      const result = new AssetImportResult();
      result.path = 'assets/' + finalName;
      result.name = finalName;
      result.bytes = fs.statSync(target).size;
      task.data = result;
      task.state = 'done';
    } catch (e) {
      const err = e as BusinessError;
      task.state = 'error';
      task.message = err && err.message ? err.message : '选择图片失败，请重试';
    }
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
      this.writeText(this.projectDir(meta.id) + '/project.json', JSON.stringify(meta));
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

  private async exportZip(id: string, task: ZipTask, toOutput: boolean): Promise<void> {
    try {
      const meta = this.readMeta(id);
      const zipPath = this.cacheRoot + '/export_' + Date.now().toString(36) + '.zip';
      const zipOpt: zlib.Options = {} as zlib.Options;
      await zlib.compressFile(this.siteDir(id), zipPath, zipOpt);
      hilog.info(DOMAIN, TAG, 'zip compressed %{public}s', zipPath);
      if (toOutput) {
        const outDir = outputRootOf(this.requireCtx());
        this.ensureDir(outDir);
        const safeName = this.sanitizeFolderName(meta.name);
        let target = outDir + '/' + safeName + '.zip';
        let k = 2;
        while (fs.accessSync(target)) {
          target = outDir + '/' + safeName + '-' + k + '.zip';
          k += 1;
        }
        const directDest = fs.openSync(target, fs.OpenMode.WRITE_ONLY | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
        fs.copyFileSync(zipPath, directDest.fd);
        fs.closeSync(directDest);
        fs.unlinkSync(zipPath);
        task.state = 'done';
        task.message = target;
        return;
      }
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
      this.ensureDir(workspaceRootOf(this.requireCtx()));
      const folder = this.uniqueFolderName(name);
      const siteDir = workspaceRootOf(this.requireCtx()) + '/' + folder;
      fs.renameSync(rootDir, siteDir);
      meta.name = folder;
      if (!fs.accessSync(siteDir + '/index.html')) {
        const list = fs.listFileSync(siteDir);
        for (const item of list) {
          if (item.endsWith('.html')) {
            meta.entry = item;
            break;
          }
        }
      }
      this.writeText(siteDir + '/project.json', JSON.stringify(meta));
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

  // ---------------- 工作区 / 站点目录 ----------------

  private workspaceRoot(): string {
    return workspaceRootOf(this.requireCtx());
  }

  private sanitizeFolderName(name: string): string {
    let s = (name !== undefined && name !== null) ? name.trim() : '';
    s = s.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ');
    if (s.length === 0) {
      s = 'site';
    }
    return s;
  }

  private uniqueFolderName(name: string): string {
    const base = this.sanitizeFolderName(name);
    const root = this.workspaceRoot();
    let candidate = base;
    let i = 2;
    while (fs.accessSync(root + '/' + candidate)) {
      candidate = base + '-' + i;
      i += 1;
    }
    return candidate;
  }

  /** 老版本重名项目（文件夹 xxx-2 但显示名还叫 xxx）统一回「站点名=文件夹名」，让列表里能区分。 */
  private normalizeSiteNames(): void {
    try {
      const root = workspaceRootOf(this.requireCtx());
      const names = fs.listFileSync(root);
      for (const name of names) {
        try {
          const dir = root + '/' + name;
          if (!fs.statSync(dir).isDirectory()) {
            continue;
          }
          const mf = dir + '/project.json';
          if (!fs.accessSync(mf)) {
            continue;
          }
          const meta = JSON.parse(fs.readTextSync(mf)) as ProjectMeta;
          if (meta.name !== name) {
            meta.name = name;
            this.writeText(mf, JSON.stringify(meta));
          }
        } catch (e) {
          // 跳过读不了的项目
        }
      }
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'normalize site names failed');
    }
  }

  private projectDir(id: string): string {
    return findSiteDir(this.requireCtx(), id);
  }

  private copyDir(src: string, dst: string): void {
    this.ensureDir(dst);
    const names = fs.listFileSync(src);
    for (const n of names) {
      const s = src + '/' + n;
      const d = dst + '/' + n;
      try {
        if (fs.statSync(s).isDirectory()) {
          this.copyDir(s, d);
        } else {
          const f = fs.openSync(s, fs.OpenMode.READ_ONLY);
          fs.copyFileSync(f.fd, d);
          fs.closeSync(f);
        }
      } catch (e) {
        hilog.warn(DOMAIN, TAG, 'copy file failed');
      }
    }
  }

  private migrateSandboxWorkspace(): void {
    try {
      const ctx = this.requireCtx();
      const oldWs = ctx.filesDir + '/workspace';
      const newWs = this.workspaceRoot();
      if (oldWs === newWs || !fs.accessSync(oldWs)) {
        return;
      }
      this.ensureDir(newWs);
      const names = fs.listFileSync(oldWs);
      for (const n of names) {
        try {
          const dest = newWs + '/' + n;
          if (fs.accessSync(dest)) {
            continue;
          }
          this.copyDir(oldWs + '/' + n, dest);
          this.rmrf(oldWs + '/' + n);
        } catch (e) {
          hilog.warn(DOMAIN, TAG, 'migrate sandbox ws item failed');
        }
      }
      hilog.info(DOMAIN, TAG, 'migrated sandbox workspace to %{public}s', newWs);
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'migrate sandbox workspace failed');
    }
  }

  private migrateLegacyProjects(): void {
    const ctx = this.requireCtx();
    this.migrateSandboxWorkspace();
    const legacy = ctx.filesDir + '/projects';
    try {
      if (!fs.accessSync(legacy)) {
        return;
      }
      const names = fs.listFileSync(legacy);
      for (const id of names) {
        try {
          const dir = legacy + '/' + id;
          if (!fs.statSync(dir).isDirectory()) {
            continue;
          }
          const metaFile = dir + '/project.json';
          if (!fs.accessSync(metaFile)) {
            continue;
          }
          const meta = JSON.parse(fs.readTextSync(metaFile)) as ProjectMeta;
          const folder = this.uniqueFolderName(meta.name !== undefined ? meta.name : id);
          const dest = this.workspaceRoot() + '/' + folder;
          this.ensureDir(this.workspaceRoot());
          fs.renameSync(dir + '/site', dest);
          const newMeta: ProjectMeta = {
            id: id,
            name: meta.name !== undefined ? meta.name : id,
            entry: meta.entry !== undefined ? meta.entry : 'index.html',
            createdAt: meta.createdAt !== undefined ? meta.createdAt : Date.now(),
            updatedAt: meta.updatedAt !== undefined ? meta.updatedAt : Date.now()
          };
          this.writeText(dest + '/project.json', JSON.stringify(newMeta));
          this.rmrf(dir);
          hilog.info(DOMAIN, TAG, 'migrated legacy project %{public}s', id);
        } catch (e) {
          hilog.warn(DOMAIN, TAG, 'migrate legacy project failed: %{public}s', id);
        }
      }
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'migrate legacy projects failed');
    }
  }

  // ---------------- 设置 / 文件夹 ----------------

  private settingsFile(): string {
    return this.requireCtx().filesDir + '/settings.json';
  }

  private defaultWorkspaceDir(): string {
    return publicBaseDir(this.requireCtx());
  }

  private defaultOutputDir(): string {
    return this.requireCtx().filesDir + '/output';
  }

  private uriDisplay(uri: string): string {
    const clean = uri.endsWith('/') ? uri.substring(0, uri.length - 1) : uri;
    const slash = clean.lastIndexOf('/');
    const last = slash >= 0 ? clean.substring(slash + 1) : clean;
    try {
      return decodeURIComponent(last);
    } catch (e) {
      return last;
    }
  }

  private loadStoredSettings(): AppSettingsInfo {
    const info: AppSettingsInfo = {
      workspaceUri: '',
      outputUri: '',
      workspacePath: '',
      outputPath: '',
      defaultWorkspacePath: this.defaultWorkspaceDir(),
      defaultOutputPath: this.defaultOutputDir()
    };
    try {
      const f = this.settingsFile();
      if (fs.accessSync(f)) {
        const raw = JSON.parse(fs.readTextSync(f)) as AppSettingsInfo;
        if (raw.workspaceUri !== undefined && raw.workspaceUri.length > 0) {
          info.workspaceUri = raw.workspaceUri;
        }
        if (raw.outputUri !== undefined && raw.outputUri.length > 0) {
          info.outputUri = raw.outputUri;
        }
      }
    } catch (e) {
      hilog.warn(DOMAIN, TAG, 'read settings failed');
    }
    return info;
  }

  private writeStoredSettings(info: AppSettingsInfo): void {
    this.writeText(this.settingsFile(), JSON.stringify(info));
  }

  private getSettingsInfo(): AppSettingsInfo {
    const info = this.loadStoredSettings();
    // 工作区固定为应用沙箱目录，忽略旧版本遗留的 workspaceUri；成品目录支持用系统选择器更改。
    info.workspaceUri = '';
    info.workspacePath = info.defaultWorkspacePath;
    info.outputPath = info.outputUri.length > 0 ? this.uriDisplay(info.outputUri) : info.defaultOutputPath;
    return info;
  }

  private updateSettings(p: BridgeParams): AppSettingsInfo {
    const info = this.loadStoredSettings();
    if (p.workspaceUri !== undefined) {
      info.workspaceUri = p.workspaceUri;
    }
    if (p.outputUri !== undefined) {
      info.outputUri = p.outputUri;
    }
    this.writeStoredSettings(info);
    return this.getSettingsInfo();
  }

  private startFolderPick(p: BridgeParams): string {
    const task = new ZipTask();
    task.id = 'd' + Date.now().toString(36);
    this.tasks.set(task.id, task);
    this.pickFolder(p, task);
    return task.id;
  }

  private async pickFolder(p: BridgeParams, task: ZipTask): Promise<void> {
    try {
      const docPicker = new picker.DocumentViewPicker(this.requireCtx());
      const opt: picker.DocumentSelectOptions = {
        maxSelectNumber: 1,
        selectMode: picker.DocumentSelectMode.FOLDER
      };
      const uris: string[] = await docPicker.select(opt);
      if (uris === undefined || uris.length === 0) {
        task.state = 'error';
        task.message = '已取消';
        return;
      }
      const uri = uris[0];
      try {
        const policy: fileShare.PolicyInfo = {
          uri: uri,
          operationMode: fileShare.OperationMode.READ_MODE | fileShare.OperationMode.WRITE_MODE
        };
        await fileShare.persistPermission([policy]);
      } catch (e) {
        hilog.warn(DOMAIN, TAG, 'persistPermission failed: %{public}s', JSON.stringify(e));
      }
      const info = this.loadStoredSettings();
      if (p.kind !== undefined && p.kind === 'output') {
        info.outputUri = uri;
      } else {
        info.workspaceUri = uri;
      }
      this.writeStoredSettings(info);
      task.state = 'done';
      task.data = this.getSettingsInfo() as Object;
    } catch (e) {
      const err = e as BusinessError;
      task.state = 'error';
      task.message = err && err.message ? err.message : '选择文件夹失败';
    }
  }

  // ---------------- helpers ----------------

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
    const slash = path.lastIndexOf('/');
    const dirPart = slash >= 0 ? path.substring(0, slash + 1) : '';
    const baseName = slash >= 0 ? path.substring(slash + 1) : path;
    const tempPath = dirPart + '.ws-save-' + Date.now().toString(36) +
      Math.floor(Math.random() * 1000000).toString(36) + '-' + baseName;
    let tempFile: fs.File | null = null;
    try {
      // 原子保存：先写同目录临时文件并落盘，再 rename 覆盖目标，避免直接 TRUNC 造成半截文件。
      tempFile = fs.openSync(tempPath, fs.OpenMode.WRITE_ONLY | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
      fs.writeSync(tempFile.fd, content);
      try {
        fs.fsyncSync(tempFile.fd);
      } catch (e) {
        // 某些文件系统不支持 fsync；仍继续 rename，异常由后续 rename/fallback 保底。
      }
      fs.closeSync(tempFile);
      tempFile = null;
      fs.renameSync(tempPath, path);
      return;
    } catch (e) {
      if (tempFile !== null) {
        try {
          fs.closeSync(tempFile);
        } catch (closeErr) {
          // ignore close failure
        }
      }
      try {
        if (fs.accessSync(tempPath)) {
          fs.unlinkSync(tempPath);
        }
      } catch (cleanupErr) {
        // ignore cleanup failure
      }
      hilog.warn(DOMAIN, TAG, 'atomic write fallback: %{public}s', JSON.stringify(e));
    }
    // 兼容不支持同目录 rename 的路径/文件系统：退回原来的直接写入，保证功能仍可用。
    const file = fs.openSync(path, fs.OpenMode.WRITE_ONLY | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
    try {
      fs.writeSync(file.fd, content);
      try {
        fs.fsyncSync(file.fd);
      } catch (e) {
        // ignore fsync failure
      }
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
