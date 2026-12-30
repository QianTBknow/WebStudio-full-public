import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { BusinessError, deviceInfo } from '@kit.BasicServicesKit';
import { display, KeyboardAvoidMode, window, uiMaterial, curves } from '@kit.ArkUI';
import { WebStudioService } from '../service/WebStudioService';
import { PreviewScheme } from '../service/PreviewScheme';
import { ProjectMeta } from '../common/Protocol';
import { TemplateCenter } from '../components/TemplateCenter';
import { SnapshotCenter } from '../components/SnapshotCenter';
import { RestoreSummary } from '../service/SnapshotCore';

const DOMAIN: number = 0x0001;
const TAG: string = 'WebStudio';

interface SnapshotOpenRequest {
  projectId?: string;
  projectName?: string;
}

/**
 * 暴露给 Web 内核的桥接对象：一个通用的 call(method, paramsJson)，
 * 避免每加一个能力都要改一遍 methodList。
 */
class StudioBridge {
  private service: WebStudioService = WebStudioService.getInstance();

  call(method: string, params: string): string {
    return this.service.call(method, params);
  }
}

@Entry
@Component
struct Index {
  controller: webview.WebviewController = new webview.WebviewController();
  private scheme: PreviewScheme = new PreviewScheme();
  private bridge: StudioBridge = new StudioBridge();
  private mainWindow: window.Window | null = null;
  private keyboardCallback: ((height: number) => void) | null = null;
  private foldStatusCallback: ((status: display.FoldStatus) => void) | null = null;
  private foldDisplayModeCallback: ((mode: display.FoldDisplayMode) => void) | null = null;
  private foldAngleCallback: ((angles: number[]) => void) | null = null;
  private keyboardHeightVp: number = 0;
  @State loaded: boolean = false;
  @State modeBarVisible: boolean = false;
  @State modeBarX: number = 0;
  @State modeBarY: number = 0;
  @State modeBarW: number = 0;
  @State modeBarH: number = 0;
  @State modeIndex: number = 1;
  @State modeWeights: number[] = [1, 1, 1];
  @State modeFontSize: number = 12;
  @State shortcutBarVisible: boolean = false;
  @State shortcutBarX: number = 0;
  @State shortcutBarY: number = 0;
  @State shortcutBarW: number = 0;
  @State shortcutBarH: number = 0;
  @State shortcutLabels: string[] = [];
  @State shortcutTabIds: string[] = [];
  @State shortcutTabLabels: string[] = [];
  @State shortcutActiveTab: string = '';
  @State themeDark: boolean = true;
  @State showTemplateCenter: boolean = false;
  @State showSnapshotCenter: boolean = false;
  @State snapshotProjectId: string = '';
  @State snapshotProjectName: string = '';
  @State splashVisible: boolean = true;
  @State webMounted: boolean = false;
  @State splashOverlayOpacity: number = 1;
  @State splashGlowOpacity: number = 0;
  @State splashGlowScale: number = 0.72;
  @State splashTileOpacity: number = 0;
  @State splashTileScale: number = 0.80;
  @State splashBottomOpacity: number = 0;
  @State splashBottomY: number = 28;
  @State splashBottomScale: number = 0.72;
  @State splashBottomRotate: number = 8;
  @State splashMidOpacity: number = 0;
  @State splashMidX: number = 24;
  @State splashMidY: number = 8;
  @State splashMidScale: number = 0.78;
  @State splashMidRotate: number = -8;
  @State splashTopOpacity: number = 0;
  @State splashTopY: number = -24;
  @State splashTopX: number = -8;
  @State splashTopScale: number = 0.80;
  @State splashTopRotate: number = 6;
  @State splashPagesOpacity: number = 1;
  @State splashRealOpacity: number = 0;
  @State splashTitleOpacity: number = 0;
  @State splashTitleY: number = 10;
  private splashTimers: number[] = [];
  private splashStartedAt: number = 0;
  private splashDismissScheduled: boolean = false;
  private splashDismissing: boolean = false;
  @State useNativeMaterial: boolean = false;
  private modeMaterial: uiMaterial.ImmersiveMaterial | null = null;

  aboutToAppear(): void {
    const ctx = getContext(this) as common.UIAbilityContext;
    WebStudioService.getInstance().init(ctx);
    this.scheme.init(ctx);
    try {
      // 系统键盘弹出时不压缩/上移页面，让键盘覆盖在页面上方（类似游戏悬浮键盘的观感）
      this.getUIContext().setKeyboardAvoidMode(KeyboardAvoidMode.NONE);
    } catch (e) {
      const err = e as BusinessError;
      hilog.error(DOMAIN, TAG, 'setKeyboardAvoidMode failed: %{public}s', JSON.stringify(err));
    }
    try {
      webview.WebviewController.customizeSchemes([
        { schemeName: 'app', isSupportCORS: true, isSupportFetch: true, isStandard: true }
      ]);
    } catch (e) {
      const err = e as BusinessError;
      hilog.error(DOMAIN, TAG, 'customizeSchemes failed: %{public}s', JSON.stringify(err));
    }
    this.setupKeyboardListener(ctx);
    this.setupDisplayListeners();
    this.initModeMaterial();
    this.scheduleSplashAnimation();
  }

