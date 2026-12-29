import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { display, KeyboardAvoidMode, window, uiMaterial } from '@kit.ArkUI';
import { WebStudioService } from '../service/WebStudioService';
import { PreviewScheme } from '../service/PreviewScheme';

const DOMAIN: number = 0x0001;
const TAG: string = 'WebStudio';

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
  private modeMaterial: uiMaterial.ImmersiveMaterial = new uiMaterial.ImmersiveMaterial({
    style: uiMaterial.ImmersiveStyle.THIN,
    interactive: true,
    lightEffect: {}
  });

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
    try {
      const materialInfo = uiMaterial.getMaterialInfo();
      hilog.info(DOMAIN, TAG, 'uiMaterial state=%{public}d supported=%{public}s',
        materialInfo.state, uiMaterial.isImmersiveMaterialSupported().toString());
    } catch (e) {
      const err = e as BusinessError;
      hilog.warn(DOMAIN, TAG, 'uiMaterial info failed: %{public}s', JSON.stringify(err));
    }
  }

  aboutToDisappear(): void {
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

  build() {
    Stack() {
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
          this.pushKeyboardHeight();
          this.pushDeviceProfile();
        })
        .width('100%')
        .height('100%')

      if (!this.loaded) {
        Column({ space: 12 }) {
          LoadingProgress().width(48).height(48).color('#4c8dff')
          Text('垒页台WebPro 正在启动...').fontSize(14).fontColor('#666')
        }
        .justifyContent(FlexAlign.Center)
        .width('100%')
        .height('100%')
        .backgroundColor('#ffffff')
      }

      if (this.modeBarVisible) {
        // Toggle 自带内边距会压窄文字：Toggle 只负责官方光感和点击，文字用 Stack 叠在上层居中；
        // 三个按钮宽度按 Web 侧实际按钮宽度分配（见 applyModeBarMessage），避免“实时视图”换行或被裁切。
        Row({ space: 2 }) {
          Stack() {
            Toggle({ type: ToggleType.Button, isOn: this.modeIndex === 0 })
              .width('100%')
              .height('100%')
              .padding(0)
              .systemMaterial(this.modeMaterial)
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
              .systemMaterial(this.modeMaterial)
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
              .systemMaterial(this.modeMaterial)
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
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#ffffff')
  }
}