  /**
   * 沉浸光感（uiMaterial / Toggle.systemMaterial）从 API 26 才提供。
   * 该 API 在兼容的旧系统中不存在，不能放进字段初始化器，否则应用启动即崩溃；
   * 老系统自动走普通实色按钮回退，保持代码/拆分/实时视图切换可用。
   */
  private initModeMaterial(): void {
    if (deviceInfo.sdkApiVersion < 26) {
      this.useNativeMaterial = false;
      hilog.info(DOMAIN, TAG, 'uiMaterial skipped: device API %{public}d < 26', deviceInfo.sdkApiVersion);
      return;
    }
    try {
      const materialInfo = uiMaterial.getMaterialInfo();
      const supported = uiMaterial.isImmersiveMaterialSupported();
      hilog.info(DOMAIN, TAG, 'uiMaterial state=%{public}d supported=%{public}s',
        materialInfo.state, supported.toString());
      if (supported) {
        this.modeMaterial = new uiMaterial.ImmersiveMaterial({
          style: uiMaterial.ImmersiveStyle.THIN,
          interactive: true,
          lightEffect: {}
        });
        this.useNativeMaterial = true;
      }
    } catch (e) {
      const err = e as BusinessError;
      this.useNativeMaterial = false;
      this.modeMaterial = null;
      hilog.warn(DOMAIN, TAG, 'uiMaterial info failed: %{public}s', JSON.stringify(err));
    }
  }

  aboutToDisappear(): void {
    this.clearSplashTimers();
    if (this.mainWindow !== null && this.keyboardCallback !== null) {
      try {
        this.mainWindow.off('keyboardHeightChange', this.keyboardCallback);
      } catch (e) {
        const err = e as BusinessError;
        hilog.warn(DOMAIN, TAG, 'off keyboardHeightChange failed: %{public}s', JSON.stringify(err));
      }
    }
    if (this.foldStatusCallback !== null) {
      try {
        display.off('foldStatusChange', this.foldStatusCallback);
      } catch (e) {
        const err = e as BusinessError;
        hilog.warn(DOMAIN, TAG, 'off foldStatusChange failed: %{public}s', JSON.stringify(err));
      }
      this.foldStatusCallback = null;
    }
    if (this.foldDisplayModeCallback !== null) {
      try {
        display.off('foldDisplayModeChange', this.foldDisplayModeCallback);
      } catch (e) {
        const err = e as BusinessError;
        hilog.warn(DOMAIN, TAG, 'off foldDisplayModeChange failed: %{public}s', JSON.stringify(err));
      }
      this.foldDisplayModeCallback = null;
    }
    if (this.foldAngleCallback !== null) {
      try {
        display.off('foldAngleChange', this.foldAngleCallback);
      } catch (e) {
        const err = e as BusinessError;
        hilog.warn(DOMAIN, TAG, 'off foldAngleChange failed: %{public}s', JSON.stringify(err));
      }
      this.foldAngleCallback = null;
    }
  }

  private setupDisplayListeners(): void {
    try {
      const statusCb: (status: display.FoldStatus) => void = (status: display.FoldStatus) => {
        hilog.info(DOMAIN, TAG, 'foldStatusChange: %{public}d', status);
        if (status === display.FoldStatus.FOLD_STATUS_FOLDED ||
          status === display.FoldStatus.FOLD_STATUS_EXPANDED) {
          // 完全展开/合上都清掉旧角度，避免残留的 178° 左右读数让界面卡在半折叠。
          WebStudioService.getInstance().setFoldAngles([]);
        }
        this.pushDeviceProfile();
      };
      const modeCb: (mode: display.FoldDisplayMode) => void = (mode: display.FoldDisplayMode) => {
        hilog.info(DOMAIN, TAG, 'foldDisplayModeChange: %{public}d', mode);
        this.pushDeviceProfile();
      };
      const angleCb: (angles: number[]) => void = (angles: number[]) => {
        hilog.info(DOMAIN, TAG, 'foldAngleChange: %{public}s', JSON.stringify(angles));
        WebStudioService.getInstance().setFoldAngles(angles);
        this.pushDeviceProfile();
      };
      display.on('foldStatusChange', statusCb);
      display.on('foldDisplayModeChange', modeCb);
      display.on('foldAngleChange', angleCb);
      this.foldStatusCallback = statusCb;
      this.foldDisplayModeCallback = modeCb;
      this.foldAngleCallback = angleCb;
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'setup display listeners failed: %{public}s', JSON.stringify(err));
    }
  }

  private pushDeviceProfile(): void {
    try {
      const profile = WebStudioService.getInstance().deviceProfile();
      const script = 'window.__wsApplyDeviceProfile && window.__wsApplyDeviceProfile(' +
        JSON.stringify(profile) + ')';
      this.controller.runJavaScript(script).catch((err: BusinessError) => {
        hilog.warn(DOMAIN, TAG, 'pushDeviceProfile failed: %{public}s', JSON.stringify(err));
      });
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'pushDeviceProfile failed: %{public}s', JSON.stringify(err));
    }
  }

  private setupKeyboardListener(ctx: common.UIAbilityContext): void {
    window.getLastWindow(ctx).then((win: window.Window) => {
      this.mainWindow = win;
      const cb: (height: number) => void = (height: number) => {
        try {
          this.keyboardHeightVp = Math.max(0, this.getUIContext().px2vp(height));
          hilog.info(DOMAIN, TAG, 'keyboard height px=%{public}d vp=%{public}s', height, this.keyboardHeightVp.toString());
          this.pushKeyboardHeight();
        } catch (e) {
          const err = e as BusinessError;
          hilog.warn(DOMAIN, TAG, 'keyboardHeightChange failed: %{public}s', JSON.stringify(err));
        }
      };
      this.keyboardCallback = cb;
      win.on('keyboardHeightChange', cb);
    }).catch((err: BusinessError) => {
      hilog.error(DOMAIN, TAG, 'getLastWindow for keyboard failed: %{public}s', JSON.stringify(err));
    });
  }

  private applyModeBarMessage(msg: string): void {
    const parts = msg.split('|');
    if (parts.length < 7 || parts[1] !== '1') {
      this.modeBarVisible = false;
      return;
    }
    this.modeBarX = parseInt(parts[2], 10);
    this.modeBarY = parseInt(parts[3], 10);
    this.modeBarW = parseInt(parts[4], 10);
    this.modeBarH = parseInt(parts[5], 10);
    const mode = parts[6];
    this.modeIndex = mode === 'code' ? 0 : (mode === 'design' ? 2 : 1);
    if (parts.length >= 10) {
      // Web 按实际文字长度给出的三个按钮宽度，原生按同比例分配，避免“实时视图”被挤成两行。
      const w0 = parseInt(parts[7], 10);
      const w1 = parseInt(parts[8], 10);
      const w2 = parseInt(parts[9], 10);
      this.modeWeights = [w0 > 0 ? w0 : 1, w1 > 0 ? w1 : 1, w2 > 0 ? w2 : 1];
    }
    if (parts.length >= 11) {
      const fs = parseFloat(parts[10]);
      if (fs > 0) {
        this.modeFontSize = Math.max(8, Math.min(20, fs));
      }
    }
    this.modeBarVisible = this.modeBarW > 0 && this.modeBarH > 0;
  }

  private applyShortcutBarMessage(msg: string): void {
    const parts = msg.split('|');
    if (parts.length < 2 || parts[1] !== '1') {
      this.shortcutBarVisible = false;
      return;
    }
    if (parts.length < 6) {
      this.shortcutBarVisible = false;
      return;
    }
    const labels: string[] = [];
    for (let i = 6; i < parts.length; i++) {
      if (parts[i].length > 0) {
        labels.push(parts[i]);
      }
    }
    if (labels.length === 0) {
      this.shortcutBarVisible = false;
      return;
    }
    this.shortcutBarX = parseInt(parts[2], 10);
    this.shortcutBarY = parseInt(parts[3], 10);
    this.shortcutBarW = parseInt(parts[4], 10);
    this.shortcutBarH = parseInt(parts[5], 10);
    this.shortcutLabels = labels;
    this.shortcutBarVisible = this.shortcutBarW > 0 && this.shortcutBarH > 0;
  }

  private applyThemeMessage(msg: string): void {
    const parts = msg.split('|');
    if (parts.length >= 2) {
      this.themeDark = parts[1] === '1';
    }
  }

  private shortcutCapsuleBackground(): string {
    // 与 Web 代码浮窗的 --code-glass-bg 保持一致：深色用深灰毛玻璃，浅色用稍深的浅灰。
    return this.themeDark ? 'rgba(14, 16, 21, 0.78)' : 'rgba(214, 219, 226, 0.94)';
  }

  private shortcutCapsuleBorder(): string {
    return this.themeDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(28, 34, 48, 0.16)';
  }

  private applyInsertTabsMessage(msg: string): void {
    const parts = msg.split('|');
    if (parts.length < 3 || parts[1] === '0') {
      this.shortcutTabIds = [];
      this.shortcutTabLabels = [];
      this.shortcutActiveTab = '';
      return;
    }
    this.shortcutActiveTab = parts[1];
    const ids: string[] = [];
    const labels: string[] = [];
    for (let i = 2; i + 1 < parts.length; i += 2) {
      ids.push(parts[i]);
      labels.push(parts[i + 1]);
    }
    this.shortcutTabIds = ids;
    this.shortcutTabLabels = labels;
  }

  private insertShortcut(label: string): void {
    try {
      const script = 'window.__wsInsertShortcut && window.__wsInsertShortcut(' + JSON.stringify(label) + ')';
      this.controller.runJavaScript(script).catch((err: BusinessError) => {
        hilog.warn(DOMAIN, TAG, 'insertShortcut failed: %{public}s', JSON.stringify(err));
      });
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'insertShortcut failed: %{public}s', JSON.stringify(err));
    }
  }

  private selectInsertTab(id: string): void {
    try {
      const script = 'window.__wsInsertTab && window.__wsInsertTab(' + JSON.stringify(id) + ')';
      this.controller.runJavaScript(script).catch((err: BusinessError) => {
        hilog.warn(DOMAIN, TAG, 'selectInsertTab failed: %{public}s', JSON.stringify(err));
      });
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'selectInsertTab failed: %{public}s', JSON.stringify(err));
    }
  }

  private switchMode(index: number): void {
    this.modeIndex = index;
    const mode = index === 0 ? 'code' : (index === 2 ? 'design' : 'split');
    try {
      const script = "window.__wsSetModeFromNative && window.__wsSetModeFromNative('" + mode + "')";
      this.controller.runJavaScript(script).catch((err: BusinessError) => {
        hilog.warn(DOMAIN, TAG, 'switchMode failed: %{public}s', JSON.stringify(err));
      });
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'switchMode failed: %{public}s', JSON.stringify(err));
    }
  }

  private pushKeyboardHeight(): void {
    if (!this.loaded) {
      return;
    }
    try {
      const script = 'window.__wsSetKeyboardHeight && window.__wsSetKeyboardHeight(' + this.keyboardHeightVp.toString() + ')';
      this.controller.runJavaScript(script).catch((err: BusinessError) => {
        hilog.warn(DOMAIN, TAG, 'pushKeyboardHeight failed: %{public}s', JSON.stringify(err));
      });
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'pushKeyboardHeight failed: %{public}s', JSON.stringify(err));
    }
  }

  onPageShow(): void {
    try {
      this.getUIContext().setKeyboardAvoidMode(KeyboardAvoidMode.NONE);
    } catch (e) {
      const err = e as BusinessError;
      hilog.error(DOMAIN, TAG, 'onPageShow setKeyboardAvoidMode failed: %{public}s', JSON.stringify(err));
    }
  }

  /** 冷启动动效：圆角黑色图标先浮现，三张玻璃页面依次弹入，再交叉淡入真实图标与品牌文字。 */
  private scheduleSplashAnimation(): void {
    this.splashStartedAt = Date.now();
    this.splashTimers.push(setTimeout(() => {
      if (!this.splashVisible) {
        return;
      }
      this.getUIContext().animateTo({ duration: 640, curve: curves.springMotion(0.58, 0.76) }, () => {
        this.splashGlowOpacity = 0.80;
        this.splashGlowScale = 1;
        this.splashTileOpacity = 1;
        this.splashTileScale = 1;
      });
    }, 70));
    this.splashTimers.push(setTimeout(() => {
      if (!this.splashVisible) {
        return;
      }
      this.getUIContext().animateTo({ duration: 760, curve: curves.springMotion(0.52, 0.66) }, () => {
        this.splashBottomOpacity = 1;
        this.splashBottomY = 0;
        this.splashBottomScale = 1;
        this.splashBottomRotate = 0;
      });
    }, 210));
    this.splashTimers.push(setTimeout(() => {
      if (!this.splashVisible) {
        return;
      }
      this.getUIContext().animateTo({ duration: 760, curve: curves.springMotion(0.54, 0.66) }, () => {
        this.splashMidOpacity = 1;
        this.splashMidX = 0;
        this.splashMidY = 0;
        this.splashMidScale = 1;
        this.splashMidRotate = 0;
      });
    }, 315));
    this.splashTimers.push(setTimeout(() => {
      if (!this.splashVisible) {
        return;
      }
      this.getUIContext().animateTo({ duration: 760, curve: curves.springMotion(0.56, 0.64) }, () => {
        this.splashTopOpacity = 1;
        this.splashTopX = 0;
        this.splashTopY = 0;
        this.splashTopScale = 1;
        this.splashTopRotate = 0;
      });
    }, 420));
    this.splashTimers.push(setTimeout(() => {
      if (!this.splashVisible) {
        return;
      }
      this.getUIContext().animateTo({ duration: 520, curve: curves.springMotion(0.50, 0.80) }, () => {
        this.splashTitleOpacity = 1;
        this.splashTitleY = 0;
      });
    }, 780));
    this.splashTimers.push(setTimeout(() => {
      if (!this.splashVisible) {
        return;
      }
      // 动画收束后与真实图标无缝交叉淡化，避免合成页面的高光与最终图标有细微差异。
      this.getUIContext().animateTo({ duration: 360, curve: 'ease-in-out' }, () => {
        this.splashRealOpacity = 1;
        this.splashPagesOpacity = 0;
      });
    }, 1260));
    // 先让 ArkUI 首帧完整播放无 WebView 的启动动效；随后才创建 WebView，
    // 避免 WebView 首次初始化阻塞主线程把动画吞掉。
    this.splashTimers.push(setTimeout(() => {
      if (this.splashVisible) {
        this.webMounted = true;
      }
    }, 1360));
  }

  private scheduleSplashDismiss(): void {
    if (!this.splashVisible || this.splashDismissScheduled) {
      return;
    }
    this.splashDismissScheduled = true;
    const elapsed = this.splashStartedAt > 0 ? Date.now() - this.splashStartedAt : 0;
    const remaining = Math.max(0, 1700 - elapsed);
    this.splashTimers.push(setTimeout(() => {
      this.dismissSplash();
    }, remaining));
  }

  private dismissSplash(): void {
    if (!this.splashVisible || this.splashDismissing) {
      return;
    }
    this.splashDismissing = true;
    try {
      this.getUIContext().animateTo({ duration: 380, curve: 'ease-out' }, () => {
        this.splashOverlayOpacity = 0;
      });
    } catch (e) {
      this.splashOverlayOpacity = 0;
    }
    this.splashTimers.push(setTimeout(() => {
      this.splashVisible = false;
    }, 390));
  }

  private clearSplashTimers(): void {
    for (const id of this.splashTimers) {
      clearTimeout(id);
    }
    this.splashTimers = [];
  }

  /** 原生模板中心创建成功：关闭原生层，通知 Web 内核刷新项目列表并打开新项目。 */
  private onNativeTemplateCreated(project: ProjectMeta): void {
    this.showTemplateCenter = false;
    try {
      const script = 'window.__wsOnNativeProjectCreated && window.__wsOnNativeProjectCreated(' +
        JSON.stringify(project) + ')';
      this.controller.runJavaScript(script).catch((err: BusinessError) => {
        hilog.warn(DOMAIN, TAG, 'onNativeTemplateCreated failed: %{public}s', JSON.stringify(err));
      });
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'onNativeTemplateCreated failed: %{public}s', JSON.stringify(err));
    }
  }

  private openSnapshotFromMessage(message: string): void {
    try {
      const json = message.substring(message.indexOf('|') + 1);
      const request = JSON.parse(json) as SnapshotOpenRequest;
      if (request.projectId === undefined || request.projectId.length === 0) {
        return;
      }
      this.snapshotProjectId = request.projectId;
      this.snapshotProjectName = request.projectName !== undefined ? request.projectName : '未命名项目';
      this.showSnapshotCenter = true;
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'openSnapshotCenter parse failed: %{public}s', JSON.stringify(err));
    }
  }

  private onNativeSnapshotRestored(summary: RestoreSummary): void {
    try {
      const payload = '{"projectId":' + JSON.stringify(this.snapshotProjectId) +
        ',"restoredFiles":' + summary.restoredFiles.toString() +
        ',"removedFiles":' + summary.removedFiles.toString() +
        ',"skipped":' + summary.skipped.toString() + '}';
      const script = 'window.__wsOnNativeSnapshotRestored && window.__wsOnNativeSnapshotRestored(' + payload + ')';
      this.controller.runJavaScript(script).catch((err: BusinessError) => {
        hilog.warn(DOMAIN, TAG, 'onNativeSnapshotRestored failed: %{public}s', JSON.stringify(err));
      });
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'onNativeSnapshotRestored failed: %{public}s', JSON.stringify(err));
    }
  }

  onBackPress(): boolean {
    if (this.showSnapshotCenter) {
      this.showSnapshotCenter = false;
      return true;
    }
    if (this.showTemplateCenter) {
      this.showTemplateCenter = false;
      return true;
    }
    return false;
  }

  build() {
    Stack() {
      if (this.webMounted) {
        Web({ src: 'app://site/ide/index.html', controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(true)
        .imageAccess(true)
        // 离线版没有 INTERNET 权限，网络图片实际不可达；true 仅用于正常显示应用内 app:// 与内嵌预览图。
        .onlineImageAccess(true)
        .mixedMode(MixedMode.None)
        .zoomAccess(false)
        .keyboardAvoidMode(WebKeyboardAvoidMode.OVERLAYS_CONTENT)
        .overviewModeAccess(false)
        .onControllerAttached(() => {
          try {
            this.controller.registerJavaScriptProxy(this.bridge, 'studio', ['call'], []);
            this.controller.refresh();
          } catch (e) {
            const err = e as BusinessError;
            hilog.error(DOMAIN, TAG, 'registerJavaScriptProxy failed: %{public}s', JSON.stringify(err));
          }
        })
        .onInterceptRequest((event) => this.scheme.handle(event) as WebResourceResponse)
        .onAlert((event) => {
          if (event) {
            hilog.info(DOMAIN, TAG, 'JS alert: %{public}s', event.message);
          }
          return true;
        })
        .onConfirm((event) => {
          if (event) {
            event.result.handleConfirm();
          }
          return true;
        })
        .onPrompt((event) => {
          if (event) {
            event.result.handlePromptConfirm('');
          }
          return true;
        })
        .onConsole((event) => {
          if (event) {
            const message = event.message.getMessage();
            if (message.startsWith('__wsModeBar__|')) {
              this.applyModeBarMessage(message);
              return true;
            }
            if (message.startsWith('__wsShortcutBar__|')) {
              this.applyShortcutBarMessage(message);
              return true;
            }
            if (message.startsWith('__wsInsertTabs__|')) {
              this.applyInsertTabsMessage(message);
              return true;
            }
            if (message.startsWith('__wsTheme__|')) {
              this.applyThemeMessage(message);
              return true;
            }
            if (message.startsWith('__wsOpenTemplateCenter__|')) {
              this.showTemplateCenter = true;
              return true;
            }
            if (message.startsWith('__wsOpenSnapshotCenter__|')) {
              this.openSnapshotFromMessage(message);
              return true;
            }
            hilog.info(DOMAIN, TAG, 'CONSOLE: %{public}s', message);
          }
          return false;
        })
        .onErrorReceive((event) => {
          if (event) {
            hilog.error(DOMAIN, TAG, 'LOAD ERROR %{public}s %{public}s',
              event.error.getErrorInfo(), event.request.getRequestUrl());
          }
        })
        .onPageEnd(() => {
          this.loaded = true;
          this.scheduleSplashDismiss();
          this.pushKeyboardHeight();
          this.pushDeviceProfile();
        })
          .width('100%')
          .height('100%')
      }

      if (this.splashVisible) {
        Stack() {
          Column()
            .width('100%')
            .height('100%')
            .linearGradient({
              angle: 165,
              colors: [
                ['#111D3B', 0],
                ['#080D1C', 0.48],
                ['#03050B', 1]
              ]
            })
          Column() {
            Stack() {
              Image($r('app.media.splash_glow'))
                .width(238)
                .height(238)
                .objectFit(ImageFit.Contain)
                .opacity(this.splashGlowOpacity)
                .scale({ x: this.splashGlowScale, y: this.splashGlowScale })
                .animation({ duration: 760, curve: curves.springMotion(0.58, 0.76) })

              // 圆角黑色图标：三张玻璃页面依次从不同方向弹入，随后与真实图标交叉淡化。
              Stack() {
                Stack() {
                  Image($r('app.media.splash_page_bottom'))
                    .width('100%')
                    .height('100%')
                    .objectFit(ImageFit.Contain)
                    .opacity(this.splashBottomOpacity)
                    .scale({ x: this.splashBottomScale, y: this.splashBottomScale })
                    .rotate({ angle: this.splashBottomRotate })
                    .translate({ x: 0, y: this.splashBottomY })
                    .animation({ duration: 760, curve: curves.springMotion(0.52, 0.66) })
                  Image($r('app.media.splash_page_mid'))
                    .width('100%')
                    .height('100%')
                    .objectFit(ImageFit.Contain)
                    .opacity(this.splashMidOpacity)
                    .scale({ x: this.splashMidScale, y: this.splashMidScale })
                    .rotate({ angle: this.splashMidRotate })
                    .translate({ x: this.splashMidX, y: this.splashMidY })
                    .animation({ duration: 760, curve: curves.springMotion(0.54, 0.66) })
                  Image($r('app.media.splash_page_top'))
                    .width('100%')
                    .height('100%')
                    .objectFit(ImageFit.Contain)
                    .opacity(this.splashTopOpacity)
                    .scale({ x: this.splashTopScale, y: this.splashTopScale })
                    .rotate({ angle: this.splashTopRotate })
                    .translate({ x: this.splashTopX, y: this.splashTopY })
                    .animation({ duration: 760, curve: curves.springMotion(0.56, 0.64) })
                }
                .width('100%')
                .height('100%')
                .opacity(this.splashPagesOpacity)
                .animation({ duration: 360, curve: 'ease-in-out' })

                Image($r('app.media.foreground_glass_color'))
                  .width('100%')
                  .height('100%')
                  .objectFit(ImageFit.Contain)
                  .opacity(this.splashRealOpacity)
                  .animation({ duration: 360, curve: 'ease-in-out' })
              }
              .width(120)
              .height(120)
              .borderRadius(30)
              .clip(true)
              .linearGradient({
                angle: 145,
                colors: [
                  ['#1A263E', 0],
                  ['#080B15', 0.46],
                  ['#010205', 1]
                ]
              })
              .border({ width: 1, color: '#2EFFFFFF' })
              .opacity(this.splashTileOpacity)
              .scale({ x: this.splashTileScale, y: this.splashTileScale })
              .animation({ duration: 640, curve: curves.springMotion(0.58, 0.76) })
              .shadow({ radius: 32, color: '#553E63FF', offsetX: 0, offsetY: 14 })
            }
            .width(248)
            .height(248)

            Column({ space: 9 }) {
              Text('垒页台WebPro')
                .fontSize(26)
                .fontWeight(FontWeight.Medium)
                .fontColor('#F7FAFF')
                .letterSpacing(1.4)
              Text('离线网页设计工作台')
                .fontSize(12)
                .fontColor('#92A2C2')
                .letterSpacing(2.6)
            }
            .alignItems(HorizontalAlign.Center)
            .opacity(this.splashTitleOpacity)
            .translate({ x: 0, y: this.splashTitleY })
            .animation({ duration: 520, curve: curves.springMotion(0.50, 0.80) })
          }
          .width('100%')
          .height('100%')
          .justifyContent(FlexAlign.Center)
          .alignItems(HorizontalAlign.Center)
          .padding({ bottom: 8 })
        }
        .width('100%')
        .height('100%')
        .opacity(this.splashOverlayOpacity)
        .zIndex(100)
        .hitTestBehavior(HitTestMode.Block)
      }

      if (this.modeBarVisible && this.useNativeMaterial) {
        // Toggle 自带内边距会压窄文字：Toggle 只负责官方光感和点击，文字用 Stack 叠在上层居中；
        // 三个按钮宽度按 Web 侧实际按钮宽度分配（见 applyModeBarMessage），避免“实时视图”换行或被裁切。
        Row({ space: 2 }) {
          Stack() {
            Toggle({ type: ToggleType.Button, isOn: this.modeIndex === 0 })
              .width('100%')
              .height('100%')
              .padding(0)
              .systemMaterial(this.modeMaterial as uiMaterial.ImmersiveMaterial)
              .accessibilityText('代码')
              .onChange((isOn: boolean) => {
                if (isOn) {
                  this.switchMode(0);
                } else if (this.modeIndex === 0) {
                  this.modeIndex = -1;
                  setTimeout(() => {
                    this.modeIndex = 0;
                  }, 0);
                }
              })
            Text('代码')
              .fontSize(this.modeFontSize)
              .maxLines(1)
              .fontColor(this.modeIndex === 0 ? $r('sys.color.font_on_primary') : $r('sys.color.font_primary'))
              .hitTestBehavior(HitTestMode.None)
              .accessibilityLevel('no')
          }
          .layoutWeight(this.modeWeights[0])
          .height('100%')

          Stack() {
            Toggle({ type: ToggleType.Button, isOn: this.modeIndex === 1 })
              .width('100%')
              .height('100%')
              .padding(0)
              .systemMaterial(this.modeMaterial as uiMaterial.ImmersiveMaterial)
              .accessibilityText('拆分')
              .onChange((isOn: boolean) => {
                if (isOn) {
                  this.switchMode(1);
                } else if (this.modeIndex === 1) {
                  this.modeIndex = -1;
                  setTimeout(() => {
                    this.modeIndex = 1;
                  }, 0);
                }
              })
            Text('拆分')
              .fontSize(this.modeFontSize)
              .maxLines(1)
              .fontColor(this.modeIndex === 1 ? $r('sys.color.font_on_primary') : $r('sys.color.font_primary'))
              .hitTestBehavior(HitTestMode.None)
              .accessibilityLevel('no')
          }
          .layoutWeight(this.modeWeights[1])
          .height('100%')

          Stack() {
            Toggle({ type: ToggleType.Button, isOn: this.modeIndex === 2 })
              .width('100%')
              .height('100%')
              .padding(0)
              .systemMaterial(this.modeMaterial as uiMaterial.ImmersiveMaterial)
              .accessibilityText('实时视图')
              .onChange((isOn: boolean) => {
                if (isOn) {
                  this.switchMode(2);
                } else if (this.modeIndex === 2) {
                  this.modeIndex = -1;
                  setTimeout(() => {
                    this.modeIndex = 2;
                  }, 0);
                }
              })
            Text('实时视图')
              .fontSize(this.modeFontSize)
              .maxLines(1)
              .fontColor(this.modeIndex === 2 ? $r('sys.color.font_on_primary') : $r('sys.color.font_primary'))
              .hitTestBehavior(HitTestMode.None)
              .accessibilityLevel('no')
          }
          .layoutWeight(this.modeWeights[2])
          .height('100%')
        }
        .position({ x: this.modeBarX, y: this.modeBarY })
        .width(this.modeBarW)
        .height(this.modeBarH)
        .zIndex(20)
        .animation({ duration: 360, curve: 'ease-in-out' })
      }

      // 旧系统（API < 26）的代码/拆分/实时视图切换：普通圆角实色胶囊，不使用 uiMaterial。
      if (this.modeBarVisible && !this.useNativeMaterial) {
        Row({ space: 2 }) {
          ForEach(['代码', '拆分', '实时视图'], (label: string, index: number) => {
            Text(label)
              .fontSize(this.modeFontSize)
              .maxLines(1)
              .fontWeight(this.modeIndex === index ? FontWeight.Bold : FontWeight.Regular)
              .textAlign(TextAlign.Center)
              .fontColor(this.modeIndex === index ? '#FFFFFF' : (this.themeDark ? '#E6E9EF' : '#1C2230'))
              .backgroundColor(this.modeIndex === index ? '#2563EB' : (this.themeDark ? '#1E222B' : '#FFFFFF'))
              .height('100%')
              .layoutWeight(this.modeWeights[index])
              .onClick(() => this.switchMode(index))
          }, (label: string, index: number) => label + index.toString())
        }
        .position({ x: this.modeBarX, y: this.modeBarY })
        .width(this.modeBarW)
        .height(this.modeBarH)
        .padding(2)
        .borderRadius(Math.min(16, this.modeBarH / 2))
        .backgroundColor(this.themeDark ? '#1E222B' : '#FFFFFF')
        .border({ width: 1, color: this.themeDark ? '#334155' : '#CBD5E1' })
        .clip(true)
        .zIndex(20)
      }

      // 代码输入浮窗打开时，把插入快捷键和分类切换都上移，悬浮为沉浸光感快捷胶囊。
      // 手机竖屏同样显示；顶部行切换 HTML/表单/模板…，下面一行是当前分类的 H1/H2 等。
      if (this.shortcutBarVisible) {
        Stack() {
          Row()
            .width('100%')
            .height('100%')
            .backgroundColor(this.shortcutCapsuleBackground())
            .hitTestBehavior(HitTestMode.None)
            .focusable(false)
          Row()
            .width('100%')
            .height('100%')
            .linearGradient({
              angle: 180,
              colors: [
                ['rgba(255, 255, 255, 0.12)', 0],
                ['rgba(255, 255, 255, 0.02)', 1]
              ]
            })
            .hitTestBehavior(HitTestMode.None)
            .focusable(false)
          Column() {
            if (this.shortcutTabLabels.length > 0) {
              Scroll() {
                Row({ space: 2 }) {
                  ForEach(this.shortcutTabLabels, (label: string, index: number) => {
                    Row() {
                      Text(label)
                        .fontSize(11)
                        .fontColor(this.themeDark ? '#E6E9EF' :
                          (this.shortcutActiveTab === this.shortcutTabIds[index] ?
                            '#2563EB' : '#1C2230'))
                        .opacity(this.shortcutActiveTab === this.shortcutTabIds[index] ? 1 : 0.65)
                        .maxLines(1)
                    }
                    .height('100%')
                    .padding({ left: 8, right: 8 })
                    .alignItems(VerticalAlign.Center)
                    .onClick(() => {
                      if (index >= 0 && index < this.shortcutTabIds.length) {
                        this.selectInsertTab(this.shortcutTabIds[index]);
                      }
                    })
                  }, (label: string) => label)
                }
                .height('100%')
                .alignItems(VerticalAlign.Center)
              }
              .scrollable(ScrollDirection.Horizontal)
              .scrollBar(BarState.Off)
              .width('100%')
              .height(24)
            }
            Scroll() {
              Row({ space: 3 }) {
                ForEach(this.shortcutLabels, (label: string) => {
                  Row() {
                    Text(label)
                      .fontSize(11)
                      .fontColor(this.themeDark ? '#E6E9EF' : '#1C2230')
                      .maxLines(1)
                  }
                  .height('100%')
                  .padding({ left: 8, right: 8 })
                  .alignItems(VerticalAlign.Center)
                  .onClick(() => this.insertShortcut(label))
                }, (label: string) => label)
              }
              .height('100%')
              .alignItems(VerticalAlign.Center)
            }
            .scrollable(ScrollDirection.Horizontal)
            .scrollBar(BarState.Off)
            .width('100%')
            .layoutWeight(1)
          }
          .width('100%')
          .height('100%')
        }
        .position({ x: this.shortcutBarX, y: this.shortcutBarY })
        .width(this.shortcutBarW)
        .height(this.shortcutBarH)
        .borderRadius(Math.min(16, this.shortcutBarH / 2))
        .border({
          width: 1,
          color: this.shortcutCapsuleBorder()
        })
        .clip(true)
        .zIndex(21)
      }

      if (this.showTemplateCenter) {
        Stack() {
          TemplateCenter({
            darkMode: this.themeDark,
            onClose: () => {
              this.showTemplateCenter = false;
            },
            onCreated: (project: ProjectMeta) => {
              this.onNativeTemplateCreated(project);
            }
          })
        }
        .width('100%')
        .height('100%')
        .zIndex(200)
      }

      if (this.showSnapshotCenter) {
        Stack() {
          SnapshotCenter({
            darkMode: this.themeDark,
            projectId: this.snapshotProjectId,
            projectName: this.snapshotProjectName,
            onClose: () => {
              this.showSnapshotCenter = false;
            },
            onRestored: (summary: RestoreSummary) => {
              this.onNativeSnapshotRestored(summary);
            }
          })
        }
        .width('100%')
        .height('100%')
        .zIndex(210)
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#ffffff')
  }
}
