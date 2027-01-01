import { call, bridgeReady } from './bridge.js';
import { state, setProject, markDirty } from './store.js';
import { TEMPLATES, findTemplate } from './templates.js';
import { ICON_PREVIEWS } from './icon-previews.js';
import {
  isSearchableProjectPath, compileSearchPattern, searchProjectFiles, replaceInText,
  PROJECT_SEARCH_MAX_FILE_BYTES, PROJECT_SEARCH_MAX_FILES, PROJECT_SEARCH_MAX_TOTAL_CHARS
} from './project-search-core.js';
import { checkSource } from './syntax-check-core.js';
import { formatSource } from './code-format-core.js';
import { createProjectPatch, applyProjectPatch, isPatchText } from './patch-sync-core.js';
import {
  createEditor, openInEditor, getValue, applyDiffEdit, revealOffset, refreshLayout,
  cursorOffset, insertText, execCommand, getSelectedText, focus as focusEditor,
  insertTextNoFocus, execNoFocus, backspaceNoFocus, clearSelectionHandles, releaseSelectionKeyboard,
  applyCommentSelection, removeCommentSelection, toggleCommentSelection, modeForPath, getEditorCursor, attachHintsToEditor,
  setMainHintsSuppressed
} from './editor.js';
import {
  setupPreview, renderPreview, selectById, clearSelection, designEnabled_, getCurrent
} from './preview.js';
import { beginInlineEdit } from './preview.js';
import { renderPropsPanel } from './props.js';
import { PALETTE_PRESETS, findThemeColor, replaceColorInFiles } from './palette-core.js';
import { buildExportCheck } from './export-check-core.js';
import {
  GUIDE_STEPS, getTemplateGuide, createGuideState, normalizeGuideState, guideCompletedCount,
  guideIsComplete, nextIncompleteStep, markGuideStep, skipOptionalStep, friendlyError
} from './guide-core.js';
import { findStyleBlocks, findStyleLinks, parseCss, setCssDecl, removeCssDecl } from './css-core.js';
import { applyCssUnit, cssExampleFor, cssUnitOfValue, cssUnitsFor, cssValueSuggestions } from './css-hints.js';
import {
  setAttr, removeAttr, setStyle, removeStyleProp, setText, setTag, annotateHtml, normalizeClassValue,
  getAttr, getText, hasChildTags
} from './design-core.js';
import { classifyDeviceProfile, chooseLayoutMode, supportsHalfFold } from './device-profile.js';
import {
  SESSION_KEY, createSession, parseSession, serializeSession, pickExistingOpenFiles,
  sessionDraftFor, setSessionDraft, clearSessionDraft
} from './session-core.js';
import {
  HISTORY_LIMIT_PER_FILE, historyKeyFor, createHistory, parseHistory, serializeHistory,
  snapshotsFor, recordSnapshot, trimHistory, formatSnapshotTime
} from './history-core.js';
import { COMPONENT_GROUPS } from './components-data.js';
import { CONTAINER_TAGS, planInsertion, applyInsertion, describeInsertion } from './component-insert-core.js';

const $ = (id) => document.getElementById(id);

const ui = {};
let saveTimer = null;
let previewTimer = null;
let saving = false;
let pendingSave = false;
let lastFocus = 'editor';
let codeSyncTimer = null;
let domTimer = null;
let layoutW = 0;
let layoutH = 0;

let systemKeyboardHeight = 0;
let codePopup = null;
let codePopupHideTimer = null;
let browserViewOpen = false;
let browserInitialPath = '';
let browserCurrentPath = '';
let currentInsertTab = 'html';
let cssModalOpen = false;
let cssDesignerParent = null;
let cssDesignerNext = null;
let cssDesignerSelfEditing = false;
let cssDesignerCodeRefreshTimer = null;
let cssCodeCommitTimer = null;
let cssCodeCommitBusy = false;
let csdSuggestionSeq = 0;
let deviceProfile = null;
let forcePhonePortrait = false;
let halfFoldActive = false;
let deviceProfileRefreshTimer = null;
let editorSession = null;
let editorSessionTimer = null;
let historyData = null;
/** 可视化编辑撤销/重做（跨文件；与 CodeMirror 文本撤销互补）。 */
let visualUndoStack = [];
let visualRedoStack = [];
let projectThemeColor = '';
/** 新手引导 / 教学层状态（按项目保存在 localStorage）。 */
let guideState = null;
let guideVisible = false;
let guideBusy = false;
let guideWelcomeModalOpen = false;
let guidePreparedStep = '';
let guideLayoutTimer = null;
let guideSpotlightRect = null;
let componentDrag = null;
let componentDragEndedAt = 0;
const PRIVACY_CONSENT_VERSION = '2026-12-29';
const PRIVACY_CONSENT_KEY = 'ws.privacyConsent';
let privacyConsentResolver = null;

/** 原生系统键盘高度变化时调用：不改页面布局，只用于把虚拟代码窗定位到键盘上方。 */
function applySystemKeyboardHeight(height) {
  const keyboardHeight = Math.max(0, Math.min(Number(height) || 0, window.innerHeight));
  systemKeyboardHeight = keyboardHeight;
  document.documentElement.style.setProperty('--keyboard-height', keyboardHeight + 'px');
  if (document.body) {
    document.body.classList.toggle('ws-keyboard-open', keyboardHeight > 0);
  }
  clearTimeout(codePopupHideTimer);
  if (keyboardHeight > 0) {
    maybeOpenCodePopup();
    if (codePopup && !codePopup.root.classList.contains('hidden')) {
      setTimeout(() => {
        try {
          codePopup.cm.refresh();
        } catch (e) {
          /* ignore */
        }
      }, 60);
    }
  } else {
    codePopupHideTimer = setTimeout(() => {
      if (systemKeyboardHeight <= 0) {
        closeCodePopup();
      }
    }, 180);
  }
  reportNativeShortcutBar();
  reportNativeModeBar();
}
window.__wsSetKeyboardHeight = applySystemKeyboardHeight;

/**
 * 决定是否启用桌面软件风格横屏布局：
 * - 宽度 >= 600 且可用高度 >= 420（排除手机横屏这类"又宽又矮"的窗口）
 * - 宽 > 高（横屏）
 * 用记录过的最大高度，避免软键盘弹出压缩视口时布局来回切换。
 */
function computeLayout() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w !== layoutW) {
    layoutW = w;
    layoutH = h;
  } else if (h > layoutH) {
    layoutH = h;
  }
  const group = deviceProfile && deviceProfile.group ? deviceProfile.group : '';
  const mode = chooseLayoutMode(w, layoutH, group);
  const dw = mode.dw;
  const land = mode.land;
  // 平板/阔折叠内屏等宽内屏设备竖屏时，直接复用直板机竖屏界面（不再走平板中间态）。
  // 大折叠内屏（large-inner）留待单独适配，不在这里强制。
  forcePhonePortrait = mode.phonePortrait;
  document.body.setAttribute('data-dw', dw ? '1' : '');
  // 直板机横屏：宽而矮，启用横向代码/预览紧凑布局（仍复用 DW 的菜单栏、左侧安全列和右侧面板）。
  document.body.setAttribute('data-land', land ? '1' : '');
  document.body.setAttribute('data-phone-portrait', forcePhonePortrait ? '1' : '');
  syncStatusbarHost();
  return dw;
}

/** 应用原生设备画像（原始字段），分类后驱动布局和后续半折叠形态。 */
function applyDeviceProfile(raw) {
  if (!raw || typeof raw !== 'object') {
    return;
  }
  try {
    const profile = classifyDeviceProfile(raw);
    const previous = deviceProfile;
    const structural = !previous ||
      previous.group !== profile.group ||
      previous.deviceClass !== profile.deviceClass ||
      previous.deviceType !== profile.deviceType ||
      previous.inner !== profile.inner ||
      previous.halfFold !== profile.halfFold ||
      previous.creaseAxis !== profile.creaseAxis ||
      previous.hingeAxis !== profile.hingeAxis ||
      previous.foldState !== profile.foldState ||
      previous.displayMode !== profile.displayMode;
    deviceProfile = profile;
    const body = document.body;
    body.setAttribute('data-device-group', profile.group || '');
    body.setAttribute('data-device-class', profile.deviceClass || '');
    body.setAttribute('data-device-kind', profile.deviceKind || '');
    body.setAttribute('data-device-type', profile.deviceType || '');
    body.setAttribute('data-fold', profile.foldState || '');
    body.setAttribute('data-fold-display', profile.displayMode || '');
    body.setAttribute('data-crease-axis', profile.creaseAxis || 'unknown');
    body.setAttribute('data-hinge-axis', profile.hingeAxis || 'unknown');
    body.setAttribute('data-inner', profile.inner ? '1' : '0');
    if (!structural) {
      return;
    }
    computeLayout();
    if (cssModalOpen && !isPhone() && document.body.getAttribute('data-land') !== '1') {
      closeCssModal();
    }
    syncHalfFoldState(!!state.project);
    if (state.project) {
      refreshLayout();
      applyDevice();
      reportNativeModeBar();
      reportNativeShortcutBar();
    }
    console.log('[ws] device ' + profile.group + ' / ' + profile.deviceClass +
      ' / fold=' + profile.foldState + ' / display=' + profile.displayMode +
      ' / half=' + (profile.halfFold ? '1' : '0') +
      ' / crease=' + profile.creaseAxis + '(' + profile.creaseWidth + 'x' + profile.creaseHeight + ')' +
      ' / hinge=' + profile.hingeAxis +
      ' / rot=' + profile.rotation +
      ' / screen=' + profile.screenWidth + 'x' + profile.screenHeight +
      ' / type=' + profile.deviceType + ' / model=' + (profile.marketName || profile.productModel || '-'));
  } catch (e) {
    console.log('[ws] applyDeviceProfile failed: ' + (e && e.message ? e.message : e));
  }
}
window.__wsApplyDeviceProfile = applyDeviceProfile;

async function refreshDeviceProfile() {
  try {
    const raw = await call('device.profile', {});
    applyDeviceProfile(raw);
  } catch (e) {
    console.log('[ws] device.profile unavailable: ' + (e && e.message ? e.message : e));
  }
}

/** 大折叠半折叠（悬停）状态：只在大折叠内屏、拆分模式、已开始折叠且界面为折叠内屏 DW 时启用。 */
function shouldHalfFold() {
  const layoutReady = document.body.getAttribute('data-dw') === '1' || forcePhonePortrait;
  return !!(deviceProfile &&
    supportsHalfFold(deviceProfile.group) &&
    deviceProfile.inner &&
    deviceProfile.halfFold &&
    // 悬停方案只适用于横向折痕（转轴沿 x）；竖向折痕（转轴沿 y）上下拼合没有意义。
    deviceProfile.hingeAxis === 'x' &&
    layoutReady &&
    document.body.getAttribute('data-mode') === 'split');
}

/**
 * 半折叠布局切换。布局本身由 CSS 的 data-half-fold 完成；
 * 用 View Transitions 做整体过渡，预览框/属性面板按各自旧矩形做 morph。
 */
function setHalfFold(active, animate) {
  if (halfFoldActive === active) {
    return;
  }
  const body = document.body;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (active) {
    // 折叠进入悬停时收起覆盖层和键盘，保持代码区干净。
    closeCodePopup();
    closeFloatingKeyboard();
    closeMenus();
    hideSelectionToolbar();
    const preview = $('preview-wrap');
    if (preview) {
      const rect = preview.getBoundingClientRect();
      const pct = rect.width > 0 ? (rect.right / Math.max(1, window.innerWidth)) * 100 : 0;
      if (pct > 20 && pct < 95) {
        body.style.setProperty('--half-preview-right', pct.toFixed(3) + '%');
      }
    }
  }
  const update = () => {
    body.setAttribute('data-half-fold', active ? '1' : '');
    const props = $('props-panel');
    if (props) {
      // 半折叠进入时默认显示属性面板；右上角 × 通过移除 open 关闭，查看菜单/属性按钮可再打开。
      props.classList.toggle('open', active);
    }
    refreshLayout();
    reportNativeModeBar();
    reportNativeShortcutBar();
  };
  halfFoldActive = active;
  if (animate && document.startViewTransition && !reduceMotion) {
    try {
      const transition = document.startViewTransition(update);
      console.log('[ws] halfFold ' + (active ? 'enter' : 'exit') + ' viewTransition');
      transition.finished.catch(() => {}).then(() => {
        console.log('[ws] halfFold ' + (active ? 'enter' : 'exit') + ' finished');
      });
    } catch (e) {
      console.log('[ws] halfFold ' + (active ? 'enter' : 'exit') + ' fallback: ' + (e && e.message ? e.message : e));
      update();
    }
  } else {
    console.log('[ws] halfFold ' + (active ? 'enter' : 'exit') + ' immediate');
    update();
  }
}

function syncHalfFoldState(animate) {
  const want = shouldHalfFold();
  if (want === halfFoldActive) {
    return;
  }
  setHalfFold(want, !!animate);
}

/* ---------------- 基础 UI ---------------- */

function toast(message, ms) {
  const node = $('toast');
  node.textContent = message;
  node.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => node.classList.add('hidden'), ms || 2200);
}

function log(level, text) {
  state.consoleLines.push({ level, text, time: Date.now() });
  if (state.consoleLines.length > 300) {
    state.consoleLines.shift();
  }
  const box = $('console-log');
  const line = document.createElement('div');
  line.className = 'log-line ' + (level || 'log');
  const lv = document.createElement('span');
  lv.className = 'lv';
  lv.textContent = (level || 'log').slice(0, 4);
  const msg = document.createElement('span');
  msg.textContent = text;
  line.appendChild(lv);
  line.appendChild(msg);
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
}

function setSaveState() {
  const node = $('save-state');
  const dwNode = $('status-save');
  let text = '';
  if (state.dirty) {
    text = '未保存';
    node.textContent = text;
    node.classList.add('dirty');
  } else {
    text = state.lastSaved ? '已保存' : '';
    node.textContent = text;
    node.classList.remove('dirty');
  }
  if (dwNode) {
    dwNode.textContent = text;
  }
}

function setStatusFile(path) {
  $('status-file').textContent = path || '-';
  $('status-size').textContent = path ? (getValue().length + ' 字符') : '';
}

/* ---------------- 模态框 ---------------- */

function closeModal() {
  const root = $('modal-root');
  root.classList.add('hidden');
  root.innerHTML = '';
}

function showModal(contentNode) {
  const root = $('modal-root');
  root.innerHTML = '';
  root.appendChild(contentNode);
  root.classList.remove('hidden');
}

function buildModal(title, bodyNode, footButtons) {
  const modal = document.createElement('div');
  modal.className = 'modal';
  const head = document.createElement('div');
  head.className = 'modal-head';
  head.textContent = title;
  const body = document.createElement('div');
  body.className = 'modal-body';
  body.appendChild(bodyNode);
  const foot = document.createElement('div');
  foot.className = 'modal-foot';
  for (const btn of footButtons) {
    foot.appendChild(btn);
  }
  modal.appendChild(head);
  modal.appendChild(body);
  modal.appendChild(foot);
  return modal;
}

function button(text, primary) {
  const b = document.createElement('button');
  b.textContent = text;
  if (primary) {
    b.style.background = 'var(--accent)';
    b.style.borderColor = 'var(--accent)';
    b.style.color = '#fff';
  }
  return b;
}

function hasPrivacyConsent() {
  try {
    return localStorage.getItem(PRIVACY_CONSENT_KEY) === PRIVACY_CONSENT_VERSION;
  } catch (e) {
    return false;
  }
}

function rememberPrivacyConsent() {
  try {
    localStorage.setItem(PRIVACY_CONSENT_KEY, PRIVACY_CONSENT_VERSION);
  } catch (e) {
    /* 本地存储不可用时仍允许本次会话继续，但下次启动会再次提示。 */
  }
}

function showLegalDocument(kind) {
  const isTerms = kind === 'terms';
  const title = isTerms ? '用户协议' : '隐私政策';
  const source = isTerms ? 'legal/user-agreement.html' : 'legal/privacy-policy.html';
  const wrap = document.createElement('div');
  wrap.className = 'privacy-legal';
  const frame = document.createElement('iframe');
  frame.className = 'privacy-legal-frame';
  frame.title = title;
  frame.src = source;
  wrap.appendChild(frame);
  const back = button('返回');
  back.addEventListener('click', () => {
    if (privacyConsentResolver !== null) {
      showPrivacyConsentGate();
    } else {
      closeModal();
    }
  });
  showModal(buildModal(title, wrap, [back]));
}

function showPrivacyConsentGate() {
  const wrap = document.createElement('div');
  wrap.className = 'privacy-consent';
  wrap.innerHTML =
    '<p><strong>首次使用垒页台WebPro前，请阅读并同意以下协议。</strong></p>' +
    '<p>本应用不申请网络权限，不收集、不上传您的个人信息；仅在您选择成品文件夹或真实项目文件夹时使用文件 URI 持久化访问授权，文件不会上传。</p>' +
    '<p>请阅读并同意<a href="#" data-privacy-doc="privacy">《隐私政策》</a>和<a href="#" data-privacy-doc="terms">《用户协议》</a>，点击“同意并继续”后进入应用。</p>' +
    '<p class="privacy-consent-note">如不同意，请退出应用；我们不会在您同意前读取您的项目文件。</p>';
  wrap.querySelector('[data-privacy-doc="privacy"]').addEventListener('click', (e) => {
    e.preventDefault();
    showLegalDocument('privacy');
  });
  wrap.querySelector('[data-privacy-doc="terms"]').addEventListener('click', (e) => {
    e.preventDefault();
    showLegalDocument('terms');
  });
  const decline = button('不同意，退出应用');
  const accept = button('同意并继续', true);
  decline.addEventListener('click', () => {
    exitWithoutPrivacyConsent();
  });
  accept.addEventListener('click', () => {
    rememberPrivacyConsent();
    const resolve = privacyConsentResolver;
    privacyConsentResolver = null;
    closeModal();
    if (resolve) {
      resolve(true);
    }
  });
  showModal(buildModal('隐私政策与用户协议', wrap, [decline, accept]));
  setTimeout(() => {
    try {
      accept.focus();
    } catch (e) {
      /* ignore */
    }
  }, 50);
}

function askPrivacyConsent() {
  if (hasPrivacyConsent()) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    privacyConsentResolver = resolve;
    showPrivacyConsentGate();
  });
}

async function exitWithoutPrivacyConsent() {
  try {
    await call('app.exit', {});
  } catch (e) {
    /* 原生退出失败时保留弹窗，用户仍可选择同意后继续。 */
  }
}

function input(value, placeholder) {
  const i = document.createElement('input');
  i.type = 'text';
  i.value = value || '';
  i.placeholder = placeholder || '';
  i.style.width = '100%';
  return i;
}

function askText(title, initial, placeholder) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    const field = input(initial, placeholder);
    wrap.appendChild(field);
    const ok = button('确定', true);
    const cancel = button('取消');
    const modal = buildModal(title, wrap, [cancel, ok]);
    showModal(modal);
    setTimeout(() => field.focus(), 30);
    const done = (value) => {
      closeModal();
      resolve(value);
    };
    ok.addEventListener('click', () => done(field.value.trim()));
    cancel.addEventListener('click', () => done(null));
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        done(field.value.trim());
      }
    });
  });
}

function askConfirm(title, message) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.textContent = message;
    wrap.style.lineHeight = '1.7';
    const ok = button('确定', true);
    const cancel = button('取消');
    const modal = buildModal(title, wrap, [cancel, ok]);
    showModal(modal);
    ok.addEventListener('click', () => {
      closeModal();
      resolve(true);
    });
    cancel.addEventListener('click', () => {
      closeModal();
      resolve(false);
    });
  });
}

/* ---------------- 项目 ---------------- */

function openProjectsDialog(createMode) {
  const wrap = document.createElement('div');
  const listTitle = document.createElement('div');
  listTitle.className = 'prop-group-title';
  listTitle.textContent = '已有项目';
  wrap.appendChild(listTitle);

  if (state.projects.length === 0) {
    const hint = document.createElement('div');
    hint.className = 'empty-hint';
    hint.textContent = '还没有项目，先新建一个吧。';
    wrap.appendChild(hint);
  }

  for (const p of state.projects) {
    const row = document.createElement('div');
    row.className = 'project-row';
    const info = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'pname';
    name.textContent = p.name;
    const meta = document.createElement('div');
    meta.className = 'pmeta';
    const when = p.updatedAt ? new Date(p.updatedAt).toLocaleString() : '';
    meta.textContent = (p.external ? '外部文件夹 · ' : '') + '入口 ' + p.entry + ' · ' + when;
    info.appendChild(name);
    info.appendChild(meta);
    row.appendChild(info);

    const open = button('打开');
    open.addEventListener('click', (e) => {
      e.stopPropagation();
      closeModal();
      openProject(p);
    });
    row.appendChild(open);

    const del = button('删除');
    del.className = 'pdel';
    if (p.external) {
      del.textContent = '移除';
      del.title = '仅从列表移除，不删除原文件夹';
    }
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      const message = p.external
        ? '从列表中移除「' + p.name + '」？不会删除原文件夹中的任何文件。'
        : '确定删除「' + p.name + '」？该操作不可恢复。';
      const yes = await askConfirm(p.external ? '移除外部项目' : '删除项目', message);
      if (!yes) {
        return;
      }
      if (state.project && state.project.id === p.id) {
        // 移除前先尝试落盘当前修改；之后立即清空状态并重载，避免继续写入已失效的路径。
        try {
          await doSave();
        } catch (err) {
          /* doSave 自己会提示保存失败；仍按用户确认执行删除/移除 */
        }
      }
      await call('project.delete', { projectId: p.id });
      if (state.project && state.project.id === p.id) {
        // 当前打开的项目被删除/移除后不能继续向失效的项目路径写文件。
        setProject(null);
        try {
          localStorage.removeItem('ws.lastProject');
          localStorage.removeItem(SESSION_KEY);
        } catch (e) {
          /* ignore */
        }
        location.reload();
        return;
      }
      await loadProjects();
      openProjectsDialog();
    });
    row.appendChild(del);

    const exportBtn = button('导出');
    exportBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await runZipTask('zip.exportStart', { projectId: p.id });
        toast('已导出 zip');
      } catch (err) {
        toast('导出失败：' + err.message);
      }
    });
    row.appendChild(exportBtn);
    row.addEventListener('click', () => {
      closeModal();
      openProject(p);
    });
    wrap.appendChild(row);
  }

  const createTitle = document.createElement('div');
  createTitle.className = 'prop-group-title';
  createTitle.textContent = '新建项目';
  wrap.appendChild(createTitle);

  const nativeTemplateBtn = button('打开模板中心 · 预览 6 套原创模板（原生界面）', true);
  nativeTemplateBtn.style.cssText = 'width:100%;margin:4px 0 10px;';
  nativeTemplateBtn.addEventListener('click', () => openNativeTemplateCenter());
  wrap.appendChild(nativeTemplateBtn);

  const nameField = input('', '项目名称，例如 我的主页');
  wrap.appendChild(nameField);

  let selectedTemplate = 'blank';
  const grid = document.createElement('div');
  grid.className = 'template-grid';
  const cards = [];
  for (const t of TEMPLATES) {
    const card = document.createElement('div');
    card.className = 'template-card' + (t.id === selectedTemplate ? ' active' : '');
    const tname = document.createElement('div');
    tname.className = 'tname';
    tname.textContent = t.name;
    const tdesc = document.createElement('div');
    tdesc.className = 'tdesc';
    tdesc.textContent = t.desc;
    card.appendChild(tname);
    card.appendChild(tdesc);
    card.addEventListener('click', () => {
      selectedTemplate = t.id;
      cards.forEach((c) => c.classList.remove('active'));
      card.classList.add('active');
    });
    cards.push(card);
    grid.appendChild(card);
  }
  wrap.appendChild(grid);

  const importWrap = document.createElement('div');
  importWrap.style.marginTop = '12px';
  const openFolderBtn = button('打开已有文件夹…');
  openFolderBtn.title = '通过系统文件夹选择器打开真实项目目录，原地编辑保存';
  openFolderBtn.addEventListener('click', () => openFolderProject());
  if (state.info && state.info.canPickFolder) {
    importWrap.appendChild(openFolderBtn);
  }
  const importBtn = button('导入 zip 项目');
  importBtn.addEventListener('click', async () => {
    try {
      const task = await runZipTask('zip.importStart', {});
      const project = task.data;
      await loadProjects();
      closeModal();
      toast('导入成功');
      if (project) {
        await openProject(project);
      }
    } catch (e) {
      toast('导入失败：' + e.message);
    }
  });
  importWrap.appendChild(importBtn);

  const selftestBtn = button('zip 完整性自检');
  selftestBtn.style.marginLeft = '8px';
  selftestBtn.addEventListener('click', async () => {
    const target = state.project || state.projects[0];
    if (!target) {
      toast('请先创建项目');
      return;
    }
    try {
      const task = await runZipTask('zip.selftestStart', { projectId: target.id });
      console.log('[ws] zip selftest ' + JSON.stringify(task.data));
      toast('zip 自检通过：' + (task.data ? task.data.files + ' 个文件' : ''));
    } catch (e) {
      toast('自检失败：' + e.message);
    }
  });
  importWrap.appendChild(selftestBtn);
  wrap.appendChild(importWrap);

  const cancel = button('取消');
  cancel.addEventListener('click', closeModal);
  const create = button('新建并打开', true);
  create.addEventListener('click', async () => {
    const name = nameField.value.trim() || '未命名项目';
    try {
      await createProject(name, selectedTemplate);
      closeModal();
    } catch (e) {
      toast('创建失败：' + e.message);
    }
  });

  const dialog = buildModal('项目', wrap, [cancel, create]);
  dialog.classList.add('modal-immersive');
  showModal(dialog);
  if (!createMode) {
    setTimeout(() => nameField.focus(), 30);
  }
}

async function loadProjects() {
  try {
    state.projects = (await call('project.list', {})) || [];
  } catch (e) {
    state.projects = [];
    log('error', '读取项目列表失败：' + e.message);
  }
}

/** 打开真实项目文件夹：由系统文件夹选择器授权，原地读写，不复制到沙箱。 */
async function openFolderProject() {
  try {
    const task = await runZipTask('project.openFolderStart', {});
    const project = task.data;
    await loadProjects();
    closeModal();
    if (project) {
      toast('已打开文件夹项目（原地编辑）');
      await openProject(project);
    }
  } catch (e) {
    const msg = e && e.message ? e.message : '请稍后再试';
    console.error('[ws] openFolderProject failed: ' + msg);
    toast('打开文件夹失败：' + msg);
  }
}

async function createProject(name, templateId) {
  const template = findTemplate(templateId);
  const project = await call('project.create', { name, template: templateId });
  for (const path of Object.keys(template.files)) {
    await call('fs.write', { projectId: project.id, path, content: template.files[path] });
  }
  await loadProjects();
  await openProject(project);
  toast('项目已创建');
  openGuide();
}

/* ---------------- 原生 ArkTS 模板中心 ---------------- */

/** 请求原生层打开纯 ArkTS 模板中心；原生侧读取 rawfile 模板并创建项目。 */
function openNativeTemplateCenter() {
  closeMenus();
  closeModal();
  console.log('__wsOpenTemplateCenter__|');
}

/** 原生模板中心创建项目后回调：刷新项目列表并打开新项目（保持编辑器/预览状态一致）。 */
window.__wsOnNativeProjectCreated = async function (project) {
  try {
    await loadProjects();
    closeModal();
    if (project && project.id) {
      await openProject(project);
      toast('已从模板创建：' + project.name);
      openGuide();
    }
  } catch (e) {
    toast('打开新项目失败：' + (e && e.message ? e.message : '请稍后重试'));
  }
};

/* ---------------- 原生 ArkTS 项目版本快照 ---------------- */

/** 请求原生层打开版本快照面板；先落盘，确保快照/恢复与编辑器状态一致。 */
async function openNativeSnapshotCenter() {
  if (!state.project) {
    toast('请先打开一个项目');
    return;
  }
  closeMenus();
  closeModal();
  const saved = await saveBeforeBrowser();
  if (!saved) {
    toast('仍有未保存内容，请先保存后再打开版本快照', 1800);
    return;
  }
  console.log('__wsOpenSnapshotCenter__|' + JSON.stringify({
    projectId: state.project.id,
    projectName: state.project.name
  }));
}

/**
 * 原生恢复完成后回调：丢弃旧草稿并从沙箱重新读取文件树/当前文件/预览。
 * 原生侧在恢复前已收到用户确认；恢复会改变多个文本文件，不能只刷新当前编辑器。
 */
window.__wsOnNativeSnapshotRestored = async function (info) {
  if (!state.project || !info || info.projectId !== state.project.id) {
    return;
  }
  try {
    closeMenus();
    clearTimeout(saveTimer);
    saveTimer = null;
    for (let i = 0; i < 160 && (saving || pendingSave); i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    // 原生恢复后的磁盘内容是唯一事实来源：不要用旧编辑器内容或草稿覆盖它。
    state.dirty = false;
    if (editorSession) {
      editorSession.drafts = {};
    }
    state.content = '';
    state.lastSaved = '';
    await loadTree();
    const existing = new Set(state.tree.filter((item) => !item.isDir).map((item) => item.path));
    state.openFiles = state.openFiles.filter((path) => existing.has(path));
    let next = state.activePath && existing.has(state.activePath) ? state.activePath : null;
    if (!next) {
      next = state.project.entry && existing.has(state.project.entry) ? state.project.entry : null;
    }
    if (!next) {
      const firstHtml = state.tree.find((item) => !item.isDir && /\.html?$/i.test(item.path));
      next = firstHtml ? firstHtml.path : null;
    }
    if (next) {
      await openFile(next, true);
    } else {
      renderTabs();
      renderTree();
    }
    await refreshPreview();
    renderTabs();
    saveSessionNow();
    toast('已恢复到快照版本');
  } catch (e) {
    log('error', '恢复快照后刷新失败：' + (e && e.message ? e.message : e));
    toast('已恢复文件，但界面刷新失败，请重新打开项目');
  }
};

/* ---------------- 组件面板（点击 / 拖放插入） ---------------- */

function renderComponentsPanel() {
  const host = $('components-panel');
  if (!host) {
    return;
  }
  host.innerHTML = '';
  const tip = document.createElement('div');
  tip.className = 'comp-tip';
  tip.textContent = '点按：插入到光标处。拖放：按住拖到预览里的元素上松手 —— 容器会放进它里面，其它元素会插到它后面。';
  host.appendChild(tip);

  for (const group of COMPONENT_GROUPS) {
    const title = document.createElement('div');
    title.className = 'comp-group-title';
    title.textContent = group.label;
    host.appendChild(title);

    const list = document.createElement('div');
    list.className = 'comp-list';
    for (const item of group.items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'comp-item';
      btn.dataset.componentId = item.id;
      btn.title = item.label + '：点击插入到光标处，或拖到预览元素上落位';
      const ico = document.createElement('span');
      ico.className = 'comp-ico';
      ico.textContent = item.icon || '◈';
      const label = document.createElement('span');
      label.className = 'comp-label';
      label.textContent = item.label;
      btn.appendChild(ico);
      btn.appendChild(label);
      btn.addEventListener('click', () => {
        if (Date.now() - componentDragEndedAt < 400) {
          return;
        }
        insertSnippet(item.html);
      });
      btn.addEventListener('pointerdown', (e) => startComponentDrag(e, item));
      list.appendChild(btn);
    }
    host.appendChild(list);
  }
}

function startComponentDrag(ev, item) {
  if (ev.pointerType === 'mouse' && ev.button !== 0) {
    return;
  }
  if (!state.project || !state.activePath) {
    return;
  }
  const drag = {
    item: item,
    startX: ev.clientX,
    startY: ev.clientY,
    moved: false,
    ghost: null,
    targetId: null,
    targetEl: null
  };
  componentDrag = drag;
  try {
    if (ev.currentTarget && ev.currentTarget.setPointerCapture) {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    }
  } catch (e) {
    /* 指针捕获失败不影响 pointermove 监听 */
  }

  const onMove = (e) => {
    if (!drag.moved) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (dx * dx + dy * dy < 100) {
        return;
      }
      drag.moved = true;
      document.body.classList.add('comp-dragging');
      drag.ghost = document.createElement('div');
      drag.ghost.className = 'comp-ghost';
      drag.ghost.textContent = item.label + ' → 拖到预览元素上';
      document.body.appendChild(drag.ghost);
    }
    moveComponentGhost(drag, e.clientX, e.clientY);
    updateComponentDropTarget(drag, e.clientX, e.clientY);
  };

  const finish = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    document.body.classList.remove('comp-dragging');
    if (drag.ghost && drag.ghost.parentNode) {
      drag.ghost.parentNode.removeChild(drag.ghost);
    }
    const hitEl = drag.targetEl;
    const hitId = drag.targetId;
    if (hitEl) {
      hitEl.removeAttribute('data-ws-drop');
    }
    componentDrag = null;
    if (!drag.moved) {
      return;
    }
    componentDragEndedAt = Date.now();
    if (!hitId) {
      toast('没有落在预览元素上，未插入');
      return;
    }
    dropComponentOnElement(item, hitId);
  };

  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  if (ev.cancelable) {
    ev.preventDefault();
  }
}

function moveComponentGhost(drag, x, y) {
  if (!drag.ghost) {
    return;
  }
  drag.ghost.style.transform = 'translate(' + (x + 14) + 'px,' + (y + 14) + 'px)';
}

function findPreviewDropTarget(x, y) {
  const iframe = $('preview');
  if (!iframe) {
    return null;
  }
  const rect = iframe.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
    return null;
  }
  let doc = null;
  try {
    doc = iframe.contentDocument;
  } catch (e) {
    return null;
  }
  if (!doc || !doc.elementFromPoint) {
    return null;
  }
  const cw = doc.documentElement ? doc.documentElement.clientWidth : rect.width;
  const ch = doc.documentElement ? doc.documentElement.clientHeight : rect.height;
  const px = (x - rect.left) * (cw && rect.width ? cw / rect.width : 1);
  const py = (y - rect.top) * (ch && rect.height ? ch / rect.height : 1);
  let el = null;
  try {
    el = doc.elementFromPoint(px, py);
  } catch (e) {
    return null;
  }
  if (!el || !el.closest) {
    return null;
  }
  const holder = el.closest('[data-ws-id]');
  if (!holder) {
    return null;
  }
  const id = holder.getAttribute('data-ws-id');
  if (!id || !state.byId || !state.byId.has(id)) {
    return null;
  }
  return { id: id, el: holder };
}

function updateComponentDropTarget(drag, x, y) {
  const hit = findPreviewDropTarget(x, y);
  const nextEl = hit ? hit.el : null;
  if (drag.targetEl === nextEl) {
    return;
  }
  if (drag.targetEl) {
    drag.targetEl.removeAttribute('data-ws-drop');
  }
  drag.targetEl = nextEl;
  drag.targetId = hit ? hit.id : null;
  if (nextEl) {
    nextEl.setAttribute('data-ws-drop', '1');
  }
  if (drag.ghost) {
    if (!hit) {
      drag.ghost.textContent = drag.item.label + ' → 拖到预览元素上';
      return;
    }
    const mark = state.byId.get(hit.id);
    const inside = mark && mark.closeStart >= 0 && CONTAINER_TAGS.has(String(mark.tag || '').toLowerCase());
    drag.ghost.textContent = drag.item.label + ' → ' + describeInsertion({ mode: inside ? 'inside' : 'after' }, mark);
  }
}

async function dropComponentOnElement(item, targetId) {
  if (!state.project) {
    return;
  }
  const previewPath = previewSourcePath();
  if (!previewPath || !state.byId) {
    return;
  }
  if (state.activePath !== previewPath) {
    await openFile(previewPath);
  }
  if (state.activePath !== previewPath) {
    toast('无法切换到预览页面');
    return;
  }
  const src = getValue();
  const mark = state.byId.get(targetId);
  if (!mark) {
    toast('落点元素已失效，请重试');
    return;
  }
  const plan = planInsertion(src, mark, item.html);
  if (!plan) {
    return;
  }
  const next = applyInsertion(src, plan);
  if (next === src) {
    return;
  }
  console.log('[ws] component drop ' + item.id + ' ' + plan.mode + ' <' + mark.tag + '> offset=' + plan.start);
  applyDiffEdit(src, next);
  state.content = next;
  if (previewPath === previewSourcePath()) {
    state.entryHtml = next;
  }
  markDirty(true);
  setSaveState();
  clearTimeout(saveTimer);
  saveTimer = null;
  await doSave(true);
  await refreshPreview();
  state.selectedId = null;
  state.propContext = null;
  clearSelection();
  clearPropsPanel('已插入组件，可继续点选预览里的元素');
  scheduleDomRefresh();
  toast('已' + describeInsertion(plan, mark) + '插入「' + item.label + '」');
}

/* ---------------- 本地历史快照 ---------------- */

function loadHistoryFor(projectId) {
  try {
    return parseHistory(localStorage.getItem(historyKeyFor(projectId))) || createHistory();
  } catch (e) {
    return createHistory();
  }
}

function persistHistory() {
  if (!state.project || !historyData) {
    return;
  }
  try {
    localStorage.setItem(historyKeyFor(state.project.id), serializeHistory(historyData));
  } catch (e) {
    /* localStorage 满或不可用时忽略 */
  }
}

function rememberHistorySnapshot(path, content) {
  if (!historyData || !path || typeof content !== 'string') {
    return;
  }
  if (recordSnapshot(historyData, path, content, Date.now())) {
    trimHistory(historyData);
    persistHistory();
  }
}

function openHistoryDialog() {
  if (!state.project || !state.activePath) {
    toast('请先打开一个文件');
    return;
  }
  const path = state.activePath;
  const list = snapshotsFor(historyData, path).slice().reverse();
  const wrap = document.createElement('div');
  wrap.className = 'history-dialog';

  const tip = document.createElement('p');
  tip.className = 'history-tip';
  tip.textContent = '文件：' + path + ' · 本机最多保留最近 ' + HISTORY_LIMIT_PER_FILE + ' 条快照';
  wrap.appendChild(tip);

  if (list.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = '还没有历史快照：每次保存成功后会自动记下一条。';
    wrap.appendChild(empty);
  }

  const current = getValue();
  for (let i = 0; i < list.length; i++) {
    const snap = list[i];
    const row = document.createElement('div');
    row.className = 'history-row';
    const info = document.createElement('div');
    info.className = 'history-info';
    const time = document.createElement('div');
    time.className = 'history-time';
    time.textContent = (i === 0 ? '最新 · ' : '') + formatSnapshotTime(snap.t);
    const meta = document.createElement('div');
    meta.className = 'history-meta';
    meta.textContent = snap.len + ' 字符' + (snap.content === current ? ' · 与当前内容一致' : '');
    const preview = document.createElement('div');
    preview.className = 'history-preview';
    preview.textContent = snap.content.slice(0, 80).replace(/\s+/g, ' ') || '（空）';
    info.appendChild(time);
    info.appendChild(meta);
    info.appendChild(preview);
    const restore = button('恢复', true);
    restore.addEventListener('click', () => {
      restoreHistorySnapshot(path, snap);
    });
    row.appendChild(info);
    row.appendChild(restore);
    wrap.appendChild(row);
  }

  const close = button('关闭');
  close.addEventListener('click', closeModal);
  showModal(buildModal('本地历史快照', wrap, [close]));
}

/** 项目级搜索：逐文件读取文本类文件，结果可点击定位；替换全部需二次确认。 */
function openProjectSearchDialog(initialQuery) {
  if (!state.project) {
    toast('请先打开一个项目');
    return;
  }
  const wrap = document.createElement('div');
  wrap.className = 'project-search';

  const queryField = input(initialQuery || '', '查找内容（逐行匹配）');
  queryField.className = 'project-search-query';
  const replaceField = input('', '替换为（留空即删除）');
  replaceField.className = 'project-search-replace';
  wrap.appendChild(queryField);
  wrap.appendChild(replaceField);

  const optionRow = document.createElement('div');
  optionRow.className = 'project-search-options';
  const caseLabel = document.createElement('label');
  const caseBox = document.createElement('input');
  caseBox.type = 'checkbox';
  caseLabel.appendChild(caseBox);
  caseLabel.appendChild(document.createTextNode('区分大小写'));
  const regexLabel = document.createElement('label');
  const regexBox = document.createElement('input');
  regexBox.type = 'checkbox';
  regexLabel.appendChild(regexBox);
  regexLabel.appendChild(document.createTextNode('正则表达式（逐行匹配，支持 $1 分组替换）'));
  optionRow.appendChild(caseLabel);
  optionRow.appendChild(regexLabel);
  wrap.appendChild(optionRow);

  const actionRow = document.createElement('div');
  actionRow.className = 'project-search-actions';
  const searchBtn = button('搜索', true);
  const replaceBtn = button('替换全部');
  actionRow.appendChild(searchBtn);
  actionRow.appendChild(replaceBtn);
  wrap.appendChild(actionRow);

  const statusEl = document.createElement('div');
  statusEl.className = 'project-search-status';
  statusEl.textContent = '只搜索文本类文件：每个文件 ≤ ' + Math.round(PROJECT_SEARCH_MAX_FILE_BYTES / 1024) +
    ' KB，最多 ' + PROJECT_SEARCH_MAX_FILES + ' 个文件 / ' + Math.round(PROJECT_SEARCH_MAX_TOTAL_CHARS / 1024 / 1024) + ' MB；结果最多 500 条。';
  wrap.appendChild(statusEl);
  const resultsHost = document.createElement('div');
  resultsHost.className = 'project-search-results';
  wrap.appendChild(resultsHost);

  const closeBtn = button('关闭');
  closeBtn.addEventListener('click', () => {
    activeToken.cancelled = true;
    closeModal();
  });
  showModal(buildModal('项目中查找与替换', wrap, [closeBtn]));

  let activeToken = { cancelled: false };
  let lastResult = null;
  let lastSignature = '';
  let confirmSignature = '';
  const signature = () => JSON.stringify([queryField.value, caseBox.checked, regexBox.checked]);
  const isCancelled = (token) => token.cancelled || !document.body.contains(wrap);
  const setStatus = (text, isError) => {
    statusEl.textContent = text;
    statusEl.classList.toggle('error', !!isError);
  };

  function renderResults(result) {
    resultsHost.innerHTML = '';
    if (!result.matches.length) {
      const empty = document.createElement('div');
      empty.className = 'project-search-empty';
      empty.textContent = result.checked === 0 ? '没有可搜索的文本文件。' : '没有找到匹配内容。';
      resultsHost.appendChild(empty);
      return;
    }
    for (const match of result.matches) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'project-search-result';
      const loc = document.createElement('div');
      loc.className = 'project-search-loc';
      loc.textContent = match.path + ':' + match.line + ':' + match.column;
      const preview = document.createElement('div');
      preview.className = 'project-search-preview';
      preview.textContent = match.preview || match.text || '';
      row.appendChild(loc);
      row.appendChild(preview);
      row.addEventListener('click', async () => {
        activeToken.cancelled = true;
        closeModal();
        await openFile(match.path);
        if (state.project && state.activePath === match.path) {
          revealOffset(getValue(), match.offset, match.offset + match.length);
          toast('已定位：' + match.path + ' · 第 ' + match.line + ' 行', 1600);
        }
      });
      resultsHost.appendChild(row);
    }
  }

  async function runSearch() {
    activeToken.cancelled = true;
    const token = { cancelled: false };
    activeToken = token;
    confirmSignature = '';
    replaceBtn.textContent = '替换全部';
    searchBtn.disabled = true;
    replaceBtn.disabled = true;
    resultsHost.innerHTML = '';
    let regex;
    try {
      regex = compileSearchPattern(queryField.value, {
        caseSensitive: caseBox.checked,
        regex: regexBox.checked
      });
    } catch (e) {
      lastResult = null;
      lastSignature = '';
      setStatus(e && e.message ? e.message : '查找表达式无效', true);
      searchBtn.disabled = false;
      replaceBtn.disabled = false;
      return null;
    }
    setStatus('正在搜索…', false);
    try {
      if (state.dirty) {
        await doSave();
      }
      if (isCancelled(token)) {
        return null;
      }
      const candidates = state.tree.filter((item) => !item.isDir &&
        (Number(item.size) || 0) <= PROJECT_SEARCH_MAX_FILE_BYTES && isSearchableProjectPath(item.path));
      const limitedByCount = candidates.length > PROJECT_SEARCH_MAX_FILES;
      const files = [];
      let skipped = 0;
      let totalChars = 0;
      let limitedByBytes = false;
      for (let i = 0; i < candidates.length && i < PROJECT_SEARCH_MAX_FILES; i++) {
        if (isCancelled(token)) {
          return null;
        }
        const item = candidates[i];
        try {
          const content = await call('fs.read', { projectId: state.project.id, path: item.path });
          if (typeof content !== 'string' || content.indexOf('\u0000') >= 0) {
            skipped++;
            continue;
          }
          if (totalChars + content.length > PROJECT_SEARCH_MAX_TOTAL_CHARS) {
            limitedByBytes = true;
            break;
          }
          files.push({ path: item.path, content });
          totalChars += content.length;
        } catch (e) {
          skipped++;
        }
        if (i % 16 === 15) {
          setStatus('正在搜索… 已检查 ' + files.length + ' 个文件', false);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
      if (isCancelled(token)) {
        return null;
      }
      let result;
      try {
        result = searchProjectFiles(files, queryField.value, {
          caseSensitive: caseBox.checked,
          regex: regexBox.checked
        });
      } catch (e) {
        setStatus(e && e.message ? e.message : '查找表达式无效', true);
        lastResult = null;
        lastSignature = '';
        return null;
      }
      result.candidates = candidates.length;
      result.checked = files.length;
      result.skipped = skipped;
      result.limited = limitedByCount || limitedByBytes || result.truncated;
      lastResult = result;
      lastSignature = signature();
      renderResults(result);
      const hitFiles = new Set(result.matches.map((m) => m.path)).size;
      let msg = '找到 ' + result.matches.length + ' 处，涉及 ' + hitFiles + ' 个文件（检查 ' + files.length +
        ' / ' + candidates.length + ' 个候选文件）';
      if (result.limited) {
        msg += ' · 已到结果或扫描上限，结果可能不完整';
      }
      setStatus(msg, false);
      return result;
    } catch (e) {
      setStatus('搜索失败：' + (e && e.message ? e.message : '读取文件失败'), true);
      return null;
    } finally {
      if (activeToken === token) {
        searchBtn.disabled = false;
        replaceBtn.disabled = false;
      }
    }
  }

  searchBtn.addEventListener('click', () => runSearch());
  queryField.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runSearch();
    }
  });

  replaceBtn.addEventListener('click', async () => {
    const sig = signature();
    if (!lastResult || lastSignature !== sig || confirmSignature !== sig) {
      const result = await runSearch();
      if (!result) {
        return;
      }
      if (!result.matches.length) {
        return;
      }
      if (result.limited) {
        setStatus('匹配结果达到上限，请缩小查询范围后再执行替换。', true);
        return;
      }
      confirmSignature = sig;
      replaceBtn.textContent = '确认替换';
      const hitFiles = new Set(result.matches.map((m) => m.path)).size;
      setStatus('将在 ' + hitFiles + ' 个文件中替换 ' + result.matches.length +
        ' 处（直接写入磁盘）；再次点击「确认替换」执行。', false);
      return;
    }
    confirmSignature = '';
    searchBtn.disabled = true;
    replaceBtn.disabled = true;
    replaceBtn.textContent = '替换中…';
    try {
      const pattern = compileSearchPattern(queryField.value, {
        caseSensitive: caseBox.checked,
        regex: regexBox.checked
      });
      if (state.dirty) {
        await doSave();
      }
      const paths = [];
      for (const match of lastResult.matches) {
        if (!paths.includes(match.path)) {
          paths.push(match.path);
        }
      }
      let total = 0;
      let changedFiles = 0;
      for (const p of paths) {
        const content = await call('fs.read', { projectId: state.project.id, path: p });
        const changed = replaceInText(content, pattern, replaceField.value, { regex: regexBox.checked });
        if (changed.count > 0) {
          await call('fs.write', { projectId: state.project.id, path: p, content: changed.content });
          total += changed.count;
          changedFiles++;
        }
      }
      await loadTree();
      if (state.activePath && paths.includes(state.activePath)) {
        await openFile(state.activePath, true);
      }
      await refreshPreview();
      closeModal();
      toast('已替换 ' + total + ' 处，涉及 ' + changedFiles + ' 个文件', 2800);
    } catch (e) {
      setStatus('替换失败：' + (e && e.message ? e.message : '写入文件失败'), true);
      searchBtn.disabled = false;
      replaceBtn.disabled = false;
      replaceBtn.textContent = '替换全部';
    }
  });

  setTimeout(() => {
    try {
      queryField.focus();
      queryField.select();
    } catch (e) {
      /* ignore */
    }
  }, 30);
}

/** 检查当前打开文件的基础语法（HTML 标签/CSS 花括号/普通 JS 语法），显示可定位的诊断。 */
function runCodeCheck() {
  if (!state.project || !state.activePath) {
    toast('请先打开一个文件');
    return;
  }
  const path = state.activePath;
  const diagnostics = checkSource(path, getValue());
  const wrap = document.createElement('div');
  wrap.className = 'project-search';
  const tip = document.createElement('div');
  tip.className = 'project-search-status';
  tip.textContent = '文件：' + path + ' · 基础检查（HTML 标签/CSS 花括号/普通 JS 语法）；不替代完整 Linter，TypeScript/JSX/模块脚本会跳过 JS 语法检查。';
  wrap.appendChild(tip);
  const host = document.createElement('div');
  host.className = 'project-search-results';
  wrap.appendChild(host);
  if (diagnostics.length === 0) {
    const ok = document.createElement('div');
    ok.className = 'project-search-empty';
    ok.textContent = '未发现基础语法问题。';
    host.appendChild(ok);
    toast('基础语法检查通过', 1600);
  } else {
    for (const diag of diagnostics) {
      const row = document.createElement('div');
      row.className = 'project-search-result';
      const loc = document.createElement('div');
      loc.className = 'project-search-loc';
      loc.textContent = path + ':' + diag.line + ':' + diag.column;
      const msg = document.createElement('div');
      msg.className = 'project-search-preview';
      msg.textContent = diag.message;
      row.appendChild(loc);
      row.appendChild(msg);
      host.appendChild(row);
    }
    log('warn', '基础语法检查：' + path + ' 发现 ' + diagnostics.length + ' 个问题');
  }
  const close = button('关闭', true);
  close.addEventListener('click', closeModal);
  showModal(buildModal('当前文件基础语法检查', wrap, [close]));
}

/** 使用内置 Prettier 2.8.8（MIT）格式化当前文件，写回编辑器和磁盘。 */
async function runFormatCurrent() {
  if (!state.project || !state.activePath) {
    toast('请先打开一个文件');
    return;
  }
  const path = state.activePath;
  const before = getValue();
  let result;
  try {
    result = formatSource(path, before);
  } catch (e) {
    const message = e && e.message ? e.message : '格式化失败';
    toast(message, 3600);
    log('error', message);
    return;
  }
  if (result.content === before) {
    toast('当前文件已经是格式化后的样子', 1800);
    return;
  }
  applyDiffEdit(before, result.content);
  state.content = result.content;
  markDirty(true);
  setSaveState();
  scheduleSave();
  toast('已格式化当前文件（Prettier）', 1800);
  try {
    await doSave();
  } catch (e) {
    // doSave 自身会提示保存失败，这里保留编辑内容，用户可重试或撤销。
  }
}

/** 读取当前项目的文本类文件，供离线补丁同步建立基线/生成差异。 */
async function readProjectTextFilesForSync() {
  if (!state.project) {
    return { files: [], truncated: false };
  }
  const candidates = state.tree.filter((item) => !item.isDir &&
    (Number(item.size) || 0) <= PROJECT_SEARCH_MAX_FILE_BYTES && isSearchableProjectPath(item.path));
  const files = [];
  let totalChars = 0;
  let truncated = candidates.length > PROJECT_SEARCH_MAX_FILES;
  for (let i = 0; i < candidates.length && i < PROJECT_SEARCH_MAX_FILES; i++) {
    try {
      const content = await call('fs.read', { projectId: state.project.id, path: candidates[i].path });
      if (typeof content !== 'string' || content.indexOf('\u0000') >= 0) {
        continue;
      }
      if (totalChars + content.length > PROJECT_SEARCH_MAX_TOTAL_CHARS) {
        truncated = true;
        break;
      }
      files.push({ path: candidates[i].path, content });
      totalChars += content.length;
    } catch (e) {
      truncated = true;
    }
  }
  return { files, truncated };
}

/** 离线 Git 兼容补丁同步：基线存应用沙箱，不上网；补丁可复制到桌面 git apply 或粘贴 git diff 结果。 */
function openSyncDialog() {
  if (!state.project) {
    toast('请先打开一个项目');
    return;
  }
  const projectId = state.project.id;
  const wrap = document.createElement('div');
  wrap.className = 'project-search';
  const tip = document.createElement('div');
  tip.className = 'project-search-status';
  tip.textContent = '离线 Git 补丁同步（不联网）：先在当前项目建立同步基线，之后把本地修改生成统一 diff；桌面仓库用 git apply 应用。也可把桌面 git diff 的补丁粘贴到下方应用。仅处理文本类文件（≤512KB/文件、≤500 文件、≤8MB）。';
  wrap.appendChild(tip);
  const baseStatus = document.createElement('div');
  baseStatus.className = 'project-search-status';
  baseStatus.textContent = '正在读取同步基线…';
  wrap.appendChild(baseStatus);

  const row1 = document.createElement('div');
  row1.className = 'project-search-actions';
  const snapshotBtn = button('建立/更新同步基线', true);
  const exportBtn = button('生成变更补丁');
  const copyBtn = button('复制补丁');
  row1.appendChild(snapshotBtn);
  row1.appendChild(exportBtn);
  row1.appendChild(copyBtn);
  wrap.appendChild(row1);

  const patchArea = document.createElement('textarea');
  patchArea.readOnly = true;
  patchArea.rows = 5;
  patchArea.placeholder = '生成的统一 diff 会显示在这里；点「复制补丁」后在桌面仓库执行 git apply';
  patchArea.style.cssText = 'box-sizing:border-box;width:100%;min-height:84px;font:10px/1.5 var(--mono);white-space:pre;overflow:auto;';
  wrap.appendChild(patchArea);

  const incoming = document.createElement('textarea');
  incoming.rows = 5;
  incoming.placeholder = '在此粘贴桌面 git diff（或由另一端导出的 .patch 内容），然后点「应用传入补丁」';
  incoming.style.cssText = 'box-sizing:border-box;width:100%;min-height:84px;font:10px/1.5 var(--mono);white-space:pre;overflow:auto;';
  wrap.appendChild(incoming);

  const row2 = document.createElement('div');
  row2.className = 'project-search-actions';
  const applyBtn = button('应用传入补丁', true);
  row2.appendChild(applyBtn);
  wrap.appendChild(row2);
  const statusEl = document.createElement('div');
  statusEl.className = 'project-search-status';
  wrap.appendChild(statusEl);
  const reviewEl = document.createElement('div');
  reviewEl.className = 'patch-review hidden';
  wrap.appendChild(reviewEl);
  const closeBtn = button('关闭');
  closeBtn.addEventListener('click', closeModal);
  showModal(buildModal('离线同步 · Git 补丁', wrap, [closeBtn]));

  let baseline = null;
  const setStatus = (text, isError) => {
    statusEl.textContent = text;
    statusEl.classList.toggle('error', !!isError);
  };
  const clearReview = () => {
    reviewEl.innerHTML = '';
    reviewEl.classList.add('hidden');
  };
  /** 结构化展示补丁应用结果：已写回 / 冲突未写回（含原因），比一整段文字更好定位。 */
  const renderReview = (result) => {
    reviewEl.innerHTML = '';
    reviewEl.classList.remove('hidden');
    const head = document.createElement('div');
    head.className = 'patch-review-head';
    head.textContent = '已写回 ' + result.applied.length + ' 个文件 · 冲突未写入 ' + result.conflicts.length + ' 个';
    reviewEl.appendChild(head);
    if (result.applied.length > 0) {
      const section = document.createElement('div');
      section.className = 'patch-review-section';
      const title = document.createElement('div');
      title.className = 'patch-review-title ok';
      title.textContent = '✓ 已写回';
      section.appendChild(title);
      const list = document.createElement('div');
      list.className = 'patch-applied-list';
      for (const item of result.applied) {
        const chip = document.createElement('span');
        const kind = item.type === 'deleted' ? '删除' : (item.type === 'added' ? '新增' : '修改');
        chip.className = 'patch-applied-chip ' + item.type;
        chip.textContent = kind + ' · ' + item.path;
        list.appendChild(chip);
      }
      section.appendChild(list);
      reviewEl.appendChild(section);
    }
    if (result.conflicts.length > 0) {
      const section = document.createElement('div');
      section.className = 'patch-review-section';
      const title = document.createElement('div');
      title.className = 'patch-review-title conflict';
      title.textContent = '⚠ 冲突文件（保持原样，未写入）';
      section.appendChild(title);
      const list = document.createElement('div');
      list.className = 'patch-conflict-list';
      for (const item of result.conflicts) {
        const card = document.createElement('div');
        card.className = 'patch-conflict-card';
        const path = document.createElement('div');
        path.className = 'patch-conflict-path';
        path.textContent = item.path || '(unknown)';
        const reason = document.createElement('div');
        reason.className = 'patch-conflict-reason';
        reason.textContent = item.reason || '与当前文件不匹配';
        card.appendChild(path);
        card.appendChild(reason);
        list.appendChild(card);
      }
      section.appendChild(list);
      const note = document.createElement('div');
      note.className = 'patch-review-note';
      note.textContent = '处理办法：先备份或建立新基线 → 在桌面对比双方改动并手工合并 → 回到应用粘贴重新生成的无冲突补丁，或手动改完后重建基线。冲突解决前基线不会更新。';
      section.appendChild(note);
      reviewEl.appendChild(section);
    }
  };
  incoming.addEventListener('input', () => {
    clearReview();
  });
  const updateBaseStatus = () => {
    if (baseline && baseline.files) {
      baseStatus.textContent = '同步基线：' + new Date(baseline.createdAt || Date.now()).toLocaleString() +
        ' · ' + baseline.files.length + ' 个文本文件';
    } else {
      baseStatus.textContent = '尚未建立同步基线。先保存当前项目状态为基线，后续才能生成可靠的差异补丁。';
    }
  };
  const saveBaselineData = async (data) => {
    await call('sync.baseSave', { projectId: projectId, content: JSON.stringify(data) });
    baseline = data;
    updateBaseStatus();
  };
  (async () => {
    try {
      const raw = await call('sync.baseLoad', { projectId: projectId });
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.files)) {
          baseline = parsed;
        }
      }
    } catch (e) {
      setStatus('读取同步基线失败：' + (e && e.message ? e.message : '数据损坏'), true);
    }
    updateBaseStatus();
  })();

  snapshotBtn.addEventListener('click', async () => {
    snapshotBtn.disabled = true;
    try {
      if (state.dirty) {
        await doSave();
      }
      const current = await readProjectTextFilesForSync();
      if (current.truncated) {
        setStatus('当前项目的文本文件数量或总大小超过同步上限（500 个 / 8MB），未建立基线。', true);
        return;
      }
      await saveBaselineData({ version: 1, createdAt: Date.now(), files: current.files });
      setStatus('已建立同步基线：' + current.files.length + ' 个文本文件。之后修改文件即可生成变更补丁。', false);
      toast('同步基线已更新', 1600);
    } catch (e) {
      setStatus('建立基线失败：' + (e && e.message ? e.message : '无法写入基线'), true);
    } finally {
      snapshotBtn.disabled = false;
    }
  });

  exportBtn.addEventListener('click', async () => {
    if (!baseline || !baseline.files) {
      setStatus('请先建立同步基线', true);
      return;
    }
    exportBtn.disabled = true;
    try {
      if (state.dirty) {
        await doSave();
      }
      const current = await readProjectTextFilesForSync();
      if (current.truncated) {
        setStatus('当前项目的文本文件数量或总大小超过同步上限（500 个 / 8MB），无法生成完整补丁。', true);
        return;
      }
      const result = createProjectPatch(baseline.files, current.files);
      patchArea.value = result.patch || '';
      let msg = result.patch
        ? '已生成补丁：' + result.changed.length + ' 个文件发生变更。点「复制补丁」后，在桌面仓库执行 git apply --whitespace=nowarn（或粘贴到支持 git apply 的编辑器）。'
        : '自上次基线以来没有检测到文本改动。';
      if (result.skippedDeleted.length) {
        msg += ' 注意：' + result.skippedDeleted.length + ' 个被删除的空文件未生成删除补丁。';
      }
      setStatus(msg, false);
    } catch (e) {
      setStatus('生成补丁失败：' + (e && e.message ? e.message : '补丁引擎异常'), true);
    } finally {
      exportBtn.disabled = false;
    }
  });

  copyBtn.addEventListener('click', async () => {
    if (!patchArea.value) {
      setStatus('还没有可复制的补丁，请先点「生成变更补丁」', true);
      return;
    }
    const ok = await clipboardWriteText(patchArea.value);
    setStatus(ok ? '补丁已复制到剪贴板。' : '复制失败：系统剪贴板不可用，请长按文本框手动选择复制。', !ok);
  });

  applyBtn.addEventListener('click', async () => {
    const patchText = incoming.value;
    if (patchText.length > 2 * 1024 * 1024) {
      setStatus('补丁过大（超过 2MB），请拆分为多个补丁。', true);
      return;
    }
    if (!isPatchText(patchText)) {
      setStatus('粘贴内容不像统一 diff 补丁（缺少 --- / +++ / @@ 片段）。', true);
      return;
    }
    clearReview();
    applyBtn.disabled = true;
    try {
      if (state.dirty) {
        await doSave();
      }
      const current = await readProjectTextFilesForSync();
      if (current.truncated) {
        setStatus('当前项目的文本文件数量或总大小超过同步上限，无法安全应用补丁。', true);
        return;
      }
      const result = applyProjectPatch(current.files, patchText, { isAllowedPath: isSearchableProjectPath });
      if (result.applied.length === 0) {
        const first = result.conflicts[0];
        renderReview(result);
        setStatus('补丁未应用：' + (first ? first.path + ' · ' + first.reason : '没有可应用的差异'), true);
        return;
      }
      for (const item of result.applied) {
        if (item.type === 'deleted') {
          await call('fs.remove', { projectId: projectId, path: item.path });
        } else {
          const file = result.files.find((f) => f.path === item.path);
          if (file) {
            await call('fs.write', { projectId: projectId, path: item.path, content: file.content });
          }
        }
      }
      await loadTree();
      const changed = result.applied.map((item) => item.path);
      if (state.activePath && changed.includes(state.activePath)) {
        const stillThere = state.tree.some((item) => !item.isDir && item.path === state.activePath);
        if (stillThere) {
          await openFile(state.activePath, true);
        }
      }
      await refreshPreview();
      renderReview(result);
      if (result.conflicts.length === 0) {
        await saveBaselineData({ version: 1, createdAt: Date.now(), files: result.files });
        incoming.value = '';
        patchArea.value = '';
        setStatus('补丁已应用：' + result.applied.length + ' 个文件已写回；同步基线已更新为当前状态。', false);
        toast('传入补丁已应用', 2000);
      } else {
        const detail = result.conflicts.slice(0, 3).map((c) => c.path + '：' + c.reason).join('；');
        setStatus('已应用 ' + result.applied.length + ' 个文件，另有 ' + result.conflicts.length +
          ' 个文件冲突未写入：' + detail + '。基线未更新，请手动合并后重新建立基线。', true);
      }
    } catch (e) {
      setStatus('应用补丁失败：' + (e && e.message ? e.message : '写入文件失败'), true);
    } finally {
      applyBtn.disabled = false;
    }
  });
}

async function restoreHistorySnapshot(path, snap) {
  if (!state.project || state.activePath !== path) {
    toast('请先打开对应的文件');
    return;
  }
  const current = getValue();
  if (current === snap.content) {
    toast('当前内容与该快照一致');
    closeModal();
    return;
  }
  applyDiffEdit(current, snap.content);
  state.content = snap.content;
  if (path === previewSourcePath()) {
    state.entryHtml = snap.content;
  }
  markDirty(true);
  setSaveState();
  clearTimeout(saveTimer);
  saveTimer = null;
  closeModal();
  await doSave(true);
  if (path === previewSourcePath()) {
    await refreshPreview();
  }
  refreshPropsAfterEdit();
  scheduleDomRefresh();
  toast('已恢复到 ' + formatSnapshotTime(snap.t) + ' 的版本');
}

/* ---------------- 会话恢复 / 未保存草稿 ---------------- */

function readStoredSession() {
  try {
    return parseSession(localStorage.getItem(SESSION_KEY));
  } catch (e) {
    return null;
  }
}

function saveSessionNow() {
  if (!editorSession || !state.project) {
    return;
  }
  editorSession.projectId = state.project.id;
  editorSession.openFiles = state.openFiles.slice();
  editorSession.activePath = state.activePath || null;
  try {
    localStorage.setItem(SESSION_KEY, serializeSession(editorSession));
  } catch (e) {
    /* localStorage 满或不可用时忽略：下次启动就不恢复。 */
  }
}

function scheduleSessionSave() {
  clearTimeout(editorSessionTimer);
  editorSessionTimer = setTimeout(saveSessionNow, 250);
}

function rememberSessionDraft(path, content) {
  if (!editorSession || !path) {
    return;
  }
  setSessionDraft(editorSession, path, content);
  scheduleSessionSave();
}

function forgetSessionDraft(path) {
  if (!editorSession) {
    return;
  }
  clearSessionDraft(editorSession, path);
  scheduleSessionSave();
}

async function openProject(project) {
  flushSave();
  setProject(project);
  visualUndoStack = [];
  visualRedoStack = [];
  projectThemeColor = '';
  $('project-name').textContent = project.name;
  // DW 横屏布局会隐藏 #topbar，把当前项目名放到菜单栏右侧，切换项目后一眼可见。
  const menubarTitle = $('menubar-title');
  if (menubarTitle) {
    menubarTitle.textContent = project.name;
  }
  const sidebarProject = $('sidebar-project-name');
  if (sidebarProject) {
    sidebarProject.textContent = project.name;
  }
  state.dirty = false;
  state.lastSaved = '';
  state.selectedId = null;
  state.propContext = null;
  lastFocus = 'editor';
  closeMenus();
  hideSelectionToolbar();
  resetPreviewZoom();
  const previousSession = readStoredSession();
  await loadTree();
  renderTabs();

  editorSession = createSession(project.id);
  historyData = loadHistoryFor(project.id);
  let restoredActive = null;
  if (previousSession && previousSession.projectId === project.id) {
    const existingFiles = state.tree.filter((item) => !item.isDir).map((item) => item.path);
    const picked = pickExistingOpenFiles(previousSession, existingFiles);
    if (picked.openFiles.length > 0) {
      state.openFiles = picked.openFiles.slice();
      restoredActive = picked.activePath;
      for (const path of state.openFiles) {
        const draft = sessionDraftFor(previousSession, path);
        if (typeof draft === 'string') {
          editorSession.drafts[path] = draft;
        }
      }
    }
  }

  state.previewPath = project.entry;
  if (restoredActive) {
    await openFile(restoredActive);
    toast('已恢复上次打开的标签页', 1200);
  } else {
    await openFile(project.entry);
  }
  await refreshPreview();
  await refreshProjectThemeColor();
  if (state.selectedId) {
    refreshPropsAfterEdit();
  } else {
    clearPropsPanel();
  }
  setSaveState();
  saveSessionNow();
  if (isPhone()) {
    setMode('split');
  }
  loadGuideForCurrentProject();
}

/* ---------------- 文件树 ---------------- */

async function loadTree() {
  if (!state.project) {
    return;
  }
  try {
    state.tree = ((await call('fs.tree', { projectId: state.project.id })) || []).filter((item) => item.path !== 'project.json');
  } catch (e) {
    state.tree = [];
    log('error', '读取文件树失败：' + e.message);
  }
  renderTree();
}

const collapsed = new Set();

function renderTree() {
  const host = $('file-tree');
  host.innerHTML = '';
  if (!state.project) {
    host.appendChild(document.createTextNode('未打开项目'));
    return;
  }
  const items = state.tree.slice().sort((a, b) => {
    if (a.isDir !== b.isDir) {
      return a.isDir ? -1 : 1;
    }
    return a.path.localeCompare(b.path);
  });
  for (const item of items) {
    const depth = item.path.split('/').length - 1;
    const hidden = [...collapsed].some((dir) => item.path.startsWith(dir + '/'));
    if (hidden) {
      continue;
    }
    const row = document.createElement('div');
    row.className = 'tree-item' + (item.isDir ? ' dir' : '') + (item.path === state.activePath ? ' active' : '');
    row.style.paddingLeft = 6 + depth * 12 + 'px';
    const ico = document.createElement('span');
    ico.className = 'ico';
    ico.textContent = item.isDir ? (collapsed.has(item.path) ? '▸' : '▾') : '·';
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = item.name;
    row.appendChild(ico);
    row.appendChild(nm);
    row.addEventListener('click', async () => {
      if (item.isDir) {
        if (collapsed.has(item.path)) {
          collapsed.delete(item.path);
        } else {
          collapsed.add(item.path);
        }
        renderTree();
      } else {
        await openFile(item.path);
      }
    });
    host.appendChild(row);
  }
  if (items.length === 0) {
    host.appendChild(document.createTextNode('空项目'));
  }
}

/* ---------------- 编辑器 / 标签 ---------------- */

function renderTabs() {
  const host = $('tabs');
  host.innerHTML = '';
  for (const path of state.openFiles) {
    const tab = document.createElement('div');
    tab.className = 'tab' + (path === state.activePath ? ' active' : '');
    const nm = document.createElement('span');
    nm.textContent = path;
    tab.appendChild(nm);
    const x = document.createElement('span');
    x.className = 'x';
    x.textContent = '×';
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFile(path);
    });
    tab.appendChild(x);
    tab.addEventListener('click', () => openFile(path));
    host.appendChild(tab);
  }
}

async function closeFile(path) {
  const idx = state.openFiles.indexOf(path);
  if (idx < 0) {
    return;
  }
  if (path === state.activePath && state.dirty) {
    await doSave();
  }
  state.openFiles.splice(idx, 1);
  if (editorSession) {
    clearSessionDraft(editorSession, path);
  }
  if (state.activePath === path) {
    const next = state.openFiles[idx] || state.openFiles[idx - 1] || null;
    if (next) {
      await openFile(next);
    } else {
      state.activePath = null;
      openInEditor('', '');
      setStatusFile(null);
    }
  }
  if (state.previewPath === path) {
    const openHtml = state.openFiles.find((p) => PROPERTY_SOURCE_PATHS.test(p));
    const fallback = (state.activePath && PROPERTY_SOURCE_PATHS.test(state.activePath) ? state.activePath : null)
      || openHtml
      || (state.project ? state.project.entry : null);
    state.previewPath = fallback || null;
    if (fallback) {
      await refreshPreview();
    }
  }
  renderTabs();
  saveSessionNow();
}

async function openFile(path, force) {
  if (!state.project || !path) {
    return;
  }
  if (state.activePath === path && !force) {
    return;
  }
  if (state.dirty) {
    await doSave();
  }
  try {
    const content = await call('fs.read', { projectId: state.project.id, path });
    if (!state.openFiles.includes(path)) {
      state.openFiles.push(path);
    }
    state.activePath = path;
    state.content = content;
    state.lastSaved = content;
    markDirty(false);
    openInEditor(path, content);
    const restoredDraft = editorSession ? sessionDraftFor(editorSession, path) : null;
    if (typeof restoredDraft === 'string' && restoredDraft !== content) {
      state.content = restoredDraft;
      openInEditor(path, restoredDraft);
      scheduleSave();
      toast('已恢复未保存的草稿', 1400);
    } else if (typeof restoredDraft === 'string') {
      clearSessionDraft(editorSession, path);
    }
    setStatusFile(path);
    setSaveState();
    renderTabs();
    renderTree();
    saveSessionNow();
    if (PROPERTY_SOURCE_PATHS.test(path)) {
      state.previewPath = path;
      state.entryHtml = content;
      await refreshPreview();
    }
    scheduleDomRefresh();
    if (isCssDesignerVisible()) {
      refreshCssDesigner(false);
    }
  } catch (e) {
    toast('打开失败：' + friendlyError(e));
  }
}

/* ---------------- 保存 / 预览 ---------------- */

function scheduleSave() {
  markDirty(true);
  setSaveState();
  if (state.activePath) {
    rememberSessionDraft(state.activePath, getValue());
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    doSave();
  }, 700);
}

function flushSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (state.dirty && state.activePath) {
    doSave();
  }
}

async function doSave(skipPreview) {
  if (!state.project || !state.activePath) {
    return;
  }
  if (saving) {
    pendingSave = true;
    return;
  }
  const content = getValue();
  if (content === state.lastSaved) {
    markDirty(false);
    setSaveState();
    forgetSessionDraft(state.activePath);
    return;
  }
  saving = true;
  try {
    await call('fs.write', { projectId: state.project.id, path: state.activePath, content });
    state.lastSaved = content;
    markDirty(false);
    setSaveState();
    forgetSessionDraft(state.activePath);
    rememberHistorySnapshot(state.activePath, content);
    if (state.activePath === previewSourcePath()) {
      state.entryHtml = content;
    }
    if (!skipPreview) {
      schedulePreview();
    }
  } catch (e) {
    log('error', '保存失败：' + e.message);
    toast('保存失败：' + friendlyError(e));
  } finally {
    saving = false;
    if (pendingSave) {
      pendingSave = false;
      doSave();
    }
  }
}

/** 显式点「保存」/按 Ctrl+S：无论有没有改动都给用户一个明确反馈。 */
async function manualSave() {
  if (!state.project || !state.activePath) {
    toast('没有打开的文件');
    return;
  }
  await doSave();
  if (!state.dirty) {
    toast('已保存');
  }
}

/** 应用内浏览器预览前强制落盘，避免看到旧文件。 */
async function saveBeforeBrowser() {
  clearTimeout(saveTimer);
  saveTimer = null;
  for (let i = 0; i < 120 && (saving || pendingSave); i++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (state.dirty && state.activePath) {
    await doSave();
  }
  for (let i = 0; i < 120 && (saving || pendingSave); i++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return !state.dirty;
}

function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    refreshPreview();
  }, 350);
}

async function refreshPreview() {
  if (!state.project) {
    return;
  }
  const path = previewSourcePath();
  if (!path) {
    return;
  }
  try {
    const html = await call('fs.read', { projectId: state.project.id, path });
    state.previewPath = path;
    state.entryHtml = html;
    const info = renderPreview(html, 'app://site/' + state.project.id + '/');
    state.marks = info.marks;
    state.byId = info.byId;
  } catch (e) {
    log('error', '预览失败：' + e.message);
  }
}

/* ---------------- 教学层：新手引导 / 模板教学提示 / 学习记录 ---------------- */

const GUIDE_STORE_PREFIX = 'ws.guide.v1.';
const GUIDE_WELCOME_KEY = 'ws.guide.welcomed.v1';

function guideStorageKey(projectId) {
  return GUIDE_STORE_PREFIX + projectId;
}

function readGuideRecord(projectId, templateId) {
  if (!projectId) {
    return null;
  }
  try {
    const raw = JSON.parse(localStorage.getItem(guideStorageKey(projectId)) || 'null');
    return normalizeGuideState(raw, projectId);
  } catch (e) {
    return null;
  }
}

function saveGuideState() {
  if (!state.project || !guideState) {
    return;
  }
  try {
    localStorage.setItem(guideStorageKey(state.project.id), JSON.stringify(guideState));
  } catch (e) {
    /* 本地存储不可用时仍允许本次会话继续 */
  }
}

/** 每次切换项目时载入（或新建）该项目的新手引导进度。 */
function loadGuideForCurrentProject() {
  guideState = null;
  if (!state.project) {
    if (guideVisible) {
      guidePreparedStep = '';
      renderGuidePanel();
    }
    return;
  }
  const projectId = state.project.id;
  const templateId = state.project.template || '';
  guideState = readGuideRecord(projectId, templateId);
  if (!guideState) {
    guideState = createGuideState(projectId, templateId, Date.now());
  }
  if (templateId) {
    guideState.template = templateId;
    // 从模板创建的项目已经完成「选模板」这一步。
    if (!guideState.done.template) {
      guideState = markGuideStep(guideState, 'template', Date.now());
    }
  }
  saveGuideState();
  if (guideVisible) {
    guidePreparedStep = '';
    renderGuidePanel();
  }
}

function completeGuideStep(stepId) {
  if (!guideState) {
    return;
  }
  if (guideIsComplete(guideState)) {
    return;
  }
  const wasDone = guideState.done && guideState.done[stepId];
  if (wasDone) {
    return;
  }
  guideState = markGuideStep(guideState, stepId, Date.now());
  saveGuideState();
  if (guideVisible) {
    renderGuidePanel();
  }
  if (guideIsComplete(guideState)) {
    toast('🎉 6 步都完成了！你已经能独立做出第一页', 2200);
  }
}

function skipGuideOptional(stepId) {
  if (!guideState) {
    return;
  }
  guideState = skipOptionalStep(guideState, stepId, Date.now());
  saveGuideState();
  if (guideVisible) {
    renderGuidePanel();
  }
}

function buildGuideDemo(stepId) {
  const demo = document.createElement('div');
  demo.className = 'guide-demo guide-demo-' + stepId;
  demo.setAttribute('aria-hidden', 'true');
  if (stepId === 'template') {
    demo.innerHTML = '<div class="demo-cards"><i class="demo-card c1"><b></b><b></b><b></b></i><i class="demo-card c2"><b></b><b></b></i><i class="demo-card c3"><b></b><b></b><b></b></i></div>';
  } else if (stepId === 'text') {
    demo.innerHTML = '<div class="demo-edit"><span class="demo-edit-label">Aa</span><span class="demo-edit-text">把这里改成你的文字</span><span class="demo-caret"></span></div>';
  } else if (stepId === 'color') {
    demo.innerHTML = '<div class="demo-palette"><i class="demo-dot d1"></i><i class="demo-dot d2"></i><i class="demo-dot d3"></i><i class="demo-dot d4"></i><span class="demo-brush"></span></div>';
  } else if (stepId === 'image') {
    demo.innerHTML = '<div class="demo-photo"><i class="demo-sun"></i><i class="demo-mountain m1"></i><i class="demo-mountain m2"></i></div><span class="demo-photo-arrow">↻</span>';
  } else if (stepId === 'preview') {
    demo.innerHTML = '<div class="demo-browser"><span class="demo-window-dots"><i></i><i></i><i></i></span><i class="demo-scan"></i><i class="demo-line l1"></i><i class="demo-line l2"></i><i class="demo-line l3"></i><i class="demo-block"></i></div>';
  } else if (stepId === 'export') {
    demo.innerHTML = '<div class="demo-checks"><span class="demo-check" style="--d:0s">✓ 图片</span><span class="demo-check" style="--d:.22s">✓ 链接</span><span class="demo-check" style="--d:.44s">✓ 标题</span><span class="demo-zip">ZIP</span></div>';
  }
  return demo;
}

function guideClamp(value, min, max) {
  if (max < min) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

function guideRectOfElement(el, clipToFullViewport) {
  if (!el || typeof el.getBoundingClientRect !== 'function') {
    return null;
  }
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) {
    return null;
  }
  if (clipToFullViewport === false) {
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.max(0, r.left);
  const top = Math.max(0, r.top);
  const right = Math.min(vw, r.right);
  const bottom = Math.min(vh, r.bottom);
  if (right - left < 8 || bottom - top < 8) {
    return null;
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function visibleGuideTarget(selector) {
  const nodes = Array.from(document.querySelectorAll(selector));
  for (const el of nodes) {
    const rect = guideRectOfElement(el, true);
    if (rect && rect.width > 8 && rect.height > 8) {
      return rect;
    }
  }
  return null;
}

function guidePreviewElementRect() {
  const iframe = $('preview');
  const project = state.project;
  if (!iframe || !project) {
    return null;
  }
  const id = state.selectedId;
  if (!id) {
    return null;
  }
  let el = null;
  try {
    el = getPreviewElement(id);
  } catch (e) {
    return null;
  }
  if (!el) {
    return null;
  }
  const fr = iframe.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  const iw = (iframe.contentWindow && iframe.contentWindow.innerWidth) || iframe.clientWidth || 1;
  const ih = (iframe.contentWindow && iframe.contentWindow.innerHeight) || iframe.clientHeight || 1;
  if (!iw || !ih || !fr.width || !fr.height) {
    return null;
  }
  const sx = fr.width / iw;
  const sy = fr.height / ih;
  const raw = {
    left: fr.left + er.left * sx, top: fr.top + er.top * sy,
    right: fr.left + er.right * sx, bottom: fr.top + er.bottom * sy
  };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.max(0, raw.left);
  const top = Math.max(0, raw.top);
  const right = Math.min(vw, raw.right);
  const bottom = Math.min(vh, raw.bottom);
  if (right - left < 8 || bottom - top < 8) {
    return null;
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function getGuideTargetRect(stepId) {
  if (!stepId) {
    return null;
  }
  if (stepId === 'text') {
    return guidePreviewElementRect();
  }
  if (stepId === 'color') {
    return visibleGuideTarget('.quick-theme');
  }
  if (stepId === 'image') {
    return visibleGuideTarget('.prop-pick-btn');
  }
  if (stepId === 'preview') {
    return visibleGuideTarget('#btn-refresh') || visibleGuideTarget('#preview-toolbar');
  }
  if (stepId === 'export') {
    return visibleGuideTarget('#btn-export');
  }
  return null;
}

/** 根据实际目标位置动态摆放气泡和聚光圈，适配横屏/竖屏/手机/宽屏不同布局。 */
function positionGuideBubble() {
  const layer = $('guide-layer');
  const bubble = $('guide-bubble');
  const spot = $('guide-spotlight');
  if (!layer || !bubble || !spot || !guideVisible) {
    return;
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 12;
  const gap = 18;
  const complete = !guideState || guideIsComplete(guideState);
  const target = complete ? null : getGuideTargetRect(nextIncompleteStep(guideState));
  guideSpotlightRect = target;
  if (!target) {
    spot.classList.add('hidden');
    bubble.dataset.placement = 'center';
    bubble.style.removeProperty('--guide-arrow');
    const bw = bubble.offsetWidth || 344;
    const bh = bubble.offsetHeight || 230;
    bubble.style.left = Math.round((vw - bw) / 2) + 'px';
    bubble.style.top = Math.round(Math.max(margin, (vh - bh) / 2)) + 'px';
    return;
  }
  const pad = 6;
  const sLeft = Math.max(0, Math.round(target.left - pad));
  const sTop = Math.max(0, Math.round(target.top - pad));
  const sRight = Math.min(vw, Math.round(target.right + pad));
  const sBottom = Math.min(vh, Math.round(target.bottom + pad));
  spot.style.left = sLeft + 'px';
  spot.style.top = sTop + 'px';
  spot.style.width = Math.max(8, sRight - sLeft) + 'px';
  spot.style.height = Math.max(8, sBottom - sTop) + 'px';
  spot.classList.remove('hidden');
  spot.classList.remove('pulse');
  void spot.offsetWidth;
  spot.classList.add('pulse');

  const bw = bubble.offsetWidth || Math.min(360, vw - 24);
  const bh = bubble.offsetHeight || 230;
  const maxLeft = Math.max(margin, vw - bw - margin);
  const maxTop = Math.max(margin, vh - bh - margin);
  const centerX = (target.left + target.right) / 2;
  const centerY = (target.top + target.bottom) / 2;
  const candidates = [
    { p: 'right', left: target.right + gap, top: guideClamp(centerY - bh / 2, margin, maxTop) },
    { p: 'left', left: target.left - gap - bw, top: guideClamp(centerY - bh / 2, margin, maxTop) },
    { p: 'bottom', left: guideClamp(centerX - bw / 2, margin, maxLeft), top: target.bottom + gap },
    { p: 'top', left: guideClamp(centerX - bw / 2, margin, maxLeft), top: target.top - gap - bh }
  ];
  let best = null;
  for (const c of candidates) {
    const inView = c.left >= margin && c.top >= margin && c.left + bw <= vw - margin && c.top + bh <= vh - margin;
    const left = guideClamp(c.left, margin, maxLeft);
    const top = guideClamp(c.top, margin, maxTop);
    const iw = Math.max(0, Math.min(left + bw, target.right) - Math.max(left, target.left));
    const ih = Math.max(0, Math.min(top + bh, target.bottom) - Math.max(top, target.top));
    const overlap = iw * ih;
    const outsideSpace = Math.max(0, target.top - margin) + Math.max(0, bottomSafe(vh, margin) - target.bottom);
    const score = (inView ? 100000000 : 0) + outsideSpace * 10 - overlap * 100;
    if (!best || score > best.score) {
      best = { p: c.p, left, top, score };
    }
  }
  bubble.dataset.placement = best.p;
  bubble.style.left = Math.round(best.left) + 'px';
  bubble.style.top = Math.round(best.top) + 'px';
  // 箭头对准目标中心，但不超出气泡圆角。
  if (best.p === 'left' || best.p === 'right') {
    const arrow = guideClamp(centerY - best.top - 7, 24, Math.max(24, bh - 34));
    bubble.style.setProperty('--guide-arrow', Math.round(arrow) + 'px');
  } else {
    const arrow = guideClamp(centerX - best.left - 8, 24, Math.max(24, bw - 36));
    bubble.style.setProperty('--guide-arrow', Math.round(arrow) + 'px');
  }
}

function bottomSafe(vh, margin) {
  return vh - margin;
}

function stopGuideLayoutLoop() {
  if (guideLayoutTimer) {
    clearInterval(guideLayoutTimer);
    guideLayoutTimer = null;
  }
}

function startGuideLayoutLoop() {
  stopGuideLayoutLoop();
  guideLayoutTimer = setInterval(positionGuideBubble, 180);
}

function guideDotsHtml(currentStepId) {
  const dots = $('guide-dots');
  if (!dots) {
    return;
  }
  dots.innerHTML = '';
  if (!guideState) {
    return;
  }
  const complete = guideIsComplete(guideState);
  for (const step of GUIDE_STEPS) {
    const dot = document.createElement('span');
    dot.className = 'guide-dot' +
      (complete || (guideState.done && guideState.done[step.id]) ? ' done' : '') +
      (guideState.skipped && guideState.skipped[step.id] ? ' skipped' : '') +
      (step.id === currentStepId && !complete ? ' current' : '');
    dots.appendChild(dot);
  }
}

function renderGuidePanel() {
  const body = $('guide-body');
  const layer = $('guide-layer');
  if (!body || !layer) {
    return;
  }
  const stepNo = $('guide-step-no');
  body.innerHTML = '';
  if (!guideState) {
    if (stepNo) stepNo.textContent = '1';
    guideDotsHtml('');
    const empty = document.createElement('div');
    empty.className = 'guide-title';
    empty.textContent = '先创建一个项目';
    const emptyDesc = document.createElement('div');
    emptyDesc.className = 'guide-copy';
    emptyDesc.textContent = '不用写代码，跟着 6 步做出你的第一页。先点下面的按钮打开模板中心，挑一套喜欢的模板。';
    const actions = document.createElement('div');
    actions.className = 'guide-actions';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'guide-action-btn primary';
    open.textContent = '打开模板中心';
    open.addEventListener('click', () => runGuideAction('template'));
    actions.appendChild(open);
    body.appendChild(empty);
    body.appendChild(emptyDesc);
    body.appendChild(actions);
    requestAnimationFrame(positionGuideBubble);
    return;
  }
  const current = nextIncompleteStep(guideState);
  const currentIndex = GUIDE_STEPS.findIndex((s) => s.id === current);
  if (stepNo) {
    stepNo.textContent = String(Math.max(0, currentIndex) + 1);
  }
  guideDotsHtml(current);
  if (guideIsComplete(guideState)) {
    const doneDemo = document.createElement('div');
    doneDemo.className = 'guide-done-demo';
    doneDemo.setAttribute('aria-hidden', 'true');
    doneDemo.innerHTML = '<i></i><i></i><i></i><span>✓</span>';
    const title = document.createElement('div');
    title.className = 'guide-title';
    title.textContent = '第一页完成了！';
    const desc = document.createElement('div');
    desc.className = 'guide-copy';
    desc.textContent = '你已经走过：选模板 → 改文字 → 换主色 → 换图片 → 预览 → 导出。以后想自己改，直接点预览里的文字，或从状态栏「新手引导」再练一次。';
    const actions = document.createElement('div');
    actions.className = 'guide-actions';
    const fin = document.createElement('button');
    fin.type = 'button';
    fin.className = 'guide-action-btn primary';
    fin.textContent = '完成，继续创作';
    fin.addEventListener('click', closeGuide);
    actions.appendChild(fin);
    body.appendChild(doneDemo);
    body.appendChild(title);
    body.appendChild(desc);
    body.appendChild(actions);
    requestAnimationFrame(positionGuideBubble);
    return;
  }
  const step = GUIDE_STEPS.find((s) => s.id === current) || GUIDE_STEPS[0];
  const hasImage = step.id !== 'image' || !!findGuideImageElement();
  const hasText = step.id !== 'text' || !!findGuideTextElement();
  const hasTheme = step.id !== 'color' || !!projectThemeColor;
  let guideTitleText = step.title;
  let guideDescText = step.desc;
  let guideActionText = step.action;
  if (step.id === 'text' && !hasText) {
    guideTitleText = '先加一个标题（h1）';
    guideDescText = '这张白纸还没有文字。点下面的按钮，我先帮你插入一个 h1 大标题和一小段正文，插入后你直接改字就行。';
    guideActionText = '✎ 插入 h1 标题并开始改字';
  } else if (step.id === 'color' && !hasTheme) {
    guideTitleText = '选一个主题色';
    guideDescText = '这个页面还没有主题色。点发光区域里任意一个色块，它会立刻成为整页的主题色，之后可以随时整页更换。';
    guideActionText = '把颜色区域显示出来';
  }
  body.appendChild(buildGuideDemo(step.id));
  const title = document.createElement('div');
  title.className = 'guide-title';
  title.textContent = guideTitleText;
  if (step.optional) {
    const badge = document.createElement('span');
    badge.className = 'guide-optional';
    badge.textContent = '可选';
    title.appendChild(badge);
  }
  body.appendChild(title);
  const desc = document.createElement('div');
  desc.className = 'guide-copy';
  desc.textContent = step.id === 'image' && !hasImage
    ? '这个模板里没有图片元素，所以可以跳过这一步。以后想换图片，可以在空白模板里插入图片再试。'
    : guideDescText;
  body.appendChild(desc);

  const actions = document.createElement('div');
  actions.className = 'guide-actions';
  const primary = document.createElement('button');
  primary.type = 'button';
  primary.className = 'guide-action-btn primary';
  if (step.id === 'image' && !hasImage) {
    primary.textContent = '跳过，下一步';
    primary.addEventListener('click', () => skipGuideOptional('image'));
  } else {
    primary.textContent = guideActionText;
    primary.addEventListener('click', () => runGuideAction(step.id));
  }
  actions.appendChild(primary);
  if (step.optional && hasImage) {
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'guide-action-btn';
    skip.textContent = '先跳过';
    skip.addEventListener('click', () => skipGuideOptional('image'));
    actions.appendChild(skip);
  }
  body.appendChild(actions);
  const temp = getTemplateGuide(guideState.template || (state.project && state.project.template) || '');
  const tip = document.createElement('div');
  tip.className = 'guide-template-tip guide-tip-compact';
  tip.textContent = '模板小贴士 · ' + temp.name + '：' + temp.tip;
  body.appendChild(tip);

  requestAnimationFrame(() => {
    positionGuideBubble();
    if (guideVisible && current && guidePreparedStep !== current + '@' + (state.project ? state.project.id : '')) {
      guidePreparedStep = current + '@' + (state.project ? state.project.id : '');
      prepareGuideStep(current, false);
    }
  });
}

function openGuide(showTip) {
  const layer = $('guide-layer');
  if (!layer) {
    return;
  }
  if (!guideState) {
    loadGuideForCurrentProject();
  }
  guideVisible = true;
  guidePreparedStep = '';
  layer.classList.remove('hidden');
  renderGuidePanel();
  startGuideLayoutLoop();
  if (showTip && !state.project) {
    toast('先创建一个项目，或点下面的按钮打开模板中心', 1800);
  }
}

function closeGuide() {
  const layer = $('guide-layer');
  if (layer) {
    layer.classList.add('hidden');
  }
  const spot = $('guide-spotlight');
  if (spot) {
    spot.classList.add('hidden');
  }
  guideVisible = false;
  guidePreparedStep = '';
  guideSpotlightRect = null;
  stopGuideLayoutLoop();
}

/**
 * 进入某一步时，把真正的操作控件准备好并滚到可见区域，然后由 positionGuideBubble 聚光高亮。
 * 文字步骤直接选中第一段正文并进入内联编辑；颜色步骤打开属性抽屉并滚到主色色板。
 */
async function prepareGuideStep(stepId, force) {
  if (!guideVisible || !state.project || !guideState) {
    return;
  }
  if (stepId === 'template' || stepId === 'export') {
    positionGuideBubble();
    return;
  }
  if (stepId === 'preview') {
    positionGuideBubble();
    return;
  }
  if (stepId === 'color') {
    if (!projectThemeColor) {
      await refreshProjectThemeColor();
    }
    const props = $('props-panel');
    if (props) {
      props.classList.add('open');
    }
    const box = document.querySelector('.quick-theme');
    if (box) {
      try {
        box.scrollIntoView({ block: 'center', inline: 'nearest' });
      } catch (e) {
        /* ignore */
      }
    }
    positionGuideBubble();
    return;
  }
  if (stepId === 'text') {
    try {
      if (state.dirty) {
        await doSave();
      }
      if (state.activePath !== previewSourcePath()) {
        await openPreviewIfNeeded();
      }
      ensureDesignEditingOn();
      const candidate = findGuideTextElement();
      if (!candidate) {
        positionGuideBubble();
        return;
      }
      if (state.selectedId !== candidate.id) {
        onPreviewSelect(candidate.id);
      }
      setTimeout(() => {
        if (!guideVisible || !guideState || nextIncompleteStep(guideState) !== 'text' || state.selectedId !== candidate.id) {
          return;
        }
        const ok = beginInlineEdit(candidate.id);
        if (ok) {
          try {
            const el = getPreviewElement(candidate.id);
            if (el) {
              el.scrollIntoView({ block: 'center', inline: 'center' });
            }
          } catch (e) {
            /* ignore */
          }
        }
        positionGuideBubble();
      }, 620);
    } catch (e) {
      log('error', '准备文字引导失败：' + e.message);
    }
    return;
  }
  if (stepId === 'image') {
    const candidate = findGuideImageElement();
    if (!candidate) {
      positionGuideBubble();
      return;
    }
    try {
      if (state.dirty) {
        await doSave();
      }
      if (state.activePath !== previewSourcePath()) {
        await openPreviewIfNeeded();
      }
      ensureDesignEditingOn();
      if (state.selectedId !== candidate.id) {
        onPreviewSelect(candidate.id);
      }
      setTimeout(() => {
        const props = $('props-panel');
        if (props) {
          props.classList.add('open');
        }
        const btn = document.querySelector('.prop-pick-btn');
        if (btn) {
          try {
            btn.scrollIntoView({ block: 'center', inline: 'nearest' });
          } catch (e) {
            /* ignore */
          }
        }
        positionGuideBubble();
      }, 620);
    } catch (e) {
      log('error', '准备图片引导失败：' + e.message);
    }
  }
}

function resetGuideAndOpen() {
  if (state.project) {
    guideState = createGuideState(state.project.id, state.project.template || '', Date.now());
    if (state.project.template) {
      guideState = markGuideStep(guideState, 'template', Date.now());
    }
    saveGuideState();
  } else {
    guideState = null;
  }
  openGuide(true);
}

function findGuideTextElement() {
  const src = state.entryHtml || '';
  const skip = new Set(['html', 'head', 'body', 'script', 'style', 'title', 'meta', 'link', 'small', 'br', 'hr', 'img', 'input', 'textarea', 'select', 'svg', 'canvas']);
  // 优先选标题/正文，而不是菜单按钮或角标这种次要文字。
  const priority = new Set(['h1', 'h2', 'h3', 'h4', 'p', 'li', 'blockquote', 'figcaption']);
  for (const firstPass of [true, false]) {
    for (const mark of state.marks) {
      if (skip.has(mark.tag) || hasChildTags(src, mark)) {
        continue;
      }
      if (firstPass && !priority.has(mark.tag)) {
        continue;
      }
      const text = getText(src, mark).trim();
      if (text.length >= 2) {
        return mark;
      }
    }
  }
  return null;
}

function findGuideImageElement() {
  for (const mark of state.marks) {
    if (mark.tag === 'img') {
      return mark;
    }
  }
  return null;
}

function findGuideHeadingElement() {
  const src = state.entryHtml || '';
  for (const tag of ['h1', 'h2', 'h3', 'h4']) {
    for (const mark of state.marks) {
      if (mark.tag === tag && !hasChildTags(src, mark) && getText(src, mark).trim().length >= 2) {
        return mark;
      }
    }
  }
  return null;
}

/**
 * 空白模板没有可编辑文字时，帮用户插入一个带样式示例的 h1 和一段正文，
 * 随后选中 h1 并直接进入内联编辑。插入本身可撤销。
 */
async function insertGuideHeadingAndStartEdit() {
  if (!state.project) {
    return;
  }
  try {
    if (state.dirty) {
      await doSave();
    }
    if (state.activePath !== previewSourcePath()) {
      await openPreviewIfNeeded();
    }
    ensureDesignEditingOn();
    const src = getValue();
    const bodyOpen = /<body[^>]*>/i.exec(src);
    if (!bodyOpen) {
      toast('当前页面没有 <body> 标签，请在源码里先补全页面结构');
      return;
    }
    if (!findGuideHeadingElement()) {
      const block = '\n  <h1 style="font-size: 40px; line-height: 1.2; margin: 24px 0 12px;">在这里写下标题</h1>'
        + '\n  <p style="font-size: 16px; line-height: 1.7; margin: 0 0 16px;">这是你的第一段文字，点一下就能修改。</p>\n';
      const at = bodyOpen.index + bodyOpen[0].length;
      const next = src.slice(0, at) + block + src.slice(at);
      const path = previewSourcePath();
      applyDiffEdit(src, next);
      state.entryHtml = next;
      markDirty(true);
      setSaveState();
      clearTimeout(saveTimer);
      saveTimer = null;
      await doSave(true);
      recordVisualHistory('插入示例标题和正文', [{ path, before: src, after: next }]);
      await refreshPreview();
      scheduleDomRefresh();
      await new Promise((resolve) => setTimeout(resolve, 450));
    }
    const candidate = findGuideHeadingElement() || findGuideTextElement();
    if (!candidate) {
      toast('标题已插入，但还没找到可编辑的文字，请点预览里的标题再试一次');
      return;
    }
    guidePreparedStep = 'text@' + state.project.id;
    onPreviewSelect(candidate.id);
    await new Promise((resolve) => setTimeout(resolve, 620));
    if (!guideVisible || !guideState || nextIncompleteStep(guideState) !== 'text' || state.selectedId !== candidate.id) {
      return;
    }
    const ok = beginInlineEdit(candidate.id);
    if (ok) {
      try {
        const el = getPreviewElement(candidate.id);
        if (el) {
          el.scrollIntoView({ block: 'center', inline: 'center' });
        }
      } catch (e) {
        /* ignore */
      }
      toast('已插入 h1 标题，绿色框里的字可以直接改，按回车保存', 2600);
    } else {
      toast('已插入 h1 标题并选中，请在「属性」面板里修改文字', 2200);
    }
    renderGuidePanel();
  } catch (e) {
    log('error', '插入标题失败：' + e.message);
    toast('插入标题失败：' + friendlyError(e));
  }
}

function ensureDesignEditingOn() {
  setMode('split');
  if (!state.designMode) {
    state.designMode = true;
    designEnabled_(true);
    const btn = $('btn-design');
    if (btn) {
      btn.classList.add('active');
    }
  }
}

async function runGuideAction(stepId) {
  if (guideBusy) {
    return;
  }
  if (stepId === 'template') {
    openNativeTemplateCenter();
    return;
  }
  if (!state.project) {
    toast('请先创建一个项目');
    return;
  }
  guideBusy = true;
  try {
    if (stepId === 'text') {
      if (!findGuideTextElement()) {
        await insertGuideHeadingAndStartEdit();
        return;
      }
      guidePreparedStep = 'text@' + state.project.id;
      await prepareGuideStep('text', true);
    } else if (stepId === 'color') {
      await refreshProjectThemeColor();
      guidePreparedStep = 'color@' + state.project.id;
      await prepareGuideStep('color', true);
      if (guideVisible) {
        renderGuidePanel();
      }
    } else if (stepId === 'image') {
      if (!findGuideImageElement()) {
        toast('这个模板没有图片元素，可以跳过这一步');
        return;
      }
      if (!state.selectedId || !isSelectedImage()) {
        await prepareGuideStep('image', true);
        await new Promise((resolve) => setTimeout(resolve, 720));
      }
      if (isSelectedImage()) {
        await pickImageForSelected();
      }
    } else if (stepId === 'preview') {
      if (state.dirty) {
        await doSave();
      }
      await refreshPreview();
      completeGuideStep('preview');
      toast('预览已刷新，现在看到的就是最新效果');
    } else if (stepId === 'export') {
      await exportZip();
    }
  } catch (e) {
    log('error', '新手引导动作失败：' + e.message);
    toast('这一步没有完成：' + friendlyError(e));
  } finally {
    guideBusy = false;
  }
}

function isSelectedImage() {
  if (!state.selectedId) {
    return false;
  }
  const mark = state.byId.get(state.selectedId);
  return !!(mark && mark.tag === 'img');
}

function showGuideWelcome() {
  if (guideWelcomeModalOpen) {
    return;
  }
  guideWelcomeModalOpen = true;
  const wrap = document.createElement('div');
  wrap.className = 'guide-welcome';
  const lead = document.createElement('p');
  lead.textContent = '不用写代码，跟着 6 步做出你的第一页。每一步会自动打勾，随时可关闭，也能从「帮助 → 新手引导」再打开。';
  wrap.appendChild(lead);
  const grid = document.createElement('div');
  grid.className = 'guide-welcome-grid';
  for (let i = 0; i < GUIDE_STEPS.length; i++) {
    const step = GUIDE_STEPS[i];
    const card = document.createElement('div');
    card.className = 'guide-welcome-card';
    card.appendChild(buildGuideDemo(step.id));
    const label = document.createElement('span');
    label.className = 'guide-welcome-label';
    label.textContent = (i + 1) + '. ' + step.title.replace('（可选）', '');
    if (step.optional) {
      const badge = document.createElement('span');
      badge.className = 'guide-optional';
      badge.textContent = '可选';
      label.appendChild(badge);
    }
    card.appendChild(label);
    grid.appendChild(card);
  }
  wrap.appendChild(grid);
  const later = button('先自己看看');
  later.addEventListener('click', () => {
    try {
      localStorage.setItem(GUIDE_WELCOME_KEY, '1');
    } catch (e) {
      /* ignore */
    }
    guideWelcomeModalOpen = false;
    closeModal();
  });
  const start = button('开始 6 步引导', true);
  start.addEventListener('click', () => {
    try {
      localStorage.setItem(GUIDE_WELCOME_KEY, '1');
    } catch (e) {
      /* ignore */
    }
    guideWelcomeModalOpen = false;
    closeModal();
    openGuide(true);
  });
  showModal(buildModal('欢迎使用垒页台WebPro', wrap, [later, start]));
}

function maybeShowFirstRunGuide() {
  try {
    if (localStorage.getItem(GUIDE_WELCOME_KEY) === '1') {
      return;
    }
  } catch (e) {
    /* ignore */
  }
  showGuideWelcome();
}

function openLearningRecordDialog() {
  const wrap = document.createElement('div');
  wrap.className = 'learning-record';
  const records = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(GUIDE_STORE_PREFIX)) {
        continue;
      }
      const projectId = key.slice(GUIDE_STORE_PREFIX.length);
      const rec = normalizeGuideState(JSON.parse(localStorage.getItem(key) || 'null'), projectId);
      if (rec) {
        records.push(rec);
      }
    }
  } catch (e) {
    /* ignore broken records */
  }
  records.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (records.length === 0) {
    wrap.appendChild(document.createTextNode('还没有学习记录。打开「新手引导」走完第一步，这里就会记录每个模板的练习进度。'));
  } else {
    const tip = document.createElement('p');
    tip.textContent = '学习记录保存在本机，只记录步骤完成情况，不上传。';
    wrap.appendChild(tip);
    for (const rec of records) {
      const project = state.projects.find((p) => p.id === rec.projectId);
      const name = project ? project.name : rec.projectId;
      const template = getTemplateGuide(rec.template).name;
      const row = document.createElement('div');
      row.className = 'learning-row';
      const left = document.createElement('div');
      left.className = 'learning-row-main';
      left.appendChild(document.createTextNode(name));
      const meta = document.createElement('div');
      meta.className = 'learning-row-meta';
      const dt = new Date(rec.updatedAt || rec.startsAt || Date.now());
      const dateText = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
      meta.textContent = template + ' · 更新于 ' + dateText;
      left.appendChild(meta);
      const right = document.createElement('div');
      right.className = 'learning-row-progress';
      right.textContent = guideCompletedCount(rec) + ' / ' + GUIDE_STEPS.length + (guideIsComplete(rec) ? ' ✓' : '');
      row.appendChild(left);
      row.appendChild(right);
      wrap.appendChild(row);
    }
  }
  const close = button('关闭');
  close.addEventListener('click', closeModal);
  showModal(buildModal('学习记录', wrap, [close]));
}

/* ---------------- 设计模式 ---------------- */

function visualThemeContext() {
  return {
    primary: projectThemeColor,
    canUndo: visualUndoStack.length > 0,
    canRedo: visualRedoStack.length > 0,
    undoLabel: visualUndoStack.length > 0 ? visualUndoStack[visualUndoStack.length - 1].label : '',
    redoLabel: visualRedoStack.length > 0 ? visualRedoStack[visualRedoStack.length - 1].label : ''
  };
}

/** 扫描项目 CSS/HTML，刷新「项目主色」缓存（只读本地文本）。 */
async function refreshProjectThemeColor() {
  if (!state.project) {
    projectThemeColor = '';
    return '';
  }
  try {
    const current = await readProjectTextFilesForSync();
    const found = findThemeColor(current.files);
    projectThemeColor = found ? found.color : '';
  } catch (e) {
    projectThemeColor = '';
  }
  return projectThemeColor;
}

function recordVisualHistory(label, changes) {
  const list = (changes || []).filter((c) => c && c.before !== c.after);
  if (list.length === 0) {
    return;
  }
  visualUndoStack.push({ label, changes: list, at: Date.now() });
  if (visualUndoStack.length > 20) {
    visualUndoStack.shift();
  }
  visualRedoStack = [];
}

async function writeVisualChanges(changes, key) {
  for (const change of changes) {
    await call('fs.write', { projectId: state.project.id, path: change.path, content: change[key] });
  }
}

/** 跨文件可视化修改（主题色/撤销/重做）后，让文件树、编辑器、预览、属性面板同步刷新。 */
async function refreshAfterVisualHistory() {
  if (!state.project) {
    return;
  }
  await loadTree();
  const active = state.activePath;
  if (active && state.tree.some((item) => !item.isDir && item.path === active)) {
    state.dirty = false;
    await openFile(active, true);
  } else if (active && !state.tree.some((item) => !item.isDir && item.path === active)) {
    const fallback = state.project.entry && state.tree.some((item) => !item.isDir && item.path === state.project.entry)
      ? state.project.entry : (state.tree.find((item) => !item.isDir) || {}).path;
    if (fallback) {
      await openFile(fallback, true);
    }
  }
  await refreshProjectThemeColor();
  if (state.activePath && PROPERTY_SOURCE_PATHS.test(state.activePath)) {
    const src = getValue();
    const info = annotateHtml(src);
    const mark = state.selectedId ? info.byId.get(state.selectedId) : null;
    if (mark) {
      state.propContext = { source: 'preview', path: state.activePath, id: mark.id };
      renderPropsPanel($('props-body'), mark, src,
        state.activePath === previewSourcePath() ? getPreviewElement(mark.id) : null,
        onDesignEdit, visualThemeContext());
      $('props-tag').textContent = '<' + mark.tag + '>';
    } else {
      clearPropsPanel();
    }
  } else {
    clearPropsPanel();
  }
  await refreshPreview();
  scheduleDomRefresh();
  saveSessionNow();
}

async function applyVisualHistoryUndoRedo(from, to) {
  if (!state.project) {
    return;
  }
  const item = from.pop();
  if (!item) {
    toast('没有可撤销或重做的可视化修改');
    return;
  }
  try {
    if (state.dirty) {
      await doSave();
    }
    const isUndo = from === visualUndoStack;
    await writeVisualChanges(item.changes, isUndo ? 'before' : 'after');
    to.push(item);
    await refreshAfterVisualHistory();
    toast((isUndo ? '已撤销：' : '已重做：') + item.label);
  } catch (e) {
    from.push(item);
    log('error', '可视化撤销/重做失败：' + e.message);
    toast('撤销/重做失败：' + friendlyError(e));
  }
}

async function undoVisualEdit() {
  await applyVisualHistoryUndoRedo(visualUndoStack, visualRedoStack);
}

async function redoVisualEdit() {
  await applyVisualHistoryUndoRedo(visualRedoStack, visualUndoStack);
}

/**
 * 空白页/无主色页面的起始主题色：给第一个标题写入颜色并记为项目主色。
 * 页面只有这一处颜色时，findThemeColor 会把它识别为主色；之后即可整页替换。
 */
async function applyStarterThemeColor(newColor) {
  if (!state.project) {
    return;
  }
  try {
    if (state.dirty) {
      await doSave();
    }
    if (state.activePath !== previewSourcePath()) {
      await openPreviewIfNeeded();
    }
    ensureDesignEditingOn();
    let src = getValue();
    let info = annotateHtml(src);
    let mark = null;
    for (const tag of ['h1', 'h2', 'h3', 'h4']) {
      mark = info.marks.find((m) => m.tag === tag && !hasChildTags(src, m) && getText(src, m).trim().length >= 2) || null;
      if (mark) {
        break;
      }
    }
    if (!mark) {
      const fallback = findGuideTextElement();
      if (fallback) {
        mark = info.byId.get(fallback.id) || fallback;
      }
    }
    if (!mark) {
      await insertGuideHeadingAndStartEdit();
      await new Promise((resolve) => setTimeout(resolve, 700));
      src = getValue();
      info = annotateHtml(src);
      for (const tag of ['h1', 'h2', 'h3', 'h4']) {
        mark = info.marks.find((m) => m.tag === tag && !hasChildTags(src, m) && getText(src, m).trim().length >= 2) || null;
        if (mark) {
          break;
        }
      }
      if (!mark) {
        toast('还没有可以设颜色的标题，请先点「插入 h1 标题并开始改字」');
        return;
      }
    }
    const path = previewSourcePath();
    const next = setStyle(src, mark, { color: newColor });
    if (next === src) {
      projectThemeColor = newColor;
      completeGuideStep('color');
      toast('标题已经是这个颜色，可以再点其它色块整页更换');
      return;
    }
    applyDiffEdit(src, next);
    state.entryHtml = next;
    markDirty(true);
    setSaveState();
    clearTimeout(saveTimer);
    saveTimer = null;
    await doSave(true);
    recordVisualHistory('创建主题色 ' + newColor, [{ path, before: src, after: next }]);
    projectThemeColor = newColor;
    state.selectedId = mark.id;
    state.propContext = { source: 'preview', path, id: mark.id };
    await refreshAfterVisualHistory();
    completeGuideStep('color');
    toast('已把标题设成主题色 ' + newColor + '，之后点色块可整页换，可按撤销还原', 2400);
  } catch (e) {
    log('error', '创建主题色失败：' + e.message);
    toast('创建主题色失败：' + friendlyError(e));
  }
}

/**
 * 整页更换主色：在当前 CSS/HTML 中把所有精确匹配 projectThemeColor 的字面量替换为新颜色。
 * 这是一次可视化修改，可点属性面板的「撤销」整体还原。
 */
async function applyProjectThemeColor(newColor) {
  if (!state.project) {
    return;
  }
  if (state.dirty) {
    await doSave();
  }
  await loadTree();
  const current = await readProjectTextFilesForSync();
  if (!projectThemeColor) {
    await refreshProjectThemeColor();
  }
  if (!projectThemeColor) {
    await applyStarterThemeColor(newColor);
    return;
  }
  const oldColor = projectThemeColor;
  const result = replaceColorInFiles(current.files, oldColor, newColor);
  if (result.changes.length === 0) {
    toast('没有找到可替换的主色，可能页面使用了渐变或固定图片');
    return;
  }
  try {
    await writeVisualChanges(result.changes, 'after');
    projectThemeColor = newColor;
    recordVisualHistory('更换项目主色 ' + oldColor + ' → ' + newColor, result.changes);
    await refreshAfterVisualHistory();
    toast('已把项目主色 ' + oldColor + ' 换成 ' + newColor + '，可按撤销还原');
    completeGuideStep('color');
  } catch (e) {
    log('error', '更换主色失败：' + e.message);
    toast('更换主色失败：' + friendlyError(e));
  }
}

async function pickImageForSelected() {
  if (!state.project || !state.selectedId) {
    toast('请先在预览里选中一张图片');
    return;
  }
  try {
    if (state.dirty) {
      await doSave();
    }
    const task = await runZipTask('image.importStart', { projectId: state.project.id });
    const result = task && task.data ? task.data : null;
    if (!result || !result.path) {
      throw new Error('没有拿到图片文件');
    }
    await loadTree();
    await onDesignEdit({ type: 'attr', key: 'src', value: result.path });
    completeGuideStep('image');
  } catch (e) {
    const message = friendlyError(e);
    if (message === '已取消选择。' || /取消/.test(message)) {
      toast('已取消选择图片');
      return;
    }
    log('error', '选择图片失败：' + e.message);
    toast('选择图片失败：' + message);
  }
}

function clearPropsPanel(message) {
  $('props-tag').textContent = '未选中';
  renderPropsPanel($('props-body'), null, '', null, onDesignEdit, visualThemeContext());
  const hint = $('props-body').querySelector('.empty-hint');
  if (hint && message) {
    hint.textContent = message;
  }
}

function onPreviewSelect(id) {
  lastFocus = 'preview';
  state.selectedId = id;
  state.propContext = { source: 'preview', path: previewSourcePath() || '', id };
  const mark = state.byId.get(id);
  if (!mark) {
    return;
  }
  const line = state.entryHtml.slice(0, mark.start).split('\n').length;
  console.log('[ws] select id=' + id + ' tag=' + mark.tag + ' line=' + line);
  openPreviewIfNeeded().then(() => {
    revealOffset(state.entryHtml, mark.start, mark.tagEnd);
    const element = getPreviewElement(id);
    renderPropsPanel($('props-body'), mark, state.entryHtml, element, onDesignEdit, visualThemeContext());
    $('props-tag').textContent = '<' + mark.tag + '>';
    if (window.matchMedia('(max-width: 839px)').matches) {
      $('props-panel').classList.add('open');
    }
  });
}

/** 预览里双击改字或属性面板「直接在预览里改字」保存后的回调。 */
async function onPreviewInlineText(id, text) {
  if (!state.project || typeof text !== 'string') {
    return;
  }
  const path = previewSourcePath();
  if (!path) {
    return;
  }
  const info = annotateHtml(state.entryHtml || '');
  const mark = info.byId.get(id);
  if (!mark) {
    return;
  }
  state.selectedId = id;
  state.propContext = { source: 'preview', path, id };
  await onDesignEdit({ type: 'text', value: text });
}

const PROPERTY_SOURCE_PATHS = /\.html?$/i;

/** 实时预览当前展示的 HTML 文件；打开新的 HTML 后会切换到它。 */
function previewSourcePath() {
  if (!state.project) {
    return null;
  }
  return state.previewPath || state.project.entry || null;
}

function encodeProjectPath(path) {
  return String(path).split('/').map((piece) => encodeURIComponent(piece)).join('/');
}

function browserUrlForPath(path) {
  return 'app://site/' + state.project.id + '/' + encodeProjectPath(path);
}

function setBrowserAddress(text) {
  const el = $('browser-address');
  if (el) {
    el.textContent = text;
  }
}

async function openInAppBrowser() {
  if (!state.project) {
    toast('请先打开项目');
    return;
  }
  const path = previewSourcePath();
  if (!path || !/\.html?$/i.test(path)) {
    toast('没有可预览的 HTML 页面');
    return;
  }
  if (browserViewOpen) {
    return;
  }
  const saved = await saveBeforeBrowser();
  if (!saved) {
    toast('保存失败，未打开浏览器');
    return;
  }
  closeCodePopup();
  hideSelectionToolbar();
  closeMenus();
  try {
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
  } catch (e) {
    /* ignore */
  }
  browserInitialPath = path;
  browserCurrentPath = path;
  browserViewOpen = true;
  $('browser-view').classList.remove('hidden');
  document.body.classList.add('browser-open');
  reportNativeModeBar();
  reportNativeShortcutBar();
  setBrowserAddress(browserUrlForPath(path));
  $('browser-frame').src = browserUrlForPath(path) + '?t=' + Date.now();
}

function closeInAppBrowser() {
  if (!browserViewOpen) {
    return;
  }
  browserViewOpen = false;
  $('browser-frame').src = 'about:blank';
  $('browser-view').classList.add('hidden');
  document.body.classList.remove('browser-open');
  browserInitialPath = '';
  browserCurrentPath = '';
  reportNativeModeBar();
  reportNativeShortcutBar();
  setTimeout(() => {
    try {
      refreshLayout();
      applyDevice();
    } catch (e) {
      /* ignore */
    }
  }, 30);
}

function refreshInAppBrowser() {
  if (!browserViewOpen) {
    return;
  }
  const path = browserCurrentPath || browserInitialPath;
  if (!path) {
    return;
  }
  $('browser-frame').src = browserUrlForPath(path) + '?t=' + Date.now();
}

function onBrowserFrameLoad() {
  if (!browserViewOpen || !state.project) {
    return;
  }
  const frame = $('browser-frame');
  let href = '';
  try {
    href = frame.contentWindow.location.href;
  } catch (e) {
    href = '';
  }
  if (!href || href === 'about:blank') {
    return;
  }
  const prefix = 'app://site/' + state.project.id + '/';
  if (href.startsWith(prefix)) {
    let rest = href.substring(prefix.length);
    const q = rest.indexOf('?');
    if (q >= 0) {
      rest = rest.substring(0, q);
    }
    const h = rest.indexOf('#');
    if (h >= 0) {
      rest = rest.substring(0, h);
    }
    let decoded = rest;
    try {
      decoded = rest.split('/').map((part) => decodeURIComponent(part)).join('/');
    } catch (e) {
      /* ignore */
    }
    browserCurrentPath = decoded;
    setBrowserAddress('app://site/' + state.project.id + '/' + decoded);
  } else {
    browserCurrentPath = '';
    setBrowserAddress(href);
  }
}

function initBrowserView() {
  const closeBtn = $('browser-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', closeInAppBrowser);
  }
  const refreshBtn = $('browser-refresh');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', refreshInAppBrowser);
  }
  const frame = $('browser-frame');
  if (frame) {
    frame.addEventListener('load', onBrowserFrameLoad);
  }
}

function scheduleCodePropsSync() {
  clearTimeout(codeSyncTimer);
  codeSyncTimer = setTimeout(syncPropsFromCode, 140);
}

/** 代码视图：根据光标所在位置找到所在的 HTML 元素，并刷新属性检查器。 */
function syncPropsFromCode() {
  if (!state.project || lastFocus !== 'editor') {
    return;
  }
  if (!state.activePath || !PROPERTY_SOURCE_PATHS.test(state.activePath)) {
    if (state.propContext && state.propContext.source === 'code') {
      state.propContext = null;
      state.selectedId = null;
      clearPropsPanel('属性检查器只支持 HTML 文件');
    }
    return;
  }
  const src = getValue();
  const offset = cursorOffset();
  const info = annotateHtml(src);
  let best = null;
  for (const mark of info.marks) {
    const end = mark.closeEnd > 0 ? mark.closeEnd : mark.tagEnd;
    if (mark.start <= offset && offset < end) {
      if (!best || (mark.depth || 0) >= (best.depth || 0)) {
        best = mark;
      }
    }
  }
  if (!best) {
    if (state.propContext && state.propContext.source === 'code') {
      state.propContext = null;
      state.selectedId = null;
      clearPropsPanel('把光标放到 HTML 元素上，这里会显示它的属性');
    }
    return;
  }
  state.selectedId = best.id;
  state.propContext = { source: 'code', path: state.activePath, id: best.id };
  const el = state.activePath === previewSourcePath() ? getPreviewElement(best.id) : null;
  renderPropsPanel($('props-body'), best, src, el, onDesignEdit, visualThemeContext());
  $('props-tag').textContent = '<' + best.tag + '>';
}

function getPreviewElement(id) {
  const iframe = $('preview');
  const doc = iframe.contentDocument;
  return doc ? doc.querySelector('[data-ws-id="' + id + '"]') : null;
}

async function openPreviewIfNeeded() {
  if (!state.project) {
    return;
  }
  const path = previewSourcePath();
  if (!path) {
    return;
  }
  if (state.activePath !== path) {
    await openFile(path);
  }
  if (state.dirty) {
    await doSave();
  }
}

function refreshPropsAfterEdit() {
  const ctx = state.propContext;
  if (!ctx || !state.project) {
    return;
  }
  const path = ctx.path || previewSourcePath();
  if (state.activePath !== path) {
    return;
  }
  const src = getValue();
  const info = annotateHtml(src);
  const mark = info.byId.get(state.selectedId);
  if (!mark) {
    clearPropsPanel();
    return;
  }
  const el = path === previewSourcePath() ? getPreviewElement(mark.id) : null;
  renderPropsPanel($('props-body'), mark, src, el, onDesignEdit, visualThemeContext());
  $('props-tag').textContent = '<' + mark.tag + '>';
  if (el) {
    selectById(mark.id);
  }
}

async function onDesignEdit(edit) {
  if (!state.project) {
    return;
  }
  if (edit.type === 'undoVisual') {
    await undoVisualEdit();
    return;
  }
  if (edit.type === 'redoVisual') {
    await redoVisualEdit();
    return;
  }
  if (edit.type === 'themeColor') {
    await applyProjectThemeColor(edit.value);
    return;
  }
  if (edit.type === 'pickImage') {
    await pickImageForSelected();
    return;
  }
  if (!state.selectedId) {
    return;
  }
  const ctx = state.propContext;
  const path = ctx && ctx.path ? ctx.path : previewSourcePath();
  if (state.activePath !== path) {
    await openFile(path);
  }
  if (edit.type === 'inlineEdit') {
    if (!state.designMode) {
      toast('请先切到「拆分」或「实时视图」，再在预览里直接改字');
      return;
    }
    if (!beginInlineEdit(state.selectedId)) {
      toast('这个元素还包含其他标签，请点选里面的文字，或在这里修改文字内容');
    }
    return;
  }
  const src = getValue();
  const info = annotateHtml(src);
  const mark = info.byId.get(state.selectedId);
  if (!mark) {
    toast('元素已变化，请重新选择');
    return;
  }
  console.log('[ws] design edit ' + JSON.stringify(edit));
  let next = src;
  try {
    if (edit.type === 'attr') {
      const value = edit.key === 'class' ? normalizeClassValue(edit.value) : edit.value;
      next = value ? setAttr(next, mark, edit.key, value) : removeAttr(next, mark, edit.key);
    } else if (edit.type === 'style') {
      next = edit.value ? setStyle(next, mark, { [edit.key]: edit.value }) : removeStyleProp(next, mark, edit.key);
    } else if (edit.type === 'clearStyle') {
      next = removeAttr(next, mark, 'style');
    } else if (edit.type === 'text') {
      const replaced = setText(next, mark, edit.value);
      if (replaced === null) {
        toast('该元素包含子元素，请直接在源码中修改文本');
        return;
      }
      next = replaced;
    } else if (edit.type === 'tag') {
      const replaced = setTag(next, mark, edit.value);
      if (replaced === null) {
        toast('无法变更该元素的标签');
        return;
      }
      next = replaced;
    }
  } catch (e) {
    toast('修改失败：' + friendlyError(e));
    return;
  }
  if (next === src) {
    return;
  }
  applyDiffEdit(src, next);
  if (path === previewSourcePath()) {
    state.entryHtml = next;
  }
  markDirty(true);
  setSaveState();
  clearTimeout(saveTimer);
  saveTimer = null;
  await doSave(true);
  if (path === previewSourcePath()) {
    await refreshPreview();
  }
  const labels = { text: '修改文字', style: '修改样式', attr: '修改属性', tag: '修改标签', clearStyle: '清除内联样式' };
  recordVisualHistory(labels[edit.type] || '修改页面', [{ path, before: src, after: next }]);
  refreshPropsAfterEdit();
  scheduleDomRefresh();
  if (edit.type === 'text') {
    completeGuideStep('text');
  }
}

/* ---------------- 设备预览 ---------------- */

const DEVICE_SIZES = {
  phone: [390, 844],
  tablet: [1024, 768],
  desktop: [1440, 900]
};

let previewUserZoom = 1;
let lastBaseScale = 1;
let lastFrameW = 0;
let lastFrameH = 0;

function clampValue(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function resetPreviewZoom() {
  previewUserZoom = 1;
}

/** 缩放的是预览页面内容（网页内缩放），不是设备窗口本身。 */
function applyPreviewContentZoom() {
  try {
    const iframe = $('preview');
    const doc = iframe && iframe.contentDocument;
    if (doc && doc.documentElement) {
      if (Math.abs(previewUserZoom - 1) < 0.001) {
        doc.documentElement.style.removeProperty('zoom');
      } else {
        doc.documentElement.style.setProperty('zoom', String(previewUserZoom));
      }
    }
  } catch (e) {
    /* ignore */
  }
  const zoomBtn = $('btn-zoom-reset');
  if (zoomBtn) {
    zoomBtn.textContent = Math.round(previewUserZoom * 100) + '%';
  }
}

window.__wsZoom = function () {
  return previewUserZoom;
};
window.__wsPreviewGesture = function (g) {
  if (!g) {
    return;
  }
  if (g.type === 'pinch' && g.scale) {
    const next = (g.startZoom || previewUserZoom) * g.scale;
    previewUserZoom = clampValue(next, 0.25, 5);
    applyPreviewContentZoom();
  }
};

const DEVICE_LABELS = {
  fit: '自适应',
  phone: '手机',
  tablet: '平板',
  desktop: '2in1'
};

function applyDevice() {
  const stage = $('stage');
  const frame = $('device-frame');
  if (!stage || !frame) {
    return;
  }
  const select = $('device-select');
  if (select && select.value !== state.device) {
    select.value = state.device;
  }
  const rect = stage.getBoundingClientRect();
  const cs = getComputedStyle(stage);
  const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  const availW = Math.max(120, rect.width - padX);
  const availH = Math.max(100, rect.height - padY);
  let w;
  let h;
  let baseScale = 1;
  if (state.device === 'fit') {
    w = availW;
    h = availH;
    baseScale = 1;
    $('preview-size').textContent = '自适应';
  } else {
    const size = DEVICE_SIZES[state.device] || DEVICE_SIZES.phone;
    w = size[0];
    // 手机/平板/2in1 固定模式不再缩成完整的“整机小窗”：
    // 保持该模式的页面宽度（所以响应式布局仍不同），再放大/缩小铺满整个预览区。
    baseScale = availW / w;
    h = availH / baseScale;
    $('preview-size').textContent = '宽 ' + w + ' · 铺满';
  }
  lastBaseScale = baseScale;
  lastFrameW = w;
  lastFrameH = h;
  frame.style.width = w + 'px';
  frame.style.height = h + 'px';
  frame.style.maxWidth = 'none';
  frame.style.maxHeight = 'none';
  frame.style.transform = baseScale === 1 ? 'none' : 'scale(' + baseScale + ')';
  applyPreviewContentZoom();
  $('status-device').textContent = DEVICE_LABELS[state.device] || state.device;
  refreshLayout();
}

/** 在预览舞台空白处也支持双指捏合缩放页面内容（iframe 内的手势由 preview.js 的注入脚本转发）。 */
function setupStageGestures() {
  const stage = $('stage');
  if (!stage) {
    return;
  }
  let startDist = 0;
  let startZoom = 1;
  const distOf = (t) => {
    const dx = t[0].clientX - t[1].clientX;
    const dy = t[0].clientY - t[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };
  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      startDist = distOf(e.touches);
      startZoom = previewUserZoom;
      e.preventDefault();
    }
  }, { passive: false });
  stage.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && startDist > 0) {
      const d = distOf(e.touches);
      previewUserZoom = clampValue(startZoom * (d / startDist), 0.25, 5);
      applyPreviewContentZoom();
      e.preventDefault();
    }
  }, { passive: false });
  stage.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) {
      startDist = 0;
    }
  }, { passive: false });
}

/* ---------------- 布局 / 视图 ---------------- */

/** 把可见的“代码/拆分/实时视图”按钮组位置、当前模式、各按钮宽度和字号交给原生沉浸光感标题栏。 */
function reportNativeModeBar() {
  try {
    let rect = null;
    let widths = [1, 1, 1];
    let fontSize = 12;
    for (const id of ['mode-switch', 'mode-switch-dw']) {
      const el = $(id);
      if (!el) {
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        rect = r;
        const btns = el.querySelectorAll('.seg-btn');
        for (let i = 0; i < btns.length && i < 3; i++) {
          widths[i] = Math.max(1, Math.round(btns[i].getBoundingClientRect().width));
        }
        const fs = parseFloat(getComputedStyle(btns[0] || el).fontSize);
        if (fs > 0) {
          fontSize = Math.round(fs * 10) / 10;
        }
        break;
      }
    }
    const mode = document.body.getAttribute('data-mode') || 'split';
    const halfCodeInput = document.body.getAttribute('data-half-fold') === '1' &&
      (codePopupVisible() || systemKeyboardHeight > 0);
    if (browserViewOpen || cssModalOpen || halfCodeInput || document.querySelector('.menu-pop')) {
      // 应用内浏览器、CSS 弹窗或半折叠代码输入浮窗打开时，原生标题栏必须隐藏，避免挡住代码浮窗。
      rect = null;
    }
    if (rect) {
      console.log('__wsModeBar__|1|' + Math.round(rect.left) + '|' + Math.round(rect.top) + '|' +
        Math.round(rect.width) + '|' + Math.round(rect.height) + '|' + mode + '|' +
        widths[0] + '|' + widths[1] + '|' + widths[2] + '|' + fontSize);
    } else {
      console.log('__wsModeBar__|0|0|0|0|0|' + mode);
    }
  } catch (e) {
    /* ignore */
  }
}

/** 代码输入浮窗打开时，把插入面板右半部分的快捷键交给原生沉浸光感胶囊显示。 */
const SHORTCUT_TAB_ROW_HEIGHT = 24;
const SHORTCUT_ITEM_ROW_HEIGHT = 30;
const SHORTCUT_BAR_HEIGHT = SHORTCUT_TAB_ROW_HEIGHT + SHORTCUT_ITEM_ROW_HEIGHT;

/** 把当前的插入分类（HTML/表单/模板/...）同步给快速胶囊的顶部切换行。 */
function reportNativeInsertTabs() {
  try {
    const tabs = document.querySelectorAll('.insert-tab');
    if (!tabs || tabs.length === 0) {
      console.log('__wsInsertTabs__|0');
      return;
    }
    let msg = '__wsInsertTabs__|' + currentInsertTab;
    for (let i = 0; i < tabs.length; i++) {
      const id = tabs[i].getAttribute('data-insert-tab') || '';
      const label = (tabs[i].textContent || '').trim();
      if (id && label) {
        msg += '|' + id + '|' + label;
      }
    }
    console.log(msg);
  } catch (e) {
    /* ignore */
  }
}

function reportNativeShortcutBar() {
  try {
    const host = $('insert-body');
    const popup = $('code-pop');
    const inDw = document.body.getAttribute('data-dw') === '1';
    const useHostAnchor = inDw && document.body.getAttribute('data-land') !== '1';
    // 手机竖屏/横屏都能用：键盘弹出/代码浮窗可见时，用浮窗定位快捷胶囊。
    const show = !!(host && !browserViewOpen && !cssModalOpen && codePopupVisible() && systemKeyboardHeight > 0);
    const labels = [];
    let hostRect = null;
    if (host) {
      hostRect = host.getBoundingClientRect();
      const btns = host.querySelectorAll('.insert-btn');
      for (let i = 0; i < btns.length; i++) {
        const label = (btns[i].textContent || '').trim();
        if (label) {
          labels.push(label);
        }
      }
    }
    const popupRect = popup ? popup.getBoundingClientRect() : null;
    const visible = !!(show && labels.length > 0 && popupRect && popupRect.width > 0 &&
      (!useHostAnchor || (hostRect && hostRect.width > 0)));
    document.body.classList.toggle('ws-shortcut-float', visible);
    if (visible && popupRect) {
      let capsuleX;
      let capsuleW;
      let capsuleY;
      if (useHostAnchor && hostRect && hostRect.width > 0) {
        capsuleX = Math.round(hostRect.left);
        capsuleW = Math.round(hostRect.width);
        capsuleY = Math.round(hostRect.top) - SHORTCUT_BAR_HEIGHT;
      } else {
        capsuleX = Math.round(popupRect.left);
        capsuleW = Math.round(popupRect.width);
        capsuleY = Math.round(popupRect.top) - SHORTCUT_BAR_HEIGHT - 6;
      }
      // 确保底部不压到代码输入浮窗。
      const safeBottom = Math.round(popupRect.top) - 6;
      if (capsuleY + SHORTCUT_BAR_HEIGHT > safeBottom) {
        capsuleY = safeBottom - SHORTCUT_BAR_HEIGHT;
      }
      capsuleY = Math.max(0, capsuleY);
      console.log('__wsShortcutBar__|1|' + capsuleX + '|' + capsuleY + '|' +
        capsuleW + '|' + SHORTCUT_BAR_HEIGHT + '|' + labels.join('|'));
    } else {
      console.log('__wsShortcutBar__|0');
    }
    reportNativeInsertTabs();
  } catch (e) {
    /* ignore */
  }
}

window.__wsInsertShortcut = function (label) {
  try {
    const host = $('insert-body');
    if (!host) {
      return;
    }
    const btns = host.querySelectorAll('.insert-btn');
    let html = '';
    for (let i = 0; i < btns.length; i++) {
      if ((btns[i].textContent || '').trim() === label) {
        html = btns[i].dataset ? (btns[i].dataset.insertHtml || '') : '';
        break;
      }
    }
    if (!html) {
      return;
    }
    if (codePopupVisible()) {
      codePopup.cm.replaceSelection(html);
      codePopup.cm.focus();
      try {
        codePopup.cm.scrollIntoView(codePopup.cm.getCursor(), 0);
      } catch (err) {
        /* ignore */
      }
    } else {
      insertSnippet(html);
    }
  } catch (e) {
    /* ignore */
  }
};

window.__wsSetModeFromNative = function (mode) {
  if (mode === 'code' || mode === 'split' || mode === 'design') {
    setMode(mode);
  }
};

function setMode(mode) {
  document.body.setAttribute('data-mode', mode);
  document.querySelectorAll('.seg-btn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-mode') === mode);
  });
  syncHalfFoldState(true);
  reportNativeModeBar();
  reportNativeShortcutBar();
  setTimeout(() => {
    refreshLayout();
    applyDevice();
    if (mode !== 'code') {
      refreshPreview();
    }
  }, 80);
}

function isPhone() {
  return forcePhonePortrait || window.matchMedia('(max-width: 599px)').matches;
}

/** 竖屏把状态栏移到最底部（代码区下方）；横屏/桌面仍留在代码区底部/左下航栏。 */
function syncStatusbarHost() {
  const bar = $('statusbar');
  const center = $('center');
  const editor = $('editor-pane');
  if (!bar || !center || !editor) {
    return;
  }
  const landHost = $('land-left');
  if (document.body.getAttribute('data-land') === '1' && landHost) {
    if (bar.parentElement !== landHost) {
      landHost.appendChild(bar);
    }
    return;
  }
  if (isPhone()) {
    if (bar.parentElement !== center) {
      center.appendChild(bar);
    }
  } else if (bar.parentElement !== editor) {
    editor.appendChild(bar);
  }
}

function toggleDrawer(id) {
  const node = $(id);
  if (node) {
    node.classList.toggle('open');
  }
}

function syncPropsEntryState() {
  const panel = $('props-panel');
  const open = !!(panel && panel.classList.contains('open'));
  document.querySelectorAll('.rail-btn[data-rail="props"], #btn-props').forEach((btn) => {
    btn.classList.toggle('active', open);
  });
}

function closeDrawers() {
  const sidebar = $('sidebar');
  const props = $('props-panel');
  if (sidebar) {
    sidebar.classList.remove('open');
  }
  if (props && isPhone()) {
    props.classList.remove('open');
  }
}

async function openFromFiles() {
  try {
    const task = await runZipTask('file.importStart', {});
    const project = task.data;
    await loadProjects();
    toast('已导入：' + (project ? project.name : ''));
    if (project) {
      await openProject(project);
    }
  } catch (e) {
    toast('打开失败：' + e.message);
  }
}

async function newHtmlPage() {
  if (!state.project) {
    toast('请先新建或打开一个项目');
    return;
  }
  const htmlFiles = state.tree.filter((e) => !e.isDir && /\.html?$/i.test(e.path));
  let index = 1;
  let suggested = 'page' + index + '.html';
  while (htmlFiles.some((e) => e.path === suggested)) {
    index += 1;
    suggested = 'page' + index + '.html';
  }
  const name = await askText('新建 HTML 页面', suggested, '例如 about.html');
  if (!name) {
    return;
  }
  const finalName = /\.html?$/i.test(name) ? name : name + '.html';
  const rawTitle = finalName.replace(/\.html?$/i, '').trim();
  const title = (rawTitle || '无标题文档').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const content = '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>' + title + '</title>\n</head>\n\n<body>\n</body>\n</html>\n';
  try {
    await call('fs.write', { projectId: state.project.id, path: finalName, content });
    await loadTree();
    await openFile(finalName);
    toast('已创建 ' + finalName);
  } catch (e) {
    toast('创建失败：' + e.message);
  }
}

/* ---------------- 插入面板 / 代码片段 / DOM / 菜单 ---------------- */

const INSERT_HTML = [
  { label: 'H1', html: '<h1>标题文字</h1>' },
  { label: 'H2', html: '<h2>二级标题</h2>' },
  { label: '段落', html: '<p>段落文字</p>' },
  { label: '换行', html: '<br>' },
  { label: '水平线', html: '<hr>' },
  { label: '链接', html: '<a href="#">链接文字</a>' },
  { label: '图片', html: '<img src="assets/image.png" alt="图片">' },
  { label: '列表', html: '<ul>\n  <li>列表项</li>\n  <li>列表项</li>\n</ul>' },
  { label: '有序', html: '<ol>\n  <li>第一项</li>\n  <li>第二项</li>\n</ol>' },
  { label: '表格', html: '<table border="1">\n  <tr><th>标题</th><th>标题</th></tr>\n  <tr><td>内容</td><td>内容</td></tr>\n</table>' },
  { label: '区块', html: '<div class="box">内容</div>' },
  { label: '加粗', html: '<strong>加粗文字</strong>' },
  { label: '斜体', html: '<em>斜体文字</em>' },
  { label: '注释', html: '<!-- 注释 -->' }
];

const INSERT_FORM = [
  { label: '表单', html: '<form>\n  <label>名称</label>\n  <input type="text" name="name">\n  <button type="submit">提交</button>\n</form>' },
  { label: '输入框', html: '<input type="text" name="field" placeholder="请输入">' },
  { label: '密码框', html: '<input type="password" name="pwd">' },
  { label: '文本域', html: '<textarea name="msg" rows="3"></textarea>' },
  { label: '按钮', html: '<button type="button">按钮</button>' },
  { label: '下拉框', html: '<select name="sel">\n  <option value="1">选项一</option>\n  <option value="2">选项二</option>\n</select>' },
  { label: '复选框', html: '<label><input type="checkbox" name="c1"> 复选</label>' },
  { label: '单选框', html: '<label><input type="radio" name="r1"> 单选</label>' },
  { label: '标签', html: '<label for="field">标签</label>' }
];

const INSERT_LAYOUT = [
  { label: '页头', html: '<header class="site-header">\n  <h1>网站标题</h1>\n</header>' },
  { label: '导航', html: '<nav class="site-nav">\n  <a href="#">首页</a>\n  <a href="#">关于</a>\n  <a href="#">联系</a>\n</nav>' },
  { label: '主体', html: '<main>\n  <section>\n    <h2>小节标题</h2>\n    <p>内容</p>\n  </section>\n</main>' },
  { label: '侧栏', html: '<aside class="sidebar">\n  <h3>侧栏</h3>\n  <p>内容</p>\n</aside>' },
  { label: '页脚', html: '<footer class="site-footer">\n  <p>© 2026 版权所有</p>\n</footer>' },
  { label: '卡片', html: '<div class="card">\n  <h3>卡片标题</h3>\n  <p>卡片内容</p>\n</div>' },
  { label: '两栏', html: '<div style="display:flex;gap:16px">\n  <div style="flex:1">左栏</div>\n  <div style="flex:1">右栏</div>\n</div>' },
  { label: '居中', html: '<div style="max-width:960px;margin:0 auto;padding:16px">\n  内容\n</div>' }
];

const SNIPPETS = [
  { label: '页面骨架', html: '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>新页面</title>\n</head>\n<body>\n  \n</body>\n</html>' },
  { label: '导航栏', html: '<nav class="nav">\n  <div class="logo">Logo</div>\n  <div class="links">\n    <a href="#">首页</a>\n    <a href="#">产品</a>\n    <a href="#">关于</a>\n  </div>\n</nav>' },
  { label: 'Hero 区', html: '<section class="hero">\n  <h1>主标题</h1>\n  <p>一句副标题，说明产品价值。</p>\n  <a class="cta" href="#">立即开始</a>\n</section>' },
  { label: '功能卡片', html: '<section class="features">\n  <div class="feature">\n    <h3>功能一</h3>\n    <p>功能说明文字。</p>\n  </div>\n  <div class="feature">\n    <h3>功能二</h3>\n    <p>功能说明文字。</p>\n  </div>\n  <div class="feature">\n    <h3>功能三</h3>\n    <p>功能说明文字。</p>\n  </div>\n</section>' },
  { label: '联系表单', html: '<form class="contact">\n  <h2>联系我们</h2>\n  <label>姓名</label>\n  <input type="text" name="name">\n  <label>邮箱</label>\n  <input type="email" name="email">\n  <label>留言</label>\n  <textarea name="message" rows="4"></textarea>\n  <button type="submit">发送</button>\n</form>' },
  { label: '页脚', html: '<footer class="footer">\n  <p>© 2026 我的站点</p>\n</footer>' }
];

const INSERT_BOOTSTRAP = [
  { label: '按钮', html: '<button type="button" class="btn btn-primary">Primary</button>' },
  { label: '卡片', html: '<div class="card" style="width: 18rem">\n  <div class="card-body">\n    <h5 class="card-title">卡片标题</h5>\n    <p class="card-text">卡片内容说明。</p>\n    <a href="#" class="btn btn-primary">前往</a>\n  </div>\n</div>' },
  { label: '导航栏', html: '<nav class="navbar navbar-expand-lg navbar-light bg-light">\n  <div class="container-fluid">\n    <a class="navbar-brand" href="#">Logo</a>\n    <a class="nav-link" href="#">首页</a>\n    <a class="nav-link" href="#">关于</a>\n  </div>\n</nav>' },
  { label: '栅格', html: '<div class="container">\n  <div class="row">\n    <div class="col">列 1</div>\n    <div class="col">列 2</div>\n    <div class="col">列 3</div>\n  </div>\n</div>' },
  { label: '输入组', html: '<div class="mb-3">\n  <label for="email" class="form-label">邮箱</label>\n  <input type="email" class="form-control" id="email" placeholder="name@example.com">\n</div>' },
  { label: '警告框', html: '<div class="alert alert-warning" role="alert">\n  这是一条警告提示。\n</div>' }
];

const INSERT_JQM = [
  { label: '页面', html: '<div data-role="page">\n  <div data-role="header"><h1>标题</h1></div>\n  <div role="main" class="ui-content">\n    <p>内容</p>\n  </div>\n  <div data-role="footer"><h4>页脚</h4></div>\n</div>' },
  { label: '列表', html: '<ul data-role="listview">\n  <li><a href="#">列表项一</a></li>\n  <li><a href="#">列表项二</a></li>\n</ul>' },
  { label: '按钮', html: '<a href="#" data-role="button">按钮</a>' },
  { label: '表单', html: '<form>\n  <label for="name">姓名</label>\n  <input type="text" name="name" id="name">\n  <button type="submit" data-role="button">提交</button>\n</form>' },
  { label: '导航栏', html: '<div data-role="navbar">\n  <ul>\n    <li><a href="#" class="ui-btn-active">首页</a></li>\n    <li><a href="#">关于</a></li>\n  </ul>\n</div>' }
];

const INSERT_JQUERYUI = [
  { label: '手风琴', html: '<div id="accordion">\n  <h3>第一项</h3>\n  <div><p>内容一</p></div>\n  <h3>第二项</h3>\n  <div><p>内容二</p></div>\n</div>' },
  { label: '选项卡', html: '<div id="tabs">\n  <ul>\n    <li><a href="#tabs-1">标签一</a></li>\n    <li><a href="#tabs-2">标签二</a></li>\n  </ul>\n  <div id="tabs-1"><p>内容一</p></div>\n  <div id="tabs-2"><p>内容二</p></div>\n</div>' },
  { label: '日期', html: '<input type="text" id="datepicker">' },
  { label: '对话框', html: '<div id="dialog" title="对话框">\n  <p>这是一个对话框内容。</p>\n</div>' }
];

const INSERT_FAV = [
  { label: 'DOMPage', html: '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>无标题文档</title>\n</head>\n\n<body>\n</body>\n</html>' },
  { label: 'div', html: '<div class="box">内容</div>' },
  { label: '链接', html: '<a href="#">链接文字</a>' },
  { label: '图片', html: '<img src="assets/image.png" alt="图片">' },
  { label: '表格', html: '<table border="1">\n  <tr><th>标题</th><th>标题</th></tr>\n  <tr><td>内容</td><td>内容</td></tr>\n</table>' },
  { label: '注释', html: '<!-- 注释 -->' }
];

function insertSnippet(html) {
  insertText(html);
  toast('已插入', 900);
}

function renderInsertPanel(tab) {
  const host = $('insert-body');
  if (!host) {
    return;
  }
  const lists = {
    html: INSERT_HTML,
    form: INSERT_FORM,
    template: SNIPPETS,
    bootstrap: INSERT_BOOTSTRAP,
    jqm: INSERT_JQM,
    jqueryui: INSERT_JQUERYUI,
    fav: INSERT_FAV
  };
  const list = lists[tab] || INSERT_HTML;
  host.innerHTML = '';
  for (const item of list) {
    const btn = document.createElement('button');
    btn.className = 'insert-btn';
    btn.textContent = item.label;
    btn.title = item.label;
    btn.dataset.insertHtml = item.html;
    btn.addEventListener('click', () => insertSnippet(item.html));
    host.appendChild(btn);
  }
  reportNativeShortcutBar();
}

function setInsertTab(tab) {
  const next = tab || 'html';
  currentInsertTab = next;
  document.querySelectorAll('.insert-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-insert-tab') === next);
  });
  renderInsertPanel(next);
}

window.__wsInsertTab = function (tab) {
  try {
    setInsertTab(tab);
  } catch (e) {
    /* ignore */
  }
};

function renderSnippetsPanel() {
  const host = $('snippets-panel');
  if (!host) {
    return;
  }
  host.innerHTML = '';
  for (const item of SNIPPETS) {
    const btn = document.createElement('button');
    btn.className = 'insert-btn';
    btn.style.textAlign = 'left';
    btn.style.padding = '7px 8px';
    btn.style.marginBottom = '4px';
    btn.textContent = item.label;
    btn.addEventListener('click', () => insertSnippet(item.html));
    host.appendChild(btn);
  }
}

function showRightTab(name) {
  document.querySelectorAll('.right-tab').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-right-tab') === name);
  });
  const map = { files: 'file-tree', css: 'css-designer', dom: 'dom-tree', snippets: 'snippets-panel', components: 'components-panel' };
  for (const key of Object.keys(map)) {
    const el = $(map[key]);
    if (el) {
      el.classList.toggle('hidden', key !== name);
    }
  }
  const fileHead = $('sidebar-file-head');
  if (fileHead) {
    fileHead.classList.toggle('hidden', name !== 'files');
  }
  document.querySelectorAll('.rail-btn').forEach((b) => {
    const rail = b.getAttribute('data-rail');
    if (rail === 'files' || rail === 'css' || rail === 'dom' || rail === 'snippets' || rail === 'components') {
      b.classList.toggle('active', rail === name);
    }
  });
  if (name === 'dom') {
    refreshDomTree();
  }
  if (name === 'snippets') {
    renderSnippetsPanel();
  }
  if (name === 'components') {
    renderComponentsPanel();
  }
  if (name === 'css') {
    refreshCssDesigner(false);
  }
}

/* ---------------- CSS 设计器 ---------------- */

const CSD_PROP_GROUPS = [
  {
    key: 'layout',
    label: '布局 Layout',
    props: [
      ['display', '显示方式'], ['position', '定位方式'], ['top', '顶部'], ['right', '右侧'], ['bottom', '底部'], ['left', '左侧'],
      ['float', '浮动'], ['clear', '清除浮动'], ['width', '宽度'], ['height', '高度'], ['min-width', '最小宽度'], ['max-width', '最大宽度'],
      ['min-height', '最小高度'], ['max-height', '最大高度'], ['margin', '外边距'], ['margin-top', '上外边距'], ['margin-right', '右外边距'],
      ['margin-bottom', '下外边距'], ['margin-left', '左外边距'], ['padding', '内边距'], ['padding-top', '上内边距'], ['padding-right', '右内边距'],
      ['padding-bottom', '下内边距'], ['padding-left', '左内边距'], ['box-sizing', '盒模型'], ['overflow', '溢出'], ['overflow-x', '横向溢出'],
      ['overflow-y', '纵向溢出'], ['flex', '弹性'], ['flex-direction', '弹性方向'], ['flex-wrap', '弹性换行'], ['justify-content', '主轴对齐'],
      ['align-items', '交叉轴对齐'], ['align-content', '多行对齐'], ['align-self', '自身对齐'], ['gap', '间距'], ['row-gap', '行间距'],
      ['column-gap', '列间距'], ['grid-template-columns', '列模板'], ['grid-template-rows', '行模板'], ['order', '排序'], ['z-index', '层叠顺序'],
      ['vertical-align', '垂直对齐'], ['visibility', '可见性']
    ]
  },
  {
    key: 'text',
    label: '文本 Text',
    props: [
      ['color', '文字颜色'], ['font-family', '字体'], ['font-size', '字号'], ['font-weight', '字重'], ['font-style', '字体样式'],
      ['font-variant', '字体变体'], ['line-height', '行高'], ['text-align', '文本对齐'], ['text-decoration', '文本装饰'],
      ['text-transform', '大小写转换'], ['text-indent', '首行缩进'], ['letter-spacing', '字母间距'], ['word-spacing', '词间距'],
      ['white-space', '空白处理'], ['direction', '文字方向']
    ]
  },
  {
    key: 'background',
    label: '背景 Background',
    props: [
      ['background', '背景'], ['background-color', '背景颜色'], ['background-image', '背景图片'], ['background-repeat', '背景平铺'],
      ['background-position', '背景位置'], ['background-size', '背景大小'], ['background-attachment', '背景固定']
    ]
  },
  {
    key: 'border',
    label: '边框 Border',
    props: [
      ['border', '边框'], ['border-width', '边框宽度'], ['border-style', '边框样式'], ['border-color', '边框颜色'],
      ['border-top', '上边框'], ['border-right', '右边框'], ['border-bottom', '下边框'], ['border-left', '左边框'],
      ['border-top-width', '上边框宽度'], ['border-top-style', '上边框样式'], ['border-top-color', '上边框颜色'],
      ['border-right-width', '右边框宽度'], ['border-right-style', '右边框样式'], ['border-right-color', '右边框颜色'],
      ['border-bottom-width', '下边框宽度'], ['border-bottom-style', '下边框样式'], ['border-bottom-color', '下边框颜色'],
      ['border-left-width', '左边框宽度'], ['border-left-style', '左边框样式'], ['border-left-color', '左边框颜色'],
      ['border-radius', '圆角'], ['border-collapse', '边框合并'], ['outline', '轮廓'], ['box-shadow', '阴影']
    ]
  },
  {
    key: 'other',
    label: '其它 Other',
    props: [
      ['opacity', '不透明度'], ['cursor', '光标'], ['list-style', '列表样式'], ['list-style-type', '列表类型'], ['content', '内容'],
      ['transform', '变换'], ['transform-origin', '变换原点'], ['transition', '过渡'], ['animation', '动画'], ['filter', '滤镜'],
      ['resize', '调整大小'], ['clip', '裁剪'], ['quotes', '引号'], ['unicode-bidi', '文本方向控制'], ['grid-template-areas', '区域模板']
    ]
  }
];

const CSD_PROPS = [];
const CSD_PROP_ZH = {};
const CSD_PROP_CAT = {};
for (const group of CSD_PROP_GROUPS) {
  for (const pair of group.props) {
    CSD_PROPS.push(pair[0]);
    CSD_PROP_ZH[pair[0]] = pair[1];
    CSD_PROP_CAT[pair[0]] = group.key;
  }
}

const csd = {
  sources: [],
  sourceKey: '',
  source: null,
  rules: [],
  selectedRule: -1,
  selectedSelector: '',
  selectedMedia: '',
  filter: '',
  cat: 'all',
  cssText: '',
  loadToken: 0
};

function isCssDesignerVisible() {
  const el = $('css-designer');
  return !!el && !el.classList.contains('hidden');
}

function cssCodeSourceLabel(src) {
  if (!src) {
    return '';
  }
  return src.kind === 'inline' ? '内联 <style>' : (src.path || '');
}

/** 把当前样式源的 CSS 文本同步到设计器里的源码编辑框。 */
function syncCssCodeEditor() {
  const editor = $('csd-code-editor');
  if (!editor) {
    return;
  }
  const text = csd.source ? (csd.cssText || '') : '';
  if (document.activeElement !== editor && editor.value !== text) {
    editor.value = text;
  }
  editor.disabled = !csd.source;
  editor.placeholder = csd.source ? '直接编辑当前样式源的 CSS 代码…' : '先选择上面的样式源';
  const hint = $('csd-code-hint');
  if (hint) {
    hint.textContent = cssCodeSourceLabel(csd.source);
  }
  const applyBtn = $('csd-code-apply');
  if (applyBtn) {
    applyBtn.disabled = !csd.source || editor.value === csd.cssText;
  }
}

/** 把「CSS 代码」文本框的内容写回当前样式源（内联 <style> 或外部 .css 文件）。 */
async function commitCssCodeEditor() {
  const editor = $('csd-code-editor');
  if (!editor || !csd.source) {
    return false;
  }
  const nextCss = editor.value;
  if (nextCss === csd.cssText) {
    syncCssCodeEditor();
    return false;
  }
  if (cssCodeCommitBusy) {
    return false;
  }
  cssCodeCommitBusy = true;
  const src = csd.source;
  const srcKey = src.key;
  try {
    const ok = await commitCssSource(src, nextCss);
    if (!ok || csd.sourceKey !== srcKey) {
      return false;
    }
    csd.cssText = nextCss;
    csd.rules = parseCss(nextCss);
    let idx = -1;
    if (csd.selectedSelector) {
      idx = csd.rules.findIndex((r) => r.selector === csd.selectedSelector && (r.media || '') === (csd.selectedMedia || ''));
    }
    if (idx < 0 && csd.rules.length > 0) {
      idx = 0;
    }
    csd.selectedRule = idx;
    csd.selectedSelector = idx >= 0 ? csd.rules[idx].selector : '';
    csd.selectedMedia = idx >= 0 ? (csd.rules[idx].media || '') : '';
    renderCssDesigner();
    const hint = $('csd-code-hint');
    if (hint) {
      hint.textContent = '已应用 · ' + cssCodeSourceLabel(src);
    }
    return true;
  } catch (e) {
    toast('CSS 代码应用失败：' + e.message);
    return false;
  } finally {
    cssCodeCommitBusy = false;
    if (csd.sourceKey === srcKey && editor.value !== csd.cssText && !cssCodeCommitTimer) {
      scheduleCssCodeCommit(450);
    }
  }
}

function scheduleCssCodeCommit(delay) {
  clearTimeout(cssCodeCommitTimer);
  cssCodeCommitTimer = setTimeout(() => {
    cssCodeCommitTimer = null;
    commitCssCodeEditor();
  }, delay === undefined ? 600 : delay);
}

async function flushCssCodeEditor() {
  if (cssCodeCommitTimer) {
    clearTimeout(cssCodeCommitTimer);
    cssCodeCommitTimer = null;
  }
  for (let i = 0; i < 120 && cssCodeCommitBusy; i++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const editor = $('csd-code-editor');
  if (editor && !editor.disabled) {
    await commitCssCodeEditor();
  }
}

function onCssCodeEditorInput() {
  const editor = $('csd-code-editor');
  if (!editor) {
    return;
  }
  const hint = $('csd-code-hint');
  if (hint) {
    hint.textContent = '未保存';
  }
  const applyBtn = $('csd-code-apply');
  if (applyBtn) {
    applyBtn.disabled = !csd.source || editor.value === csd.cssText;
  }
  scheduleCssCodeCommit(600);
}

function toggleCssCodePanel(force) {
  const panel = $('css-designer');
  const section = $('csd-code-section');
  const toggle = $('csd-code-toggle');
  if (!panel || !section || !toggle) {
    return;
  }
  const open = force === undefined ? !section.classList.contains('open') : !!force;
  section.classList.toggle('open', open);
  panel.classList.toggle('csd-code-open', open);
  toggle.textContent = (open ? '▾ ' : '▸ ') + 'CSS 代码 Code';
  if (open) {
    const editor = $('csd-code-editor');
    if (editor && document.activeElement !== editor) {
      editor.value = csd.source ? (csd.cssText || '') : '';
    }
    syncCssCodeEditor();
    if (editor && csd.source) {
      setTimeout(() => {
        try {
          editor.focus();
        } catch (e) {
          /* ignore */
        }
      }, 30);
    }
  }
}

/** 「编辑源码」：外部样式表在主编辑器打开；内联样式块直接在 HTML 源码里定位。 */
async function openCssSourceInEditor(src) {
  if (!src) {
    return;
  }
  if (src.kind === 'inline') {
    const html = getValue();
    const block = findStyleBlocks(html)[src.blockIndex];
    closeCssModal();
    if (!block) {
      toast('内联样式块已变化，请刷新 CSS 设计器');
      return;
    }
    revealOffset(html, block.contentStart, block.contentEnd);
    focusEditor();
    toast('已定位到内联 <style> 的 CSS 代码');
    return;
  }
  closeCssModal();
  if (state.activePath !== src.path) {
    await openFile(src.path);
  }
  if (state.activePath === src.path) {
    focusEditor();
    toast('已打开 CSS 源码：' + src.path, 1200);
  }
}

/** CSS 设计器自己改源码时，避免再触发“代码变更 → 刷新设计器”导致输入框失焦。 */
function applyCssDesignerDiff(oldText, newText) {
  const previous = cssDesignerSelfEditing;
  cssDesignerSelfEditing = true;
  try {
    applyDiffEdit(oldText, newText);
  } finally {
    cssDesignerSelfEditing = previous;
  }
}

/** 代码区改动后，CSS 设计器像 DW 一样刷新；输入框正在聚焦时暂不打断。 */
function scheduleCssDesignerCodeRefresh() {
  if (!isCssDesignerVisible()) {
    return;
  }
  clearTimeout(cssDesignerCodeRefreshTimer);
  cssDesignerCodeRefreshTimer = setTimeout(() => {
    if (!isCssDesignerVisible() || cssDesignerSelfEditing) {
      return;
    }
    const active = document.activeElement;
    if (active && active.closest && active.closest('#css-designer')) {
      return;
    }
    refreshCssDesigner(false);
  }, 350);
}

function resolveCssHref(basePath, href) {
  const raw = String(href || '').trim();
  if (!raw) {
    return '';
  }
  const clean = raw.split('#')[0].split('?')[0].trim();
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith('//')) {
    return '';
  }
  const parts = String(basePath || '').split('/');
  parts.pop();
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') {
      continue;
    }
    if (seg === '..') {
      if (parts.length > 0) {
        parts.pop();
      }
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

function isActiveHtml() {
  return !!state.project && /\.html?$/i.test(state.activePath || '');
}

function normalizeProjectPath(path) {
  const parts = [];
  for (const seg of String(path || '').replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') {
      continue;
    }
    if (seg === '..') {
      if (parts.length > 0) {
        parts.pop();
      }
      continue;
    }
    parts.push(seg);
  }
  return parts.join('/');
}

function cssHrefFor(htmlPath, cssPath) {
  const from = String(htmlPath || '').split('/').slice(0, -1);
  const to = String(cssPath || '').split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) {
    i += 1;
  }
  const parts = [];
  for (let j = i; j < from.length; j += 1) {
    parts.push('..');
  }
  return parts.concat(to.slice(i)).join('/');
}

function escapeHtmlAttr(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function insertHtmlSnippet(html, snippet) {
  let at = -1;
  const headEnd = /<\/head\s*>/i.exec(html);
  if (headEnd) {
    at = headEnd.index;
  }
  if (at < 0) {
    const bodyEnd = /<\/body\s*>/i.exec(html);
    if (bodyEnd) {
      at = bodyEnd.index;
    }
  }
  if (at < 0) {
    at = html.length;
  }
  return { html: html.slice(0, at) + snippet + html.slice(at), at: at };
}

function linkedCssPaths(html, htmlPath) {
  const paths = new Set();
  for (const link of findStyleLinks(html)) {
    const p = resolveCssHref(htmlPath, link.href);
    if (p) {
      paths.add(p);
    }
  }
  return paths;
}

function projectCssPaths() {
  return (state.tree || [])
    .filter((entry) => !entry.isDir && /\.css$/i.test(entry.path))
    .map((entry) => entry.path)
    .sort((a, b) => a.localeCompare(b));
}

function suggestCssFilePath() {
  const existing = new Set((state.tree || []).filter((entry) => !entry.isDir).map((entry) => entry.path.toLowerCase()));
  for (let i = 1; i < 1000; i += 1) {
    const candidate = i === 1 ? 'css/style.css' : 'css/style' + i + '.css';
    if (!existing.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return 'css/style-new.css';
}

async function selectCssSource(key, message) {
  await refreshCssDesigner(false);
  csd.sourceKey = key;
  csd.selectedRule = -1;
  csd.selectedSelector = '';
  csd.selectedMedia = '';
  await refreshCssDesigner(false);
  if (message) {
    toast(message);
  }
}

/** 把当前 HTML 的改动写入编辑器、保存、刷新预览并选中新的样式源。 */
async function commitCssSourceHtml(oldHtml, nextHtml, sourceKey, message) {
  applyCssDesignerDiff(oldHtml, nextHtml);
  markDirty(true);
  setSaveState();
  clearTimeout(saveTimer);
  saveTimer = null;
  await doSave(true);
  await refreshPreview();
  await selectCssSource(sourceKey, message);
}

async function addInlineStyleSource() {
  if (!isActiveHtml()) {
    toast('请先打开 HTML 页面，再添加样式源');
    return;
  }
  const html = getValue();
  const snippet = '  <style type="text/css">\n  </style>\n';
  const inserted = insertHtmlSnippet(html, snippet);
  const styleStart = inserted.at + snippet.indexOf('<style');
  const blocks = findStyleBlocks(inserted.html);
  let index = blocks.findIndex((block) => block.start === styleStart);
  if (index < 0) {
    index = blocks.findIndex((block) => block.start >= inserted.at && block.start <= inserted.at + snippet.length);
  }
  if (index < 0) {
    toast('添加 <style> 失败');
    return;
  }
  try {
    await commitCssSourceHtml(html, inserted.html, 'inline:' + index, '已在页面内添加 <style>');
  } catch (e) {
    toast('添加 <style> 失败：' + e.message);
  }
}

async function addStylesheetLink(cssPath, message) {
  if (!isActiveHtml()) {
    toast('请先打开 HTML 页面，再添加样式源');
    return;
  }
  const html = getValue();
  if (linkedCssPaths(html, state.activePath).has(cssPath)) {
    toast('该样式表已经链接到当前页面');
    return;
  }
  const href = cssHrefFor(state.activePath, cssPath);
  const snippet = '  <link rel="stylesheet" href="' + escapeHtmlAttr(href) + '">\n';
  const inserted = insertHtmlSnippet(html, snippet);
  try {
    await commitCssSourceHtml(html, inserted.html, 'link:' + cssPath, message);
  } catch (e) {
    toast('添加样式表失败：' + e.message);
  }
}

async function createCssFileSource() {
  if (!isActiveHtml()) {
    toast('请先打开 HTML 页面，再添加样式源');
    return;
  }
  const raw = await askText('新建 CSS 文件并链接', suggestCssFilePath(), '项目内路径，例如 css/style.css');
  if (!raw) {
    return;
  }
  let cssPath = normalizeProjectPath(raw);
  if (!cssPath || /\/$/.test(cssPath)) {
    toast('请输入有效的 CSS 文件路径');
    return;
  }
  if (!/\.css$/i.test(cssPath)) {
    if (/\.[a-z0-9]+$/i.test(cssPath)) {
      toast('只能创建 .css 文件');
      return;
    }
    cssPath += '.css';
  }
  if ((state.tree || []).some((entry) => !entry.isDir && entry.path.toLowerCase() === cssPath.toLowerCase())) {
    toast('文件已存在：' + cssPath + '，请换一个名字或使用“添加现有 CSS”');
    return;
  }
  try {
    await call('fs.write', { projectId: state.project.id, path: cssPath, content: '/* 新建样式文件 */\n' });
    await loadTree();
    await addStylesheetLink(cssPath, '已创建并链接 ' + cssPath);
  } catch (e) {
    toast('创建 CSS 文件失败：' + e.message);
  }
}

function openAddExistingCssDialog() {
  if (!isActiveHtml()) {
    toast('请先打开 HTML 页面，再添加样式源');
    return;
  }
  const html = getValue();
  const linked = linkedCssPaths(html, state.activePath);
  const candidates = projectCssPaths().filter((path) => !linked.has(path));
  if (candidates.length === 0) {
    toast('项目中没有未链接的 CSS 文件，可以先新建一个');
    return;
  }
  const wrap = document.createElement('div');
  wrap.className = 'csd-file-list';
  const info = document.createElement('div');
  info.className = 'csd-empty';
  info.textContent = '选择要链接到当前 HTML 的现有 CSS 文件：';
  wrap.appendChild(info);
  for (const path of candidates) {
    const btn = document.createElement('button');
    btn.className = 'csd-file-option';
    btn.textContent = path;
    btn.title = path;
    btn.addEventListener('click', () => {
      closeModal();
      addStylesheetLink(path, '已添加现有样式源 ' + path);
    });
    wrap.appendChild(btn);
  }
  const cancel = button('取消');
  cancel.addEventListener('click', closeModal);
  showModal(buildModal('添加现有 CSS', wrap, [cancel]));
}

function openAddCssSourceDialog() {
  if (!isActiveHtml()) {
    toast('请先打开 HTML 页面，再添加样式源');
    return;
  }
  const wrap = document.createElement('div');
  wrap.className = 'csd-source-dialog';
  const addOption = (title, desc, handler) => {
    const btn = document.createElement('button');
    btn.className = 'csd-source-option';
    const strong = document.createElement('strong');
    strong.textContent = title;
    const small = document.createElement('span');
    small.textContent = desc;
    btn.appendChild(strong);
    btn.appendChild(small);
    btn.addEventListener('click', () => {
      closeModal();
      handler();
    });
    wrap.appendChild(btn);
  };
  addOption('在页面内添加 <style type="text/css">', '在当前 HTML 的 head 中新建一个内联样式块', addInlineStyleSource);
  addOption('创建新的 CSS 文件并链接', '先新建 .css 文件，再自动写入 <link rel="stylesheet">', createCssFileSource);
  addOption('添加现有 CSS 文件', '从项目里已有但尚未链接的 CSS 文件中选择', openAddExistingCssDialog);
  const cancel = button('取消');
  cancel.addEventListener('click', closeModal);
  showModal(buildModal('添加样式源', wrap, [cancel]));
}

function pickCssRule(rules) {
  if (!rules || rules.length === 0) {
    return null;
  }
  const media = csd.selectedMedia || '';
  let idx = csd.selectedRule;
  if (idx >= 0 && rules[idx] && rules[idx].selector === csd.selectedSelector && (rules[idx].media || '') === media) {
    return rules[idx];
  }
  idx = csd.selectedSelector
    ? rules.findIndex((r) => r.selector === csd.selectedSelector && (r.media || '') === media)
    : -1;
  if (idx < 0) {
    idx = 0;
  }
  return rules[idx] || null;
}

async function refreshCssDesigner(resetSelection) {
  const panel = $('css-designer');
  if (!panel) {
    return;
  }
  if (!state.project || !state.activePath) {
    csd.sources = [];
    csd.source = null;
    csd.sourceKey = '';
    csd.cssText = '';
    csd.rules = [];
    csd.selectedRule = -1;
    csd.selectedSelector = '';
    renderCssDesigner();
    return;
  }
  const active = state.activePath;
  const sources = [];
  if (/\.css$/i.test(active)) {
    sources.push({ key: 'file:' + active, kind: 'file', path: active, label: active });
  } else if (/\.html?$/i.test(active)) {
    const html = getValue();
    const blocks = findStyleBlocks(html);
    blocks.forEach((b, i) => {
      sources.push({ key: 'inline:' + i, kind: 'inline', blockIndex: i, label: '内联样式 ' + (i + 1) });
    });
    const seen = {};
    for (const link of findStyleLinks(html)) {
      const p = resolveCssHref(active, link.href);
      if (p && !seen[p]) {
        seen[p] = true;
        sources.push({ key: 'link:' + p, kind: 'link', path: p, label: p });
      }
    }
  }
  csd.sources = sources;
  if (resetSelection) {
    csd.sourceKey = '';
    csd.selectedRule = -1;
    csd.selectedSelector = '';
    csd.selectedMedia = '';
  }
  if (!sources.some((s) => s.key === csd.sourceKey)) {
    csd.sourceKey = sources.length ? sources[0].key : '';
    csd.selectedRule = -1;
    csd.selectedSelector = '';
    csd.selectedMedia = '';
  }
  if (!csd.sourceKey) {
    csd.source = null;
    csd.cssText = '';
    csd.rules = [];
    csd.selectedRule = -1;
    csd.selectedSelector = '';
    csd.selectedMedia = '';
    renderCssDesigner();
    return;
  }
  const source = sources.find((s) => s.key === csd.sourceKey);
  csd.source = source;
  const token = ++csd.loadToken;
  let cssText = '';
  try {
    if (source.kind === 'inline') {
      const blocks = findStyleBlocks(getValue());
      const block = blocks[source.blockIndex];
      cssText = block ? block.content : '';
    } else if (state.activePath === source.path) {
      cssText = getValue();
    } else {
      cssText = await call('fs.read', { projectId: state.project.id, path: source.path });
    }
  } catch (e) {
    cssText = '';
  }
  if (token !== csd.loadToken) {
    return;
  }
  csd.cssText = cssText;
  csd.rules = parseCss(cssText);
  let idx = -1;
  if (!resetSelection && csd.selectedSelector) {
    idx = csd.rules.findIndex((r) => r.selector === csd.selectedSelector && (r.media || '') === (csd.selectedMedia || ''));
  }
  if (idx < 0 && csd.rules.length > 0) {
    idx = 0;
  }
  csd.selectedRule = idx;
  csd.selectedSelector = idx >= 0 ? csd.rules[idx].selector : '';
  csd.selectedMedia = idx >= 0 ? (csd.rules[idx].media || '') : '';
  renderCssDesigner();
}

function renderCssDesigner() {
  const srcHost = $('csd-sources');
  const ruleHost = $('csd-rules');
  const ruleCount = $('csd-rule-count');
  const currentSel = $('csd-current-selector');
  if (!srcHost || !ruleHost) {
    return;
  }
  srcHost.innerHTML = '';
  ruleHost.innerHTML = '';
  if (currentSel) {
    currentSel.textContent = csd.selectedSelector
      ? ((csd.selectedMedia ? csd.selectedMedia + ' → ' : '') + csd.selectedSelector)
      : '';
  }
  if (ruleCount) {
    ruleCount.textContent = '';
  }
  if (!state.project) {
    const hint = document.createElement('div');
    hint.className = 'csd-empty';
    hint.textContent = '请先打开项目';
    srcHost.appendChild(hint);
    renderCssProps();
    syncCssCodeEditor();
    return;
  }
  if (csd.sources.length === 0) {
    const hint = document.createElement('div');
    hint.className = 'csd-empty';
    hint.textContent = /\.html?$/i.test(state.activePath || '') || /\.css$/i.test(state.activePath || '')
      ? '当前文件没有 <style> 或外部样式表'
      : 'CSS 设计器只支持 HTML / CSS 文件';
    srcHost.appendChild(hint);
    renderCssProps();
    syncCssCodeEditor();
    return;
  }
  for (const src of csd.sources) {
    const row = document.createElement('div');
    row.className = 'csd-source-row';
    const b = document.createElement('button');
    b.className = 'csd-source' + (src.key === csd.sourceKey ? ' active' : '');
    b.textContent = src.label;
    b.title = src.label;
    b.addEventListener('click', async () => {
      await flushCssCodeEditor();
      csd.sourceKey = src.key;
      csd.selectedRule = -1;
      csd.selectedSelector = '';
      csd.selectedMedia = '';
      await refreshCssDesigner(false);
    });
    row.appendChild(b);
    const edit = document.createElement('button');
    edit.className = 'csd-source-edit';
    edit.textContent = '编辑源码';
    edit.title = src.kind === 'inline' ? '在主编辑器定位内联 <style> 的 CSS 代码' : '在主编辑器打开 ' + src.path;
    edit.addEventListener('click', async (e) => {
      e.stopPropagation();
      await flushCssCodeEditor();
      await openCssSourceInEditor(src);
    });
    row.appendChild(edit);
    srcHost.appendChild(row);
  }
  renderCssRulesList();
  renderCssProps();
  syncCssCodeEditor();
}

function renderCssRulesList() {
  const host = $('csd-rules');
  const count = $('csd-rule-count');
  if (!host) {
    return;
  }
  host.innerHTML = '';
  if (count) {
    count.textContent = csd.rules.length > 0 ? csd.rules.length + ' 条' : '';
  }
  if (csd.rules.length === 0) {
    const hint = document.createElement('div');
    hint.className = 'csd-empty';
    hint.textContent = '没有解析到 CSS 规则';
    host.appendChild(hint);
    return;
  }
  const keyword = (csd.filter || '').trim().toLowerCase();
  let shown = 0;
  csd.rules.forEach((rule, idx) => {
    const label = (rule.media ? rule.media + ' → ' : '') + (rule.selector || '(空选择器)');
    if (keyword && label.toLowerCase().indexOf(keyword) < 0) {
      return;
    }
    shown += 1;
    const b = document.createElement('button');
    b.className = 'csd-rule' + (idx === csd.selectedRule ? ' active' : '');
    b.textContent = label;
    b.title = label;
    b.addEventListener('click', () => {
      csd.selectedRule = idx;
      csd.selectedSelector = rule.selector;
      csd.selectedMedia = rule.media || '';
      renderCssDesigner();
    });
    host.appendChild(b);
  });
  if (shown === 0) {
    const hint = document.createElement('div');
    hint.className = 'csd-empty';
    hint.textContent = '没有匹配的选择器';
    host.appendChild(hint);
  }
}

function fillCssSuggestionList(list, prop) {
  list.innerHTML = '';
  for (const value of cssValueSuggestions(prop)) {
    const option = document.createElement('option');
    option.value = value;
    list.appendChild(option);
  }
}

function attachCssValueHints(row, input, prop) {
  const values = cssValueSuggestions(prop);
  if (values.length === 0) {
    return;
  }
  const list = document.createElement('datalist');
  list.id = 'csd-suggest-' + (++csdSuggestionSeq);
  fillCssSuggestionList(list, prop);
  input.setAttribute('list', list.id);
  row.appendChild(list);
}

function populateCssUnitSelect(select, prop) {
  const units = cssUnitsFor(prop);
  select.innerHTML = '';
  if (units.length === 0) {
    select.hidden = true;
    return;
  }
  select.hidden = false;
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '单位';
  select.appendChild(placeholder);
  for (const unit of units) {
    const option = document.createElement('option');
    option.value = unit;
    option.textContent = unit;
    select.appendChild(option);
  }
  select.value = '';
}

function renderCssProps() {
  const host = $('csd-props');
  if (!host) {
    return;
  }
  host.innerHTML = '';
  const rule = csd.selectedRule >= 0 ? csd.rules[csd.selectedRule] : null;
  if (!rule) {
    const hint = document.createElement('div');
    hint.className = 'csd-empty';
    hint.textContent = '选择一个选择器后在这里编辑属性';
    host.appendChild(hint);
    return;
  }
  const cat = csd.cat || 'all';
  document.querySelectorAll('.csd-cat').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-cat') === cat);
  });
  const decls = rule.decls.filter((decl) => {
    if (cat === 'all') {
      return true;
    }
    return (CSD_PROP_CAT[decl.prop.toLowerCase()] || 'other') === cat;
  });
  if (decls.length === 0 && cat !== 'all') {
    const hint = document.createElement('div');
    hint.className = 'csd-empty';
    hint.textContent = '此分类下暂无属性，可在下方添加';
    host.appendChild(hint);
  }
  const catOrder = ['layout', 'text', 'background', 'border', 'other'];
  const orderedDecls = cat === 'all'
    ? decls.slice().sort((a, b) => {
      const ca = catOrder.indexOf(CSD_PROP_CAT[a.prop.toLowerCase()] || 'other');
      const cb = catOrder.indexOf(CSD_PROP_CAT[b.prop.toLowerCase()] || 'other');
      return ca - cb;
    })
    : decls;
  let lastCat = '';
  for (const decl of orderedDecls) {
    if (cat === 'all') {
      const declCat = CSD_PROP_CAT[decl.prop.toLowerCase()] || 'other';
      if (declCat !== lastCat) {
        lastCat = declCat;
        const g = CSD_PROP_GROUPS.find((it) => it.key === declCat);
        const title = document.createElement('div');
        title.className = 'csd-group-title';
        title.textContent = g ? g.label : declCat;
        host.appendChild(title);
      }
    }
    const row = document.createElement('div');
    row.className = 'csd-prop-row';
    const name = document.createElement('span');
    name.className = 'csd-prop-name';
    const zh = CSD_PROP_ZH[decl.prop.toLowerCase()] || '';
    const zhEl = document.createElement('span');
    zhEl.className = 'csd-prop-zh';
    zhEl.textContent = zh || decl.prop;
    zhEl.title = decl.prop;
    name.appendChild(zhEl);
    if (zh) {
      const enEl = document.createElement('span');
      enEl.className = 'csd-prop-en';
      enEl.textContent = decl.prop;
      name.appendChild(enEl);
    }
    name.title = (zh ? zh + ' / ' : '') + decl.prop;
    const input = document.createElement('input');
    input.type = 'text';
    input.value = decl.value;
    input.placeholder = cssExampleFor(decl.prop) || '输入 CSS 值';
    const unitSel = document.createElement('select');
    unitSel.className = 'csd-unit';
    unitSel.title = '选择单位（自动补到数字后）';
    populateCssUnitSelect(unitSel, decl.prop);
    unitSel.value = cssUnitOfValue(decl.value);
    let liveTimer = null;
    const scheduleLive = () => {
      clearTimeout(liveTimer);
      liveTimer = setTimeout(() => {
        applyCssEdit(decl.prop, input.value, false, { live: true });
      }, 180);
    };
    const updateUnitSelect = () => {
      if (!unitSel.hidden) {
        unitSel.value = cssUnitOfValue(input.value);
      }
    };
    input.addEventListener('input', () => {
      updateUnitSelect();
      scheduleLive();
    });
    input.addEventListener('change', () => {
      clearTimeout(liveTimer);
      applyCssEdit(decl.prop, input.value, false);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        input.blur();
      }
    });
    unitSel.addEventListener('change', () => {
      if (!unitSel.value) {
        return;
      }
      clearTimeout(liveTimer);
      const requested = unitSel.value;
      const before = input.value;
      const next = applyCssUnit(before, requested);
      if (next === before) {
        const current = cssUnitOfValue(before);
        unitSel.value = current;
        if (before.trim() && current !== requested) {
          toast('这组值里有多个部分或函数，请直接输入单位');
        }
        return;
      }
      input.value = next;
      unitSel.value = cssUnitOfValue(next);
      applyCssEdit(decl.prop, next, false, { live: true });
    });
    let colorPick = null;
    if (/^(color|background-color|border-color|border-top-color|border-right-color|border-bottom-color|border-left-color|outline-color)$/i.test(decl.prop)) {
      const hex = toHexColor(decl.value);
      if (hex) {
        colorPick = document.createElement('input');
        colorPick.type = 'color';
        colorPick.className = 'csd-color';
        colorPick.value = hex;
        colorPick.title = '选择颜色 Pick Color';
        colorPick.addEventListener('input', () => {
          input.value = colorPick.value;
          updateUnitSelect();
          scheduleLive();
        });
        colorPick.addEventListener('change', () => {
          input.value = colorPick.value;
          clearTimeout(liveTimer);
          applyCssEdit(decl.prop, input.value, false);
        });
      }
    }
    const del = document.createElement('button');
    del.className = 'csd-del';
    del.textContent = '×';
    del.title = '删除属性';
    del.addEventListener('click', () => {
      clearTimeout(liveTimer);
      applyCssEdit(decl.prop, '', true);
    });
    row.appendChild(name);
    row.appendChild(input);
    row.appendChild(unitSel);
    if (colorPick) {
      row.appendChild(colorPick);
    }
    row.appendChild(del);
    attachCssValueHints(row, input, decl.prop);
    host.appendChild(row);
  }
  const addRow = document.createElement('div');
  addRow.className = 'csd-add-row';
  const propSel = document.createElement('select');
  for (const group of CSD_PROP_GROUPS) {
    if (cat !== 'all' && group.key !== cat) {
      continue;
    }
    const og = document.createElement('optgroup');
    og.label = group.label;
    for (const pair of group.props) {
      const o = document.createElement('option');
      o.value = pair[0];
      o.textContent = pair[1] + ' (' + pair[0] + ')';
      og.appendChild(o);
    }
    propSel.appendChild(og);
  }
  const valInput = document.createElement('input');
  valInput.type = 'text';
  valInput.placeholder = '输入 CSS 值';
  const addUnitSel = document.createElement('select');
  addUnitSel.className = 'csd-unit';
  addUnitSel.title = '选择单位（自动补到数字后）';
  const addList = document.createElement('datalist');
  addList.id = 'csd-add-suggest-' + (++csdSuggestionSeq);
  valInput.setAttribute('list', addList.id);
  const refreshAddHints = () => {
    const prop = propSel.value;
    valInput.placeholder = cssExampleFor(prop) || '输入 CSS 值';
    fillCssSuggestionList(addList, prop);
    populateCssUnitSelect(addUnitSel, prop);
    addUnitSel.value = '';
  };
  propSel.addEventListener('change', refreshAddHints);
  refreshAddHints();
  const addBtn = document.createElement('button');
  addBtn.textContent = '＋';
  addBtn.title = '添加属性';
  addBtn.addEventListener('click', () => {
    let value = valInput.value.trim();
    if (!value) {
      toast('请输入属性值');
      return;
    }
    if (!addUnitSel.hidden && addUnitSel.value) {
      const next = applyCssUnit(value, addUnitSel.value);
      if (next !== value) {
        value = next;
      }
    }
    applyCssEdit(propSel.value, value, false);
  });
  addRow.appendChild(propSel);
  addRow.appendChild(valInput);
  addRow.appendChild(addUnitSel);
  addRow.appendChild(addBtn);
  addRow.appendChild(addList);
  host.appendChild(addRow);
  const hint = document.createElement('div');
  hint.className = 'csd-hint';
  hint.textContent = '输入属性值时会实时同步代码与预览；单位可从“单位”下拉选择。';
  host.appendChild(hint);
}

async function applyCssEdit(prop, value, remove, options) {
  const live = !!(options && options.live);
  const src = csd.source;
  if (!src || !state.project) {
    return;
  }
  try {
    if (src.kind === 'inline') {
      const html = getValue();
      const blocks = findStyleBlocks(html);
      const block = blocks[src.blockIndex];
      if (!block) {
        if (!live) toast('样式块已变化，请刷新');
        await refreshCssDesigner(false);
        return;
      }
      const cssText = block.content;
      const rule = pickCssRule(parseCss(cssText));
      if (!rule) {
        if (!live) toast('未找到 CSS 规则');
        return;
      }
      const nextCss = remove ? removeCssDecl(cssText, rule, prop) : setCssDecl(cssText, rule, prop, value);
      if (nextCss === cssText) {
        if (!live) await refreshCssDesigner(false);
        return;
      }
      const nextHtml = html.slice(0, block.contentStart) + nextCss + html.slice(block.contentEnd);
      applyCssDesignerDiff(html, nextHtml);
      if (state.activePath === previewSourcePath()) {
        state.entryHtml = nextHtml;
      }
      markDirty(true);
      setSaveState();
      clearTimeout(saveTimer);
      saveTimer = null;
      await doSave(true);
      csd.cssText = nextCss;
      csd.rules = parseCss(nextCss);
      syncCssCodeEditor();
      if (state.activePath === previewSourcePath()) {
        await refreshPreview();
      }
      if (!live) await refreshCssDesigner(false);
      return;
    }
    const path = src.path;
    const isActive = state.activePath === path;
    let current = isActive ? getValue() : await call('fs.read', { projectId: state.project.id, path });
    const rule = pickCssRule(parseCss(current));
    if (!rule) {
      if (!live) await refreshCssDesigner(false);
      return;
    }
    const next = remove ? removeCssDecl(current, rule, prop) : setCssDecl(current, rule, prop, value);
    if (next === current) {
      if (!live) await refreshCssDesigner(false);
      return;
    }
    if (isActive) {
      applyCssDesignerDiff(current, next);
      markDirty(true);
      setSaveState();
      clearTimeout(saveTimer);
      saveTimer = null;
      await doSave(true);
    } else {
      await call('fs.write', { projectId: state.project.id, path, content: next });
    }
    csd.cssText = next;
    csd.rules = parseCss(next);
    syncCssCodeEditor();
    if (path === previewSourcePath()) {
      state.entryHtml = next;
    }
    await refreshPreview();
    if (!live) await refreshCssDesigner(false);
  } catch (e) {
    if (!live) toast('CSS 修改失败：' + e.message);
  }
}

function toHexColor(value) {
  const raw = String(value || '').trim().toLowerCase();
  let m = raw.match(/^#([0-9a-f]{3})$/);
  if (m) {
    return '#' + m[1].split('').map((c) => c + c).join('');
  }
  m = raw.match(/^#([0-9a-f]{6})$/);
  if (m) {
    return '#' + m[1];
  }
  m = raw.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (m) {
    const hex = [m[1], m[2], m[3]].map((n) => {
      const v = Math.max(0, Math.min(255, parseInt(n, 10)));
      return ('0' + v.toString(16)).slice(-2);
    }).join('');
    return '#' + hex;
  }
  return null;
}

/** 把内容写回当前 CSS 源（内联 style 块或文件），不重排其他内容。 */
async function commitCssSource(src, nextCss) {
  if (src.kind === 'inline') {
    const html = getValue();
    const block = findStyleBlocks(html)[src.blockIndex];
    if (!block) {
      return false;
    }
    const nextHtml = html.slice(0, block.contentStart) + nextCss + html.slice(block.contentEnd);
    applyCssDesignerDiff(html, nextHtml);
    if (state.activePath === previewSourcePath()) {
      state.entryHtml = nextHtml;
    }
    markDirty(true);
    setSaveState();
    clearTimeout(saveTimer);
    saveTimer = null;
    await doSave(true);
    if (state.activePath === previewSourcePath()) {
      await refreshPreview();
    }
    return true;
  }
  const path = src.path;
  const isActive = state.activePath === path;
  if (isActive) {
    applyCssDesignerDiff(getValue(), nextCss);
    markDirty(true);
    setSaveState();
    clearTimeout(saveTimer);
    saveTimer = null;
    await doSave(true);
  } else {
    await call('fs.write', { projectId: state.project.id, path, content: nextCss });
  }
  if (path === previewSourcePath()) {
    state.entryHtml = nextCss;
  }
  await refreshPreview();
  return true;
}

async function deleteCssRule() {
  const src = csd.source;
  if (!src || !state.project) {
    return;
  }
  const rule = csd.selectedRule >= 0 ? csd.rules[csd.selectedRule] : null;
  if (!rule) {
    toast('请先选择要删除的规则');
    return;
  }
  const label = (rule.media ? rule.media + ' → ' : '') + rule.selector;
  try {
    let cssText;
    if (src.kind === 'inline') {
      const block = findStyleBlocks(getValue())[src.blockIndex];
      cssText = block ? block.content : '';
    } else {
      cssText = state.activePath === src.path
        ? getValue()
        : await call('fs.read', { projectId: state.project.id, path: src.path });
    }
    const freshRules = parseCss(cssText);
    const fresh = freshRules.find((r) => r.selector === rule.selector && (r.media || '') === (rule.media || ''))
      || (csd.selectedRule >= 0 ? freshRules[csd.selectedRule] : null);
    if (!fresh) {
      toast('规则已不存在');
      await refreshCssDesigner(false);
      return;
    }
    let start = fresh.start;
    let end = fresh.closeBrace + 1;
    if (cssText[end] === '\n') {
      end += 1;
    }
    while (start > 0 && (cssText[start - 1] === ' ' || cssText[start - 1] === '\t')) {
      start -= 1;
    }
    const nextCss = cssText.slice(0, start) + cssText.slice(end);
    const ok = await commitCssSource(src, nextCss);
    if (ok) {
      toast('已删除规则：' + label);
    }
    csd.selectedRule = -1;
    csd.selectedSelector = '';
    csd.selectedMedia = '';
    await refreshCssDesigner(false);
  } catch (e) {
    toast('删除规则失败：' + e.message);
  }
}

async function addCssRule() {
  const src = csd.source;
  if (!src || !state.project) {
    toast('请先打开 HTML 或 CSS 文件');
    return;
  }
  const input = await askText('新建 CSS 规则', '', '例如 .card 或 #main');
  if (!input || !input.trim()) {
    return;
  }
  const selector = input.trim();
  const addition = '\n' + selector + ' {\n}\n';
  try {
    if (src.kind === 'inline') {
      const html = getValue();
      const block = findStyleBlocks(html)[src.blockIndex];
      if (!block) {
        toast('样式块已变化，请刷新');
        return;
      }
      const nextCss = block.content.replace(/\s*$/, '') + addition;
      const nextHtml = html.slice(0, block.contentStart) + nextCss + html.slice(block.contentEnd);
      applyCssDesignerDiff(html, nextHtml);
      if (state.activePath === previewSourcePath()) {
        state.entryHtml = nextHtml;
      }
      markDirty(true);
      setSaveState();
      clearTimeout(saveTimer);
      saveTimer = null;
      await doSave(true);
      if (state.activePath === previewSourcePath()) {
        await refreshPreview();
      }
    } else {
      const path = src.path;
      const isActive = state.activePath === path;
      const current = isActive ? getValue() : await call('fs.read', { projectId: state.project.id, path });
      const next = current.replace(/\s*$/, '') + addition;
      if (isActive) {
        applyCssDesignerDiff(current, next);
        markDirty(true);
        setSaveState();
        clearTimeout(saveTimer);
        saveTimer = null;
        await doSave(true);
      } else {
        await call('fs.write', { projectId: state.project.id, path, content: next });
      }
      await refreshPreview();
    }
    csd.selectedSelector = selector;
    csd.selectedMedia = '';
    csd.selectedRule = -1;
    await refreshCssDesigner(false);
    toast('已新建规则');
  } catch (e) {
    toast('新建规则失败：' + e.message);
  }
}

/* ---------------- 当前文件辅助 ---------------- */

function currentHtmlSource() {
  if (state.activePath && PROPERTY_SOURCE_PATHS.test(state.activePath)) {
    return getValue();
  }
  return state.entryHtml || '';
}

function scheduleDomRefresh() {
  clearTimeout(domTimer);
  domTimer = setTimeout(refreshDomTree, 320);
}

function refreshDomTree() {
  const host = $('dom-tree');
  if (!host) {
    return;
  }
  const src = currentHtmlSource();
  host.innerHTML = '';
  if (!src) {
    host.appendChild(document.createTextNode('（无 HTML）'));
    return;
  }
  const info = annotateHtml(src);
  const skip = { meta: true, title: true, link: true, script: true, style: true };
  for (const mark of info.marks) {
    if (skip[mark.tag]) {
      continue;
    }
    const row = document.createElement('div');
    row.className = 'tree-item dom-item';
    row.style.paddingLeft = 6 + (mark.depth || 0) * 12 + 'px';
    const ico = document.createElement('span');
    ico.className = 'ico';
    ico.textContent = mark.selfClose ? '◇' : '▾';
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = '<' + mark.tag + '>';
    row.appendChild(ico);
    row.appendChild(nm);
    row.addEventListener('click', () => selectElementFromDom(mark.id));
    host.appendChild(row);
  }
  if (info.marks.length === 0) {
    host.appendChild(document.createTextNode('（无元素）'));
  }
}

async function selectElementFromDom(id) {
  if (!state.project) {
    return;
  }
  const path = state.activePath && PROPERTY_SOURCE_PATHS.test(state.activePath)
    ? state.activePath : previewSourcePath();
  if (state.activePath !== path) {
    await openFile(path);
  }
  lastFocus = 'editor';
  const src = getValue();
  const info = annotateHtml(src);
  const mark = info.byId.get(id);
  if (!mark) {
    toast('请刷新 DOM 后重试');
    return;
  }
  state.selectedId = id;
  state.propContext = { source: 'code', path, id };
  revealOffset(src, mark.start, mark.tagEnd);
  const el = path === previewSourcePath() ? getPreviewElement(id) : null;
  renderPropsPanel($('props-body'), mark, src, el, onDesignEdit, visualThemeContext());
  $('props-tag').textContent = '<' + mark.tag + '>';
  if (el) {
    selectById(id);
  }
  if (isPhone()) {
    $('props-panel').classList.add('open');
  }
}

function notifyNativeTheme() {
  try {
    const p = call('theme.set', { theme: state.theme });
    if (p && p.catch) {
      p.catch(() => {});
    }
  } catch (e) {
    /* ignore */
  }
  // 原生快捷胶囊按应用主题决定文字颜色；深色主题下用白字，避免黑字压在深色玻璃上。
  console.log('__wsTheme__|' + (state.theme === 'dark' ? '1' : '0'));
}

function applyTheme(next) {
  if (next !== 'dark' && next !== 'light') {
    return;
  }
  state.theme = next;
  document.body.setAttribute('data-theme', next);
  try {
    localStorage.setItem('ws.theme', next);
  } catch (e) {
    /* ignore */
  }
  notifyNativeTheme();
}

function toggleTheme() {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
}

async function doExportZip() {
  if (!state.project) {
    toast('请先打开项目');
    return;
  }
  try {
    if (state.dirty) {
      await doSave();
    }
    await runZipTask('zip.exportStart', { projectId: state.project.id });
    toast('已导出 zip');
    completeGuideStep('export');
  } catch (e) {
    toast('导出失败：' + friendlyError(e));
  }
}

async function doExportZipToOutput() {
  if (!state.project) {
    toast('请先打开项目');
    return;
  }
  try {
    if (state.dirty) {
      await doSave();
    }
    const task = await runZipTask('zip.exportStart', { projectId: state.project.id, toOutput: true });
    toast('已导出到成品文件夹：' + (task && task.message ? task.message : ''), 2200);
    completeGuideStep('export');
  } catch (e) {
    toast('导出失败：' + friendlyError(e));
  }
}

async function buildCurrentExportCheck() {
  if (!state.project) {
    return null;
  }
  if (state.dirty) {
    await doSave();
  }
  await loadTree();
  const current = await readProjectTextFilesForSync();
  return buildExportCheck({
    entry: state.project.entry,
    files: current.files,
    tree: state.tree
  });
}

function appendCheckItem(host, level, title, detail) {
  const card = document.createElement('div');
  card.className = 'export-check-item ' + level;
  const icon = document.createElement('div');
  icon.className = 'export-check-icon';
  icon.textContent = level === 'error' ? '✕' : (level === 'warn' ? '!' : '✓');
  const text = document.createElement('div');
  text.className = 'export-check-text';
  const h = document.createElement('div');
  h.className = 'export-check-item-title';
  h.textContent = title;
  const d = document.createElement('div');
  d.className = 'export-check-item-detail';
  d.textContent = detail || '';
  text.appendChild(h);
  text.appendChild(d);
  card.appendChild(icon);
  card.appendChild(text);
  host.appendChild(card);
  return card;
}

function openExportCheckDialog(result, actionLabel, onContinue) {
  const wrap = document.createElement('div');
  wrap.className = 'export-check';
  const banner = document.createElement('div');
  banner.className = 'export-check-banner ' + (result.errors > 0 ? 'has-error' : (result.warnings > 0 ? 'has-warn' : 'all-ok'));
  const big = document.createElement('div');
  big.className = 'export-check-big';
  big.textContent = result.errors > 0
    ? ('发现 ' + result.errors + ' 个需要处理的问题')
    : (result.warnings > 0 ? ('可以导出，有 ' + result.warnings + ' 个提醒') : '检查通过，可以导出');
  const sub = document.createElement('div');
  sub.className = 'export-check-sub';
  sub.textContent = '已检查 ' + result.stats.htmlCount + ' 个 HTML、' + result.stats.cssCount + ' 个 CSS'
    + ' · ' + result.errors + ' 个错误 · ' + result.warnings + ' 个提醒';
  banner.appendChild(big);
  banner.appendChild(sub);
  wrap.appendChild(banner);

  const stats = document.createElement('div');
  stats.className = 'export-check-stats';
  const statList = [
    ['图片引用', result.stats.imageRefs],
    ['缺失图片', result.stats.missingImages],
    ['空链接', result.stats.emptyLinks],
    ['外部资源', result.stats.externalRefs],
    ['页面体积', (result.stats.totalBytes / 1024).toFixed(result.stats.totalBytes > 1024 * 1024 ? 0 : 1) + ' KB']
  ];
  for (const item of statList) {
    const box = document.createElement('div');
    box.className = 'export-check-stat';
    box.appendChild(document.createElement('strong')).textContent = String(item[1]);
    box.appendChild(document.createElement('span')).textContent = item[0];
    stats.appendChild(box);
  }
  wrap.appendChild(stats);

  const list = document.createElement('div');
  list.className = 'export-check-list';
  if (result.issues.length === 0) {
    appendCheckItem(list, 'ok', '全部检查通过', '没有发现缺图片、缺失链接目标、空标题或过大的文件。');
  } else {
    for (const issue of result.issues) {
      appendCheckItem(list, issue.level, issue.title, issue.detail);
    }
  }
  wrap.appendChild(list);
  const note = document.createElement('div');
  note.className = 'export-check-note';
  note.textContent = result.errors > 0
    ? '有错误时仍可「仍然导出」——导出不会丢失文件。但缺图片/缺样式在别人手机上也可能显示不出来，建议先修复；也可以导出后按清单继续改。'
    : '检查只读取本地项目文件，不上传、不联网。导出会包含当前项目的全部文件；提醒项不影响导出。';
  wrap.appendChild(note);

  const cancel = button('返回修改');
  cancel.addEventListener('click', closeModal);
  const go = button(result.errors > 0 ? '仍然导出' : actionLabel, true);
  go.addEventListener('click', async () => {
    go.disabled = true;
    closeModal();
    await onContinue();
  });
  const dialog = buildModal('导出前检查', wrap, [cancel, go]);
  showModal(dialog);
}

async function exportZip() {
  if (!state.project) {
    toast('请先打开项目');
    return;
  }
  try {
    const result = await buildCurrentExportCheck();
    if (!result) {
      return;
    }
    openExportCheckDialog(result, '导出 zip', async () => {
      await doExportZip();
    });
  } catch (e) {
    log('error', '导出检查失败：' + e.message);
    toast('导出检查失败：' + friendlyError(e));
  }
}

async function exportZipToOutput() {
  if (!state.project) {
    toast('请先打开项目');
    return;
  }
  try {
    const result = await buildCurrentExportCheck();
    if (!result) {
      return;
    }
    openExportCheckDialog(result, '导出到成品文件夹', async () => {
      await doExportZipToOutput();
    });
  } catch (e) {
    log('error', '导出检查失败：' + e.message);
    toast('导出检查失败：' + friendlyError(e));
  }
}

async function importZipProject() {
  try {
    const task = await runZipTask('zip.importStart', {});
    await loadProjects();
    toast('导入成功');
    if (task.data) {
      await openProject(task.data);
    }
  } catch (e) {
    toast('导入失败：' + e.message);
  }
}

/* ---------------- 剪贴板 / 长按选择菜单 ---------------- */

let internalClipboard = '';

async function clipboardWriteText(text) {
  const value = String(text || '');
  let ok = false;
  try {
    await call('clipboard.write', { content: value });
    ok = true;
  } catch (e) {
    try {
      await navigator.clipboard.writeText(value);
      ok = true;
    } catch (e2) {
      ok = false;
    }
  }
  if (ok) {
    internalClipboard = value;
  }
  return ok;
}

async function clipboardReadText() {
  // 读取系统剪贴板在 HarmonyOS 上需要受限权限；能读就读，读不到时先用 Web Clipboard，
  // 再退回本应用内的最近一次复制/剪切内容，保证应用内的复制粘贴链路可用。
  try {
    const text = await call('clipboard.read', {});
    if (text) {
      internalClipboard = text;
      return text;
    }
  } catch (e) {
    /* ignore */
  }
  try {
    const text = await navigator.clipboard.readText();
    if (text) {
      internalClipboard = text;
      return text;
    }
  } catch (e) {
    /* ignore */
  }
  return internalClipboard;
}

function mainSelectionTarget() {
  return {
    popup: false,
    getSelectedText: () => getSelectedText(),
    deleteSelection: () => insertTextNoFocus(''),
    insertText: (text) => insertTextNoFocus(text),
    selectAll: () => execNoFocus('selectAll'),
    undo: () => execNoFocus('undo'),
    redo: () => execNoFocus('redo'),
    focus: () => focusEditor()
  };
}

function popupSelectionTarget(popup) {
  const cm = popup.cm;
  return {
    popup: true,
    getSelectedText: () => cm.getSelection(),
    deleteSelection: () => cm.replaceSelection(''),
    insertText: (text) => cm.replaceSelection(text),
    selectAll: () => cm.execCommand('selectAll'),
    undo: () => cm.undo(),
    redo: () => cm.redo(),
    focus: () => cm.focus()
  };
}

async function copySelection(target) {
  const t = target || mainSelectionTarget();
  const text = t.getSelectedText();
  if (!text) {
    toast('请先选择内容');
    return;
  }
  const ok = await clipboardWriteText(text);
  toast(ok ? '已复制' : '复制失败');
}

async function cutSelection(target) {
  const t = target || mainSelectionTarget();
  const text = t.getSelectedText();
  if (!text) {
    toast('请先选择内容');
    return;
  }
  const ok = await clipboardWriteText(text);
  if (!ok) {
    toast('复制失败');
    return;
  }
  t.deleteSelection();
  toast('已剪切');
}

async function pasteClipboard(target) {
  const t = target || mainSelectionTarget();
  const text = await clipboardReadText();
  if (!text) {
    toast('剪贴板为空');
    return;
  }
  t.insertText(text);
  toast('已粘贴');
}

let selToolbar = null;
let selToolbarDismiss = null;

function hideSelectionToolbar(keepHandles) {
  if (selToolbar) {
    selToolbar.remove();
    selToolbar = null;
  }
  if (selToolbarDismiss) {
    document.removeEventListener('touchstart', selToolbarDismiss, true);
    document.removeEventListener('mousedown', selToolbarDismiss, true);
    selToolbarDismiss = null;
  }
  if (!keepHandles) {
    try {
      clearSelectionHandles();
      releaseSelectionKeyboard();
    } catch (e) {
      /* ignore */
    }
    if (codePopup && codePopup.removeSelectionHandles) {
      try {
        codePopup.removeSelectionHandles();
      } catch (e) {
        /* ignore */
      }
    }
  }
}

function showSelectionToolbar(info, target) {
  hideSelectionToolbar(true);
  const t = target || mainSelectionTarget();
  const bar = document.createElement('div');
  bar.className = 'sel-toolbar';
  if (t.popup) {
    bar.style.zIndex = '150';
  }
  const add = (label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.tabIndex = -1;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      fn();
    });
    bar.appendChild(b);
  };
  add('复制', async () => {
    await copySelection(t);
    hideSelectionToolbar();
  });
  add('剪切', async () => {
    await cutSelection(t);
    hideSelectionToolbar();
  });
  add('全选', () => {
    t.selectAll();
  });
  add('粘贴', async () => {
    await pasteClipboard(t);
    hideSelectionToolbar();
  });
  add('撤销', () => {
    t.undo();
  });
  add('重做', () => {
    t.redo();
  });
  add('键盘', () => {
    hideSelectionToolbar();
    t.focus();
  });
  add('悬浮', () => {
    hideSelectionToolbar();
    if (t.popup) {
      closeCodePopup();
    }
    openFloatingKeyboard();
  });
  const x = clampValue((info && info.x) || 120, 8, Math.max(8, window.innerWidth - 380));
  const y = clampValue(((info && info.y) || 120) - 54, 8, Math.max(8, window.innerHeight - 54));
  bar.style.left = x + 'px';
  bar.style.top = y + 'px';
  document.body.appendChild(bar);
  selToolbar = bar;
  selToolbarDismiss = (ev) => {
    if (bar.contains(ev.target)) {
      return;
    }
    if (ev.target && ev.target.closest && ev.target.closest('.sel-handle')) {
      return;
    }
    hideSelectionToolbar();
  };
  setTimeout(() => {
    document.addEventListener('touchstart', selToolbarDismiss, true);
    document.addEventListener('mousedown', selToolbarDismiss, true);
  }, 0);
}

/* ---------------- 悬浮键盘（内置，可拖动/缩放，不触发系统键盘） ---------------- */

const FKB_LAYOUTS = {
  abc: [
    [{ t: '123', page: 'sym', fn: true }, { t: '1' }, { t: '2' }, { t: '3' }, { t: '4' }, { t: '5' }, { t: '6' }, { t: '7' }, { t: '8' }, { t: '9' }, { t: '0' }, { t: '⌫', cmd: 'backspace', fn: true }],
    [{ t: 'Tab', cmd: 'tab', fn: true }, { t: 'q' }, { t: 'w' }, { t: 'e' }, { t: 'r' }, { t: 't' }, { t: 'y' }, { t: 'u' }, { t: 'i' }, { t: 'o' }, { t: 'p' }, { t: 'Enter', cmd: 'enter', fn: true }],
    [{ t: '⇧', cmd: 'shift', fn: true }, { t: 'a' }, { t: 's' }, { t: 'd' }, { t: 'f' }, { t: 'g' }, { t: 'h' }, { t: 'j' }, { t: 'k' }, { t: 'l' }, { t: ';' }, { t: "'" }],
    [{ t: '⇧', cmd: 'shift', fn: true }, { t: 'z' }, { t: 'x' }, { t: 'c' }, { t: 'v' }, { t: 'b' }, { t: 'n' }, { t: 'm' }, { t: ',' }, { t: '.' }, { t: '/' }, { t: '↑', cmd: 'up', fn: true }],
    [{ t: '符号', page: 'sym', fn: true, wide: true }, { t: '空格', cmd: 'space', wide: true }, { t: '<' }, { t: '>' }, { t: '=' }, { t: '"' }, { t: ':' }, { t: '←', cmd: 'left', fn: true }, { t: '↓', cmd: 'down', fn: true }, { t: '→', cmd: 'right', fn: true }]
  ],
  sym: [
    [{ t: 'ABC', page: 'abc', fn: true }, { t: '<' }, { t: '>' }, { t: '/' }, { t: '=' }, { t: '"' }, { t: "'" }, { t: ':' }, { t: ';' }, { t: '(' }, { t: ')' }, { t: '⌫', cmd: 'backspace', fn: true }],
    [{ t: 'Tab', cmd: 'tab', fn: true }, { t: '!' }, { t: '@' }, { t: '#' }, { t: '$' }, { t: '%' }, { t: '^' }, { t: '&' }, { t: '*' }, { t: '-' }, { t: '_' }, { t: 'Enter', cmd: 'enter', fn: true }],
    [{ t: '~' }, { t: '{' }, { t: '}' }, { t: '[' }, { t: ']' }, { t: '|' }, { t: '\\' }, { t: '+' }, { t: '?' }, { t: '←', cmd: 'left', fn: true }, { t: '→', cmd: 'right', fn: true }],
    [{ t: 'ABC', page: 'abc', fn: true, wide: true }, { t: '空格', cmd: 'space', wide: true }, { t: '.' }, { t: ',' }, { t: '↑', cmd: 'up', fn: true }, { t: '↓', cmd: 'down', fn: true }]
  ]
};

let fkbLayout = 'abc';
let fkbShift = false;
let fkbVisible = false;

function renderFloatingKeyboard() {
  const host = $('fkb-keys');
  if (!host) {
    return;
  }
  host.innerHTML = '';
  const rows = FKB_LAYOUTS[fkbLayout] || FKB_LAYOUTS.abc;
  for (const row of rows) {
    const rowEl = document.createElement('div');
    rowEl.className = 'fkb-row';
    for (const key of row) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.tabIndex = -1;
      btn.className = 'fkb-key' + (key.fn ? ' fn' : '') + (key.wide ? ' wide' : '') + (key.wider ? ' wider' : '') +
        (key.cmd === 'shift' && fkbShift ? ' active' : '');
      let label = key.t || '';
      if (fkbLayout === 'abc' && fkbShift && /^[a-z]$/.test(label)) {
        label = label.toUpperCase();
      }
      btn.textContent = label;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        handleFloatingKey(key);
      });
      rowEl.appendChild(btn);
    }
    host.appendChild(rowEl);
  }
}

function handleFloatingKey(key) {
  if (key.page) {
    fkbLayout = key.page;
    fkbShift = false;
    renderFloatingKeyboard();
    return;
  }
  if (key.cmd === 'shift') {
    fkbShift = !fkbShift;
    renderFloatingKeyboard();
    return;
  }
  switch (key.cmd) {
    case 'backspace':
      backspaceNoFocus();
      return;
    case 'space':
      insertTextNoFocus(' ');
      return;
    case 'enter':
      execNoFocus('newlineAndIndent');
      return;
    case 'tab':
      execNoFocus('indentMore');
      return;
    case 'left':
      execNoFocus('goCharLeft');
      return;
    case 'right':
      execNoFocus('goCharRight');
      return;
    case 'up':
      execNoFocus('goLineUp');
      return;
    case 'down':
      execNoFocus('goLineDown');
      return;
    default:
      break;
  }
  if (key.t) {
    let text = key.t;
    if (fkbLayout === 'abc' && fkbShift && /^[a-z]$/.test(text)) {
      text = text.toUpperCase();
      fkbShift = false;
      renderFloatingKeyboard();
    }
    insertTextNoFocus(text);
  }
}

function saveFkbRect() {
  const el = $('float-kb');
  if (!el) {
    return;
  }
  const rect = el.getBoundingClientRect();
  try {
    localStorage.setItem('ws.fkb.rect', JSON.stringify({
      left: Math.round(rect.left),
      top: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    }));
  } catch (e) {
    /* ignore */
  }
}

function placeFloatingKeyboard() {
  const el = $('float-kb');
  if (!el) {
    return;
  }
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem('ws.fkb.rect') || 'null');
  } catch (e) {
    saved = null;
  }
  const maxW = Math.max(280, window.innerWidth - 8);
  const maxH = Math.max(170, window.innerHeight - 8);
  if (saved && saved.width && saved.height) {
    el.style.width = clampValue(saved.width, 280, maxW) + 'px';
    el.style.height = clampValue(saved.height, 170, maxH) + 'px';
    el.style.left = clampValue(saved.left, 4, Math.max(4, window.innerWidth - 80)) + 'px';
    el.style.top = clampValue(saved.top, 4, Math.max(4, window.innerHeight - 40)) + 'px';
  } else {
    const w = Math.min(560, maxW);
    const h = Math.min(260, maxH);
    el.style.width = w + 'px';
    el.style.height = h + 'px';
    el.style.left = Math.max(4, window.innerWidth - w - 12) + 'px';
    el.style.top = Math.max(4, window.innerHeight - h - 12) + 'px';
  }
}

function openFloatingKeyboard() {
  const el = $('float-kb');
  if (!el) {
    return;
  }
  el.classList.remove('hidden');
  fkbVisible = true;
  document.body.classList.add('fkb-open');
  const btn = $('btn-float-kb');
  if (btn) {
    btn.classList.add('active');
  }
  placeFloatingKeyboard();
  renderFloatingKeyboard();
  try {
    const active = document.activeElement;
    if (active && active.blur) {
      active.blur();
    }
  } catch (e) {
    /* ignore */
  }
}

function closeFloatingKeyboard() {
  const el = $('float-kb');
  fkbVisible = false;
  document.body.classList.remove('fkb-open');
  if (el) {
    el.classList.add('hidden');
  }
  const btn = $('btn-float-kb');
  if (btn) {
    btn.classList.remove('active');
  }
}

function toggleFloatingKeyboard() {
  if (fkbVisible) {
    closeFloatingKeyboard();
  } else {
    openFloatingKeyboard();
  }
}

function initFloatingKeyboard() {
  const el = $('float-kb');
  const head = $('fkb-head');
  const resize = $('fkb-resize');
  const closeBtn = $('fkb-close');
  if (!el || !head || !resize) {
    return;
  }
  closeBtn.addEventListener('click', closeFloatingKeyboard);
  let drag = null;
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest && e.target.closest('#fkb-close')) {
      return;
    }
    const rect = el.getBoundingClientRect();
    drag = { id: e.pointerId, mode: 'move', offX: e.clientX - rect.left, offY: e.clientY - rect.top };
    try {
      head.setPointerCapture(e.pointerId);
    } catch (err) {
      /* ignore */
    }
    e.preventDefault();
  });
  resize.addEventListener('pointerdown', (e) => {
    const rect = el.getBoundingClientRect();
    drag = { id: e.pointerId, mode: 'resize', w: rect.width, h: rect.height, x: e.clientX, y: e.clientY };
    try {
      resize.setPointerCapture(e.pointerId);
    } catch (err) {
      /* ignore */
    }
    e.preventDefault();
  });
  const onMove = (e) => {
    if (!drag || e.pointerId !== drag.id) {
      return;
    }
    if (drag.mode === 'move') {
      const left = clampValue(e.clientX - drag.offX, 4, Math.max(4, window.innerWidth - 60));
      const top = clampValue(e.clientY - drag.offY, 4, Math.max(4, window.innerHeight - 40));
      el.style.left = left + 'px';
      el.style.top = top + 'px';
    } else {
      const w = clampValue(drag.w + (e.clientX - drag.x), 280, window.innerWidth - 8);
      const h = clampValue(drag.h + (e.clientY - drag.y), 170, window.innerHeight - 8);
      el.style.width = w + 'px';
      el.style.height = h + 'px';
    }
    e.preventDefault();
  };
  const onUp = (e) => {
    if (!drag || e.pointerId !== drag.id) {
      return;
    }
    drag = null;
    saveFkbRect();
  };
  head.addEventListener('pointermove', onMove);
  resize.addEventListener('pointermove', onMove);
  head.addEventListener('pointerup', onUp);
  resize.addEventListener('pointerup', onUp);
  head.addEventListener('pointercancel', onUp);
  resize.addEventListener('pointercancel', onUp);
  window.addEventListener('resize', () => {
    if (fkbVisible) {
      placeFloatingKeyboard();
    }
  });
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!t || !fkbVisible) {
      return;
    }
    if ((t.tagName === 'TEXTAREA' || t.isContentEditable) && t.closest && t.closest('#editor-host')) {
      closeFloatingKeyboard();
    }
  });
}

function initCodePopup() {
  const closeBtn = $('code-pop-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => closeCodePopup());
  }
  document.addEventListener('focusin', (e) => {
    if (!codePopupVisible()) {
      return;
    }
    const t = e.target;
    if (codePopup.root.contains(t)) {
      return;
    }
    if (t && t.closest && (t.closest('.sel-toolbar') || t.closest('.sel-handle'))) {
      return;
    }
    closeCodePopup();
  });
}

function codePopupVisible() {
  return !!(codePopup && !codePopup.root.classList.contains('hidden'));
}

function isInMainEditor(el) {
  return !!(el && el.closest && el.closest('#editor-host'));
}

/** 只有由主代码区聚焦而弹出系统键盘时，才显示虚拟代码输入窗。 */
function maybeOpenCodePopup() {
  if (systemKeyboardHeight <= 0 || codePopupVisible()) {
    return;
  }
  if (!state.project || !state.activePath) {
    return;
  }
  if (!isInMainEditor(document.activeElement)) {
    return;
  }
  openCodePopup();
}

function attachCodePopupTouchSelection(popup) {
  const cm = popup.cm;
  const wrapper = cm.getWrapperElement();
  let touchActive = false;
  let pressTimer = null;
  let pressStart = null;
  let pressFired = false;
  let savedSelection = null;

  const selectAt = (x, y) => {
    pressFired = true;
    const pos = cm.coordsChar({ left: x, top: y }, 'window');
    const line = cm.getLine(pos.line) || '';
    const word = cm.findWordAt(pos);
    let anchor = word && word.anchor;
    let head = word && word.head;
    const wordLen = anchor && head && anchor.line === head.line ? Math.abs(head.ch - anchor.ch) : 0;
    if (!anchor || !head || anchor.line !== head.line || wordLen < 2) {
      anchor = { line: pos.line, ch: 0 };
      head = { line: pos.line, ch: line.length };
    }
    cm.setSelection(anchor, head);
    savedSelection = { anchor: anchor, head: head };
    showSelectionToolbar({ x: x, y: y }, popupSelectionTarget(popup));
  };

  wrapper.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) {
      clearTimeout(pressTimer);
      return;
    }
    touchActive = true;
    pressFired = false;
    savedSelection = null;
    const t = e.touches[0];
    pressStart = { x: t.clientX, y: t.clientY };
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      if (pressStart) {
        selectAt(pressStart.x, pressStart.y);
      }
    }, 380);
  }, { passive: true });

  wrapper.addEventListener('touchmove', (e) => {
    if (!pressStart || e.touches.length !== 1) {
      return;
    }
    const t = e.touches[0];
    if (!pressFired) {
      if (Math.abs(t.clientX - pressStart.x) > 8 || Math.abs(t.clientY - pressStart.y) > 8) {
        clearTimeout(pressTimer);
        pressStart = null;
      }
      return;
    }
    if (savedSelection) {
      const pos = cm.coordsChar({ left: t.clientX, top: t.clientY }, 'window');
      savedSelection.head = pos;
      cm.setSelection(savedSelection.anchor, pos);
      e.preventDefault();
    }
  }, { passive: false });

  const endTouch = () => {
    clearTimeout(pressTimer);
    pressStart = null;
    touchActive = false;
    const wasPress = pressFired;
    pressFired = false;
    if (wasPress && savedSelection) {
      const sel = savedSelection;
      setTimeout(() => {
        try {
          if (!cm.somethingSelected()) {
            cm.setSelection(sel.anchor, sel.head);
          }
        } catch (err) {
          /* ignore */
        }
      }, 30);
    }
  };
  wrapper.addEventListener('touchend', endTouch, { passive: true });
  wrapper.addEventListener('touchcancel', endTouch, { passive: true });
  wrapper.addEventListener('contextmenu', (e) => {
    if (touchActive) {
      e.preventDefault();
      if (!pressFired) {
        selectAt(e.clientX, e.clientY);
      }
    }
  });
}

function attachCodePopupSelectionHandles(popup) {
  const cm = popup.cm;
  let handleEls = null;

  const removeHandles = () => {
    if (handleEls) {
      handleEls.start.remove();
      handleEls.end.remove();
      handleEls = null;
    }
  };

  const positionHandles = () => {
    if (!handleEls) {
      return;
    }
    if (!cm.somethingSelected()) {
      removeHandles();
      return;
    }
    const sel = cm.listSelections()[0];
    const startPos = sel.from();
    const endPos = sel.to();
    const s = cm.charCoords(startPos, 'window');
    const e = cm.charCoords(endPos, 'window');
    handleEls.start.style.left = s.left + 'px';
    handleEls.start.style.top = (s.bottom - 2) + 'px';
    handleEls.end.style.left = e.right + 'px';
    handleEls.end.style.top = (e.bottom - 2) + 'px';
  };

  const dragHandle = (e, which) => {
    const sel = cm.listSelections()[0];
    if (!sel) {
      return;
    }
    const from = sel.from();
    const to = sel.to();
    const pos = cm.coordsChar({ left: e.clientX, top: e.clientY }, 'window');
    if (which === 'start') {
      cm.setSelection(pos, to);
    } else {
      cm.setSelection(from, pos);
    }
    positionHandles();
  };

  const showHandles = () => {
    if (!cm.somethingSelected()) {
      removeHandles();
      return;
    }
    if (!handleEls) {
      const start = document.createElement('div');
      start.className = 'sel-handle sel-handle-start';
      start.style.zIndex = '151';
      const end = document.createElement('div');
      end.className = 'sel-handle sel-handle-end';
      end.style.zIndex = '151';
      document.body.appendChild(start);
      document.body.appendChild(end);
      handleEls = { start: start, end: end };
      const attach = (el, which) => {
        let dragId = null;
        el.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          dragId = ev.pointerId;
          try {
            el.setPointerCapture(ev.pointerId);
          } catch (err) {
            /* ignore */
          }
          dragHandle(ev, which);
        });
        el.addEventListener('pointermove', (ev) => {
          if (dragId !== ev.pointerId) {
            return;
          }
          dragHandle(ev, which);
          ev.preventDefault();
        });
        const up = (ev) => {
          if (dragId === ev.pointerId) {
            dragId = null;
          }
        };
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      };
      attach(start, 'start');
      attach(end, 'end');
    }
    positionHandles();
  };

  cm.on('cursorActivity', () => {
    if (cm.somethingSelected()) {
      showHandles();
    } else {
      removeHandles();
    }
  });
  cm.on('scroll', positionHandles);
  window.addEventListener('resize', positionHandles);
  popup.removeSelectionHandles = removeHandles;
}

function ensureCodePopup() {
  if (codePopup) {
    return codePopup;
  }
  const root = $('code-pop');
  const host = $('code-pop-editor');
  if (!root || !host || !window.CodeMirror) {
    return null;
  }
  const cm = window.CodeMirror(host, {
    value: '',
    mode: 'htmlmixed',
    lineNumbers: true,
    indentUnit: 2,
    tabSize: 2,
    lineWrapping: true,
    matchBrackets: true,
    autoCloseBrackets: true,
    autoCloseTags: true,
    styleActiveLine: true,
    theme: 'material-darker',
    hintOptions: { completeSingle: false },
    extraKeys: {
      'Ctrl-S': () => manualSave(),
      'Cmd-S': () => manualSave()
    }
  });
  codePopup = { root: root, host: host, cm: cm, lastValue: '', syncing: false };
  attachHintsToEditor(cm);
  attachCodePopupTouchSelection(codePopup);
  attachCodePopupSelectionHandles(codePopup);
  cm.on('change', () => {
    if (!codePopup || codePopup.syncing) {
      return;
    }
    const next = cm.getValue();
    if (next === codePopup.lastValue) {
      return;
    }
    const current = getValue();
    codePopup.lastValue = next;
    applyDiffEdit(current, next);
  });
  return codePopup;
}

function openCodePopup() {
  if (!state.project || !state.activePath) {
    return;
  }
  const popup = ensureCodePopup();
  if (!popup) {
    return;
  }
  const content = getValue();
  popup.syncing = true;
  try {
    const mode = modeForPath(state.activePath) || 'htmlmixed';
    if (popup.cm.getOption('mode') !== mode) {
      popup.cm.setOption('mode', mode);
    }
    if (popup.cm.getValue() !== content) {
      popup.cm.setValue(content);
    }
    popup.cm.setCursor(getEditorCursor());
  } finally {
    popup.syncing = false;
  }
  popup.lastValue = content;
  $('code-pop-title').textContent = '代码输入 · ' + state.activePath;
  hideSelectionToolbar(true);
  try {
    clearSelectionHandles();
  } catch (e) {
    /* ignore */
  }
  setMainHintsSuppressed(true);
  popup.root.classList.remove('hidden');
  popup.cm.refresh();
  popup.cm.focus();
  reportNativeShortcutBar();
  reportNativeModeBar();
  setTimeout(() => {
    if (!codePopupVisible()) {
      return;
    }
    try {
      const cursor = popup.cm.getCursor();
      popup.cm.scrollIntoView({ line: cursor.line, ch: cursor.ch }, 0);
      popup.cm.refresh();
    } catch (e) {
      /* ignore */
    }
  }, 40);
}

function closeCodePopup() {
  if (!codePopup) {
    return;
  }
  codePopup.root.classList.add('hidden');
  hideSelectionToolbar();
  setMainHintsSuppressed(false);
  try {
    const input = codePopup.cm.getInputField();
    if (input) {
      input.blur();
    }
  } catch (e) {
    /* ignore */
  }
  reportNativeShortcutBar();
  reportNativeModeBar();
}

const MENUS = {
  file: [
    { label: '新建 HTML 页面', key: 'Ctrl+N', action: () => newHtmlPage() },
    { label: '模板中心（原生 ArkTS）…', action: () => openNativeTemplateCenter() },
    { label: '从手机文件打开…', action: () => openFromFiles() },
    { label: '保存', key: 'Ctrl+S', action: () => manualSave() },
    { label: '本地历史快照…', action: () => openHistoryDialog() },
    { label: '项目版本快照（原生 ArkTS）…', action: () => openNativeSnapshotCenter() },
    { sep: true },
    { label: '项目列表…', action: async () => { await loadProjects(); openProjectsDialog(true); } },
    { label: '导入 zip 项目…', action: () => importZipProject() },
    { label: '导出 zip', action: () => exportZip() },
    { label: '导出到成品文件夹', action: () => exportZipToOutput() },
    { sep: true },
    { label: '离线同步（Git 补丁）…', action: () => openSyncDialog() }
  ],
  edit: [
    { label: '撤销', key: 'Ctrl+Z', action: () => execCommand('undo') },
    { label: '重做', key: 'Ctrl+Y', action: () => execCommand('redo') },
    { sep: true },
    { label: '全选', key: 'Ctrl+A', action: () => execCommand('selectAll') },
    { label: '复制', key: 'Ctrl+C', action: () => copySelection() },
    { label: '剪切', key: 'Ctrl+X', action: () => cutSelection() },
    { label: '粘贴', key: 'Ctrl+V', action: () => pasteClipboard() },
    { sep: true },
    { label: '查找', key: 'Ctrl+F', action: () => execCommand('findPersistent') },
    { label: '替换', action: () => execCommand('replace') },
    { label: '项目中查找/替换…', key: 'Ctrl+Shift+F', action: () => openProjectSearchDialog() },
    { label: '切换注释', key: 'Ctrl+/', action: () => { toggleCommentSelection(); } },
    { label: '应用注释', action: () => { const ok = applyCommentSelection(); toast(ok ? '已应用注释' : '当前选择已是注释或无法添加注释'); } },
    { label: '删除注释', action: () => { const ok = removeCommentSelection(); toast(ok ? '已删除注释' : '没有可删除的注释'); } },
    { label: '代码提示', key: 'Ctrl+Space', action: () => execCommand('autocomplete') }
  ],
  tools: [
    { label: '代码提示', key: 'Ctrl+Space', action: () => execCommand('autocomplete') },
    { label: '检查当前文件语法', action: () => runCodeCheck() },
    { label: '格式化当前文件（Prettier）', action: () => runFormatCurrent() },
    { label: '切换注释', key: 'Ctrl+/', action: () => { toggleCommentSelection(); } },
    { sep: true },
    { label: '刷新预览', action: () => refreshPreview().then(() => toast('已刷新')) },
    { label: '清空控制台', action: () => { const box = $('console-log'); if (box) { box.innerHTML = ''; } } },
    { label: '切换主题', action: () => toggleTheme() },
    { sep: true },
    { label: '悬浮键盘', action: () => toggleFloatingKeyboard() }
  ],
  find: [
    { label: '项目中查找/替换…', key: 'Ctrl+Shift+F', action: () => openProjectSearchDialog() },
    { sep: true },
    { label: '查找', key: 'Ctrl+F', action: () => execCommand('findPersistent') },
    { label: '替换', action: () => execCommand('replace') },
    { sep: true },
    { label: '查找下一个', key: 'Enter', action: () => execCommand('findNext') },
    { label: '查找上一个', action: () => execCommand('findPrev') },
    { label: '清除查找高亮', action: () => execCommand('clearSearch') }
  ],
  view: [
    { label: '代码视图', action: () => setMode('code') },
    { label: '拆分视图', action: () => setMode('split') },
    { label: '实时视图', action: () => setMode('design') },
    { sep: true },
    { label: '刷新预览', action: () => refreshPreview().then(() => toast('已刷新')) },
    { label: '在应用内浏览器打开', action: () => openInAppBrowser() },
    { label: '切换主题', action: () => toggleTheme() }
  ],
  insert: [
    { label: '标题 H1', action: () => insertSnippet('<h1>标题文字</h1>') },
    { label: '段落', action: () => insertSnippet('<p>段落文字</p>') },
    { label: '链接', action: () => insertSnippet('<a href="#">链接文字</a>') },
    { label: '图片', action: () => insertSnippet('<img src="assets/image.png" alt="图片">') },
    { label: '表格', action: () => insertSnippet(INSERT_HTML[9].html) },
    { label: '表单', action: () => insertSnippet(INSERT_FORM[0].html) },
    { label: '页面骨架', action: () => insertSnippet(SNIPPETS[0].html) }
  ],
  site: [
    { label: '项目管理…', action: async () => { await loadProjects(); openProjectsDialog(true); } },
    { label: '打开已有文件夹…', action: () => openFolderProject() },
    { label: '从手机文件打开…', action: () => openFromFiles() },
    { label: '导入 zip…', action: () => importZipProject() },
    { label: '导出 zip', action: () => exportZip() },
    { label: '导出到成品文件夹', action: () => exportZipToOutput() }
  ],
  window: [
    { label: '文件面板', action: () => windowPanel('files') },
    { label: 'CSS 设计器', action: () => windowPanel('css') },
    { label: 'DOM 树', action: () => windowPanel('dom') },
    { label: '代码片段', action: () => windowPanel('snippets') },
    { label: '组件面板', action: () => windowPanel('components') },
    { sep: true },
    { label: '属性面板', action: () => { if (isPhone() || document.body.getAttribute('data-land') === '1' || halfFoldActive) toggleDrawer('props-panel'); } },
    { label: '控制台', action: () => $('console-drawer').classList.toggle('open') },
    { sep: true },
    { label: '悬浮键盘', action: () => toggleFloatingKeyboard() },
    { label: '系统键盘', action: () => focusEditor() }
  ],
  help: [
    { label: '新手引导（6 步做出第一页）', action: () => (guideVisible ? closeGuide() : openGuide(true)) },
    { label: '重新开始新手引导', action: () => resetGuideAndOpen() },
    { label: '学习记录…', action: () => openLearningRecordDialog() },
    { sep: true },
    { label: '设置…', action: () => openSettingsDialog() },
    { label: '关于垒页台WebPro', action: () => toast('垒页台WebPro 1.4.3 · 鸿蒙上的网页设计工作台') },
    { label: '隐私政策', action: () => showLegalDocument('privacy') },
    { label: '用户协议', action: () => showLegalDocument('terms') },
    { label: '开源许可', action: () => openLicenseDialog() }
  ]
};

async function openLicenseDialog() {  let text = '';
  try {
    const res = await fetch('vendor/codemirror/LICENSE');
    text = await res.text();
  } catch (e) {
    text = 'MIT License\n\nCopyright (C) 2017 by Marijn Haverbeke and others\n\nSee vendor/codemirror/LICENSE.';
  }
  let prettierText = '';
  try {
    const res2 = await fetch('vendor/prettier/LICENSE');
    prettierText = await res2.text();
  } catch (e) {
    prettierText = 'MIT License — Copyright © James Long and contributors. See vendor/prettier/LICENSE.';
  }
  let jsdiffText = '';
  try {
    const res3 = await fetch('vendor/jsdiff/LICENSE');
    jsdiffText = await res3.text();
  } catch (e) {
    jsdiffText = 'BSD 3-Clause License — Copyright (c) 2009-2015, Kevin Decker. See vendor/jsdiff/LICENSE.';
  }
  const pre = document.createElement('pre');
  pre.className = 'license-text';
  pre.textContent = 'CodeMirror 5.65.18\n\n' + text +
    '\n\n============================================================\n\nPrettier 2.8.8 (formatting engine)\n\n' + prettierText +
    '\n\n============================================================\n\njsdiff 5.2.0 (offline patch engine)\n\n' + jsdiffText;
  const close = button('关闭 Close');
  close.addEventListener('click', closeModal);
  const modal = buildModal('开源许可 Open Source Licenses', pre, [close]);
  showModal(modal);
}

/* ---------------- 设置 ---------------- */

async function openSettingsDialog() {
  const wrap = document.createElement('div');
  wrap.className = 'settings-dialog';

  const makeSection = (title) => {
    const sec = document.createElement('section');
    sec.className = 'settings-section';
    const head = document.createElement('div');
    head.className = 'settings-title';
    head.textContent = title;
    sec.appendChild(head);
    wrap.appendChild(sec);
    return sec;
  };

  // 外观
  const secAppearance = makeSection('外观');
  const themeRow = document.createElement('div');
  themeRow.className = 'settings-row';
  const themeText = document.createElement('div');
  themeText.className = 'settings-text';
  themeText.innerHTML = '<div class="settings-name">主题</div><div class="settings-hint">深色 / 浅色，状态栏和导航栏会跟着切换</div>';
  const seg = document.createElement('div');
  seg.className = 'settings-seg';
  const darkBtn = document.createElement('button');
  darkBtn.className = 'settings-seg-btn' + (state.theme === 'dark' ? ' active' : '');
  darkBtn.textContent = '深色';
  const lightBtn = document.createElement('button');
  lightBtn.className = 'settings-seg-btn' + (state.theme === 'light' ? ' active' : '');
  lightBtn.textContent = '浅色';
  const syncThemeButtons = () => {
    darkBtn.classList.toggle('active', state.theme === 'dark');
    lightBtn.classList.toggle('active', state.theme === 'light');
  };
  darkBtn.addEventListener('click', () => {
    applyTheme('dark');
    syncThemeButtons();
  });
  lightBtn.addEventListener('click', () => {
    applyTheme('light');
    syncThemeButtons();
  });
  seg.appendChild(darkBtn);
  seg.appendChild(lightBtn);
  themeRow.appendChild(themeText);
  themeRow.appendChild(seg);
  secAppearance.appendChild(themeRow);

  // 应用图标（原生 alternateIcons：可固定五套之一，也可跟随系统深浅色）
  const secIcon = makeSection('应用图标');
  const iconPicker = document.createElement('div');
  iconPicker.className = 'icon-picker';
  const ICON_MODES = [
    { key: 'matte', name: '01 哑光白' },
    { key: 'glass', name: '02 冷白玻璃' },
    { key: 'light', name: '03 浅色' },
    { key: 'ceramic', name: '04 暖白陶瓷' },
    { key: 'glass_color', name: '05 彩色玻璃' }
  ];
  const iconNames = { follow: '跟随系统深浅色', matte: '01 哑光白', glass: '02 冷白玻璃', light: '03 浅色', ceramic: '04 暖白陶瓷', glass_color: '05 彩色玻璃' };

  const followBtn = document.createElement('button');
  followBtn.type = 'button';
  followBtn.className = 'icon-follow';
  followBtn.dataset.iconMode = 'follow';
  const followPreview = document.createElement('span');
  followPreview.className = 'icon-follow-preview';
  for (const src of [ICON_PREVIEWS.light, ICON_PREVIEWS.glass_color]) {
    const im = document.createElement('img');
    im.src = src;
    im.alt = '';
    im.draggable = false;
    followPreview.appendChild(im);
  }
  const followText = document.createElement('span');
  followText.className = 'icon-follow-text';
  const followName = document.createElement('span');
  followName.className = 'icon-choice-name';
  followName.textContent = '跟随系统深浅色';
  const followSub = document.createElement('span');
  followSub.className = 'icon-choice-sub';
  followSub.textContent = '浅色系统用 03 浅色，深色系统用 05 彩色玻璃';
  followText.appendChild(followName);
  followText.appendChild(followSub);
  const followTag = document.createElement('span');
  followTag.className = 'icon-follow-tag';
  followTag.textContent = '跟随中';
  followBtn.appendChild(followPreview);
  followBtn.appendChild(followText);
  followBtn.appendChild(followTag);
  iconPicker.appendChild(followBtn);

  const iconGrid = document.createElement('div');
  iconGrid.className = 'icon-grid';
  for (const def of ICON_MODES) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'icon-choice';
    card.dataset.iconMode = def.key;
    const thumb = document.createElement('img');
    thumb.className = 'icon-thumb';
    thumb.src = ICON_PREVIEWS[def.key] || '';
    thumb.alt = '';
    thumb.draggable = false;
    const label = document.createElement('span');
    label.className = 'icon-choice-name';
    label.textContent = def.name;
    card.appendChild(thumb);
    card.appendChild(label);
    iconGrid.appendChild(card);
  }
  iconPicker.appendChild(iconGrid);
  const iconHint = document.createElement('div');
  iconHint.className = 'settings-hint icon-picker-hint';
  iconHint.textContent = '点击下方图标即可更换手机桌面上的应用图标。';
  secIcon.appendChild(iconPicker);
  secIcon.appendChild(iconHint);
  wrap.appendChild(secIcon);

  const iconButtons = Array.from(iconPicker.querySelectorAll('[data-icon-mode]'));
  const applyIconInfo = (info) => {
    if (!info) {
      return;
    }
    for (const btn of iconButtons) {
      btn.classList.toggle('active', btn.dataset.iconMode === info.mode);
    }
    if (info.mode === 'follow') {
      iconHint.textContent = '跟随系统：浅色系统用「03 浅色」，深色系统用「05 彩色玻璃」。系统切换深浅色后，启动或回到应用时会自动更新桌面图标。';
    } else {
      iconHint.textContent = '已固定使用「' + (iconNames[info.mode] || info.mode) + '」，不随系统深浅色变化。';
    }
  };
  let iconBusy = false;
  try {
    applyIconInfo(await call('icon.get', {}));
  } catch (e) {
    iconHint.textContent = '当前设备暂不支持自定义应用图标。';
  }
  const chooseIcon = async (mode) => {
    if (iconBusy) {
      return;
    }
    iconBusy = true;
    try {
      let info = await call('icon.set', { iconMode: mode });
      applyIconInfo(info);
      for (let i = 0; i < 14; i++) {
        await new Promise((resolve) => setTimeout(resolve, 160));
        info = await call('icon.get', {});
        applyIconInfo(info);
        if (info.state === 'applied' || info.state === 'error') {
          break;
        }
      }
      if (info.state === 'error') {
        throw new Error(info.message || '系统未允许切换图标');
      }
      toast('已切换为「' + (iconNames[mode] || mode) + '」');
    } catch (e) {
      toast('切换图标失败：' + (e && e.message ? e.message : '请稍后再试'));
    } finally {
      iconBusy = false;
    }
  };
  for (const btn of iconButtons) {
    btn.addEventListener('click', () => chooseIcon(btn.dataset.iconMode));
  }

  // 文件夹（工作区固定为应用沙箱目录；成品文件夹可用系统选择器更改）
  const secFolders = makeSection('文件夹');
  let settingsInfo = null;
  try {
    settingsInfo = await call('settings.get', {});
  } catch (e) {
    settingsInfo = null;
  }
  const folderDefs = [
    { key: 'workspace', name: '工作区文件夹', hint: '新建/导入的站点保存在应用目录的 workspace 中' },
    {
      key: 'output',
      name: '成品文件夹',
      hint: (state.info && state.info.canPickFolder)
        ? '「导出到成品文件夹」的 zip 默认保存在这里，可点「更改…」选择其他文件夹'
        : '「导出到成品文件夹」的 zip 保存在应用目录的 output 中（当前设备的系统选择器不支持选择文件夹）'
    }
  ];
  const folderValues = { workspace: '', output: '' };
  const applyFolderInfo = (info) => {
    if (!info) {
      return;
    }
    folderValues.workspace = (info.workspaceUri && info.workspaceUri.length > 0)
      ? ('自定义：' + (info.workspacePath || info.workspaceUri))
      : ('默认（应用目录）：' + (info.workspacePath || ''));
    folderValues.output = (info.outputUri && info.outputUri.length > 0)
      ? ('自定义：' + (info.outputPath || info.outputUri))
      : ('默认（应用目录）：' + (info.outputPath || ''));
  };
  applyFolderInfo(settingsInfo);
  for (const def of folderDefs) {
    const row = document.createElement('div');
    row.className = 'settings-row settings-folder-row';
    const text = document.createElement('div');
    text.className = 'settings-text';
    const nm = document.createElement('div');
    nm.className = 'settings-name';
    nm.textContent = def.name;
    const val = document.createElement('div');
    val.className = 'settings-path';
    val.textContent = folderValues[def.key] || '（尚未获取到设置）';
    const hnt = document.createElement('div');
    hnt.className = 'settings-hint';
    hnt.textContent = def.hint;
    text.appendChild(nm);
    text.appendChild(val);
    text.appendChild(hnt);
    const actions = document.createElement('div');
    actions.className = 'settings-links';
    const changeBtn = button('更改…');
    const resetBtn = button('恢复默认');
    changeBtn.addEventListener('click', async () => {
      try {
        const task = await runZipTask('folder.pickStart', { kind: def.key });
        if (task && task.data) {
          applyFolderInfo(task.data);
          val.textContent = folderValues[def.key];
          toast('已设置' + def.name);
          if (def.key === 'workspace') {
            await loadProjects();
          }
        }
      } catch (e) {
        toast(e && e.message ? e.message : '未选择文件夹');
      }
    });
    resetBtn.addEventListener('click', async () => {
      try {
        const patch = def.key === 'workspace' ? { workspaceUri: '' } : { outputUri: '' };
        const info2 = await call('settings.set', patch);
        applyFolderInfo(info2);
        val.textContent = folderValues[def.key];
        toast('已恢复默认');
      } catch (e) {
        toast('操作失败：' + e.message);
      }
    });
    if (def.key !== 'workspace' && state.info && state.info.canPickFolder) {
      actions.appendChild(changeBtn);
    }
    actions.appendChild(resetBtn);
    row.appendChild(text);
    row.appendChild(actions);
    secFolders.appendChild(row);
  }

  // 隐私与协议
  const secPrivacy = makeSection('隐私与协议');
  const privacyRow = document.createElement('div');
  privacyRow.className = 'settings-links';
  const privacyBtn = button('隐私声明');
  privacyBtn.addEventListener('click', () => openPrivacyStatementDialog());
  const licenseBtn = button('开源许可');
  licenseBtn.addEventListener('click', () => openLicenseDialog());
  privacyRow.appendChild(privacyBtn);
  privacyRow.appendChild(licenseBtn);
  secPrivacy.appendChild(privacyRow);
  const privacyHint = document.createElement('div');
  privacyHint.className = 'settings-hint';
  privacyHint.textContent = '离线版：不收集、不上传个人信息；不申请网络权限，只在您选择成品文件夹或真实项目文件夹时使用文件 URI 持久化访问授权；不包含联网功能。可在「帮助」中查看完整的《隐私政策》《用户协议》。';
  secPrivacy.appendChild(privacyHint);

  // 关于
  const secAbout = makeSection('关于');
  const aboutRow = document.createElement('div');
  aboutRow.className = 'settings-row';
  const aboutText = document.createElement('div');
  aboutText.className = 'settings-text';
  aboutText.innerHTML = '<div class="settings-name">垒页台WebPro 1.4.3（离线版）</div><div class="settings-hint">鸿蒙上的网页设计工作台 · com.leiyetai.webpro</div>';
  aboutRow.appendChild(aboutText);
  secAbout.appendChild(aboutRow);

  const close = button('关闭', true);
  close.addEventListener('click', closeModal);
  showModal(buildModal('设置', wrap, [close]));
}

function openPrivacyStatementDialog() {
  const wrap = document.createElement('div');
  wrap.className = 'privacy-statement';
  wrap.innerHTML =
    '<p><strong>垒页台WebPro 隐私声明（离线版）</strong></p>' +
    '<p>1. 本应用不收集、不上传您的个人信息，不含统计或广告 SDK。</p>' +
    '<p>2. 您的站点文件保存在本机：新建项目在应用目录；在支持系统文件夹选择器的设备上，可通过「打开已有文件夹…」授权并原地编辑您的真实项目文件夹，或由您在设置中指定成品文件夹。</p>' +
    '<p>3. 本应用不申请网络权限（包括 INTERNET），只声明「文件 URI 持久化访问」权限（ohos.permission.FILE_ACCESS_PERSIST）：用于保存您主动选择的成品文件夹或真实项目文件夹的访问授权，只读写这些已授权目录；不会读取其他文件。</p>' +
    '<p>4. 本应用不提供系统浏览器、回环 HTTP 预览或 CDN 模板。完整的《隐私政策》《用户协议》可在「帮助」菜单中查看。</p>';
  const back = button('返回', true);
  back.addEventListener('click', openSettingsDialog);
  showModal(buildModal('隐私声明', wrap, [back]));
}

function windowPanel(name) {
  if (isPhone() || document.body.getAttribute('data-land') === '1') {
    if (name === 'css') {
      openCssModal();
      return;
    }
    if (isPhone()) {
      $('sidebar').classList.add('open');
    }
  }
  showRightTab(name);
}

/** 直板机竖屏：CSS 设计器以底部弹窗打开；横屏仍在右侧栏。 */
function openCssModal() {
  if (cssModalOpen || !state.project || !state.activePath) {
    if (!state.project || !state.activePath) {
      toast('请先打开项目');
    }
    return;
  }
  if (!isPhone() && document.body.getAttribute('data-land') !== '1') {
    windowPanel('css');
    return;
  }
  const panel = $('css-designer');
  const modal = $('css-modal');
  const body = $('css-modal-body');
  if (!panel || !modal || !body) {
    return;
  }
  cssDesignerParent = panel.parentElement;
  cssDesignerNext = panel.nextElementSibling;
  closeCodePopup();
  hideSelectionToolbar();
  closeFloatingKeyboard();
  closeMenus();
  const sidebar = $('sidebar');
  if (sidebar) {
    sidebar.classList.remove('open');
  }
  const props = $('props-panel');
  if (props) {
    props.classList.remove('open');
  }
  const consoleDrawer = $('console-drawer');
  if (consoleDrawer) {
    consoleDrawer.classList.remove('open');
  }
  body.appendChild(panel);
  panel.classList.remove('hidden');
  modal.classList.remove('hidden');
  cssModalOpen = true;
  reportNativeModeBar();
  reportNativeShortcutBar();
  refreshCssDesigner(false);
}

function closeCssModal() {
  if (!cssModalOpen) {
    return;
  }
  if (csd.source) {
    flushCssCodeEditor();
  }
  const panel = $('css-designer');
  const modal = $('css-modal');
  if (panel) {
    panel.classList.add('hidden');
    if (cssDesignerParent) {
      if (cssDesignerNext && cssDesignerNext.parentElement === cssDesignerParent) {
        cssDesignerParent.insertBefore(panel, cssDesignerNext);
      } else {
        cssDesignerParent.appendChild(panel);
      }
    }
  }
  if (modal) {
    modal.classList.add('hidden');
  }
  cssModalOpen = false;
  const active = document.querySelector('.right-tab.active');
  if (active && active.getAttribute('data-right-tab') === 'css') {
    showRightTab('files');
  }
  reportNativeModeBar();
  reportNativeShortcutBar();
}

function closeMenus() {
  document.querySelectorAll('.menu-pop').forEach((n) => n.remove());
  document.querySelectorAll('.menu-btn.open').forEach((b) => b.classList.remove('open'));
  reportNativeModeBar();
}

function openMenuFor(btn) {
  const key = btn.getAttribute('data-menu');
  const wasOpen = btn.classList.contains('open');
  closeMenus();
  if (wasOpen) {
    return;
  }
  const items = MENUS[key] || [];
  const pop = document.createElement('div');
  pop.className = 'menu-pop';
  const rect = btn.getBoundingClientRect();
  pop.style.left = Math.max(4, Math.min(rect.left, window.innerWidth - 230)) + 'px';
  pop.style.top = (rect.bottom + 2) + 'px';
  for (const item of items) {
    if (item.sep) {
      const sep = document.createElement('div');
      sep.className = 'menu-sep';
      pop.appendChild(sep);
      continue;
    }
    const mi = document.createElement('button');
    mi.className = 'menu-item';
    const label = document.createElement('span');
    label.textContent = item.label;
    mi.appendChild(label);
    if (item.key) {
      const k = document.createElement('span');
      k.className = 'mkey';
      k.textContent = item.key;
      mi.appendChild(k);
    }
    mi.addEventListener('click', (e) => {
      e.stopPropagation();
      closeMenus();
      try {
        item.action();
      } catch (err) {
        toast('操作失败：' + err.message);
      }
    });
    pop.appendChild(mi);
  }
  document.body.appendChild(pop);
  btn.classList.add('open');
  reportNativeModeBar();
}

function buildMenus() {
  document.querySelectorAll('.menu-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openMenuFor(btn);
    });
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('.menu-pop')) {
      closeMenus();
    }
  });
}

/* ---------------- 初始化 ---------------- */

async function runZipTask(startMethod, params) {
  const taskId = await call(startMethod, params);
  for (let i = 0; i < 600; i++) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const task = await call('zip.poll', { projectId: taskId });
    if (task.state === 'done') {
      return task;
    }
    if (task.state === 'error') {
      throw new Error(task.message || '操作失败');
    }
  }
  throw new Error('操作超时');
}

function setupEvents() {
  $('btn-projects').addEventListener('click', async () => {
    await loadProjects();
    openProjectsDialog(true);
  });
  $('btn-save').addEventListener('click', () => {
    manualSave();
  });
  $('btn-refresh').addEventListener('click', () => {
    refreshPreview().then(() => toast('已刷新'));
  });
  $('btn-export').addEventListener('click', () => {
    exportZip();
  });
  $('btn-theme').addEventListener('click', () => {
    toggleTheme();
  });
  const bindDw = (id, fn) => {
    const el = $(id);
    if (el) {
      el.addEventListener('click', fn);
    }
  };
  bindDw('dw-btn-projects', async () => {
    await loadProjects();
    openProjectsDialog(true);
  });
  bindDw('dw-btn-new', () => newHtmlPage());
  bindDw('dw-btn-open', () => openFromFiles());
  bindDw('dw-btn-save', () => manualSave());
  bindDw('dw-btn-undo', () => execCommand('undo'));
  bindDw('dw-btn-redo', () => execCommand('redo'));
  bindDw('dw-btn-cut', () => cutSelection());
  bindDw('dw-btn-copy', () => copySelection());
  bindDw('dw-btn-paste', () => pasteClipboard());
  bindDw('dw-btn-find', () => execCommand('findPersistent'));
  bindDw('dw-btn-replace', () => execCommand('replace'));
  bindDw('dw-btn-theme', () => toggleTheme());
  bindDw('dw-btn-console', () => {
    const drawer = $('console-drawer');
    if (drawer) {
      drawer.classList.toggle('open');
    }
  });
  document.querySelectorAll('.rail-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rail = btn.getAttribute('data-rail');
      if (rail === 'props') {
        const panel = $('props-panel');
        if (panel) {
          const opening = !panel.classList.contains('open');
          panel.classList.toggle('open', opening);
          if (opening) {
            const sidebar = $('sidebar');
            if (sidebar) {
              sidebar.classList.remove('open');
            }
          }
        }
      } else if (rail === 'files' || rail === 'css' || rail === 'dom' || rail === 'snippets' || rail === 'components') {
        windowPanel(rail);
      } else if (rail === 'console') {
        const drawer = $('console-drawer');
        if (drawer) {
          drawer.classList.toggle('open');
        }
      } else if (rail === 'floatkb') {
        toggleFloatingKeyboard();
      } else if (rail === 'theme') {
        toggleTheme();
      } else if (rail === 'comment') {
        const ok = applyCommentSelection();
        toast(ok ? '已应用注释' : '当前选择已是注释或无法添加注释');
      } else if (rail === 'uncomment') {
        const ok = removeCommentSelection();
        toast(ok ? '已删除注释' : '没有可删除的注释');
      }
    });
  });
  const csdAddSource = $('csd-add-source');
  if (csdAddSource) {
    csdAddSource.addEventListener('click', () => openAddCssSourceDialog());
  }
  const csdRefresh = $('csd-refresh');
  if (csdRefresh) {
    csdRefresh.addEventListener('click', async () => {
      await flushCssCodeEditor();
      await refreshCssDesigner(false);
    });
  }
  const csdFilter = $('csd-filter');
  if (csdFilter) {
    csdFilter.addEventListener('input', () => {
      csd.filter = csdFilter.value;
      renderCssRulesList();
    });
  }
  const csdAddRule = $('csd-add-rule');
  if (csdAddRule) {
    csdAddRule.addEventListener('click', () => addCssRule());
  }
  const csdDelRule = $('csd-del-rule');
  if (csdDelRule) {
    csdDelRule.addEventListener('click', () => deleteCssRule());
  }
  const csdCodeToggle = $('csd-code-toggle');
  if (csdCodeToggle) {
    csdCodeToggle.addEventListener('click', () => toggleCssCodePanel());
  }
  const csdCodeApply = $('csd-code-apply');
  if (csdCodeApply) {
    csdCodeApply.addEventListener('click', async () => {
      clearTimeout(cssCodeCommitTimer);
      cssCodeCommitTimer = null;
      await commitCssCodeEditor();
    });
  }
  const csdCodeEditor = $('csd-code-editor');
  if (csdCodeEditor) {
    csdCodeEditor.addEventListener('input', onCssCodeEditorInput);
    csdCodeEditor.addEventListener('blur', () => {
      if (cssCodeCommitTimer) {
        clearTimeout(cssCodeCommitTimer);
        cssCodeCommitTimer = null;
        commitCssCodeEditor();
      }
    });
    csdCodeEditor.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        csdCodeEditor.setRangeText('  ', csdCodeEditor.selectionStart, csdCodeEditor.selectionEnd, 'end');
        onCssCodeEditorInput();
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        clearTimeout(cssCodeCommitTimer);
        cssCodeCommitTimer = null;
        commitCssCodeEditor();
      }
    });
  }
  document.querySelectorAll('.csd-cat').forEach((btn) => {
    btn.addEventListener('click', () => {
      csd.cat = btn.getAttribute('data-cat') || 'all';
      renderCssProps();
    });
  });
  $('btn-design') && $('btn-design').addEventListener('click', () => {
    state.designMode = !state.designMode;
    designEnabled_(state.designMode);
    $('btn-design').classList.toggle('active', state.designMode);
    if (!state.designMode) {
      clearSelection();
      $('props-tag').textContent = '未选中';
      renderPropsPanel($('props-body'), null, '', null, onDesignEdit, visualThemeContext());
    }
    toast(state.designMode ? '设计模式：开' : '设计模式：关');
  });
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.getAttribute('data-mode')));
  });
  document.querySelectorAll('.insert-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      setInsertTab(btn.getAttribute('data-insert-tab'));
    });
  });
  document.querySelectorAll('.right-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.getAttribute('data-right-tab');
      if (name === 'css' && (isPhone() || document.body.getAttribute('data-land') === '1')) {
        openCssModal();
        return;
      }
      showRightTab(name);
    });
  });
  buildMenus();
  $('btn-files').addEventListener('click', () => {
    toggleDrawer('sidebar');
    $('props-panel').classList.remove('open');
  });
  $('btn-props').addEventListener('click', () => {
    toggleDrawer('props-panel');
    if (!isPhone()) {
      $('sidebar').classList.remove('open');
    }
  });
  $('btn-close-props').addEventListener('click', () => $('props-panel').classList.remove('open'));
  if ($('props-panel') && typeof MutationObserver !== 'undefined') {
    new MutationObserver(syncPropsEntryState).observe($('props-panel'), { attributes: true, attributeFilter: ['class'] });
  }
  syncPropsEntryState();
  const guideToggle = $('btn-guide');
  if (guideToggle) {
    guideToggle.addEventListener('click', () => {
      if (guideVisible) {
        closeGuide();
      } else {
        openGuide(true);
      }
    });
  }
  const guideClose = $('guide-close');
  if (guideClose) {
    guideClose.addEventListener('click', closeGuide);
  }
  $('btn-open-files').addEventListener('click', openFromFiles);
  $('btn-new-html').addEventListener('click', newHtmlPage);
  $('device-select').addEventListener('change', (e) => {
    state.device = e.target.value;
    resetPreviewZoom();
    applyDevice();
  });
  $('btn-zoom-out').addEventListener('click', () => {
    previewUserZoom = clampValue(previewUserZoom / 1.25, 0.25, 5);
    applyPreviewContentZoom();
  });
  $('btn-zoom-reset').addEventListener('click', () => {
    resetPreviewZoom();
    applyPreviewContentZoom();
  });
  $('btn-zoom-in').addEventListener('click', () => {
    previewUserZoom = clampValue(previewUserZoom * 1.25, 0.25, 5);
    applyPreviewContentZoom();
  });
  setupStageGestures();
  $('btn-float-kb').addEventListener('click', () => toggleFloatingKeyboard());
  initFloatingKeyboard();
  initCodePopup();
  const openBrowserBtn = $('btn-open-browser');
  if (openBrowserBtn) {
    openBrowserBtn.addEventListener('click', () => openInAppBrowser());
  }
  const openCssBtn = $('btn-open-css');
  if (openCssBtn) {
    openCssBtn.addEventListener('click', openCssModal);
  }
  const cssModalClose = $('css-modal-close');
  if (cssModalClose) {
    cssModalClose.addEventListener('click', closeCssModal);
  }
  const cssModalBackdrop = $('css-modal-backdrop');
  if (cssModalBackdrop) {
    cssModalBackdrop.addEventListener('click', closeCssModal);
  }
  initBrowserView();
  $('btn-new-file').addEventListener('click', async () => {
    const name = await askText('新建文件', '', '例如 about.html 或 css/extra.css');
    if (!name) {
      return;
    }
    if (!/\.[a-z0-9]+$/i.test(name)) {
      toast('请带上扩展名，例如 .html');
      return;
    }
    await call('fs.write', { projectId: state.project.id, path: name, content: '' });
    await loadTree();
    await openFile(name);
  });
  $('btn-new-folder').addEventListener('click', async () => {
    const name = await askText('新建文件夹', '', '例如 assets');
    if (!name) {
      return;
    }
    await call('fs.mkdir', { projectId: state.project.id, path: name });
    await loadTree();
  });
  $('btn-reload-tree').addEventListener('click', loadTree);
  $('btn-toggle-console').addEventListener('click', () => {
    $('console-drawer').classList.toggle('open');
  });
  $('btn-close-console').addEventListener('click', () => {
    $('console-drawer').classList.remove('open');
  });
  $('btn-clear-console').addEventListener('click', () => {
    state.consoleLines = [];
    $('console-log').innerHTML = '';
  });
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (data && data.__wsConsole) {
      log(data.level, (data.args || []).join(' '));
    }
  });
  window.addEventListener('resize', () => {
    computeLayout();
    applyDevice();
    syncHalfFoldState(false);
    if (cssModalOpen && !isPhone() && document.body.getAttribute('data-land') !== '1') {
      closeCssModal();
    }
    reportNativeModeBar();
    reportNativeShortcutBar();
    // 旋屏会改变折痕方向（以及半折叠是否成立），重新取一次官方 profile。
    clearTimeout(deviceProfileRefreshTimer);
    deviceProfileRefreshTimer = setTimeout(() => {
      refreshDeviceProfile();
    }, 140);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushSave();
    }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openProjectSearchDialog();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      manualSave();
    }
    if (e.key === 'Escape' && cssModalOpen) {
      const modalRoot = $('modal-root');
      if (modalRoot && !modalRoot.classList.contains('hidden')) {
        return;
      }
      e.preventDefault();
      closeCssModal();
    }
  });
}

async function boot() {
  computeLayout();
  setupEvents();

  try {
    const theme = localStorage.getItem('ws.theme');
    if (theme === 'light' || theme === 'dark') {
      state.theme = theme;
      document.body.setAttribute('data-theme', theme);
    }
  } catch (e) {
    /* ignore */
  }
  notifyNativeTheme();
  await askPrivacyConsent();

  if (!bridgeReady()) {
    toast('原生桥接未就绪，部分功能不可用');
    log('error', 'window.studio 不存在');
  } else {
    await refreshDeviceProfile();
  }


  try {
    state.info = await call('app.info', {});
  } catch (e) {
    log('error', '获取应用信息失败：' + e.message);
  }

  createEditor($('editor-host'), {
    onChange() {
      scheduleSave();
    },
    onEdit() {
      scheduleDomRefresh();
      if (!cssDesignerSelfEditing) {
        scheduleCssDesignerCodeRefresh();
      }
    },
    onCursor(line, ch) {
      $('status-cursor').textContent = '第 ' + line + ' 行，第 ' + ch + ' 列';
      if (lastFocus === 'editor') {
        scheduleCodePropsSync();
      }
    },
    onFocus() {
      lastFocus = 'editor';
      scheduleCodePropsSync();
      maybeOpenCodePopup();
    },
    onLongPress(info) {
      showSelectionToolbar(info, mainSelectionTarget());
    },
    onSave() {
      manualSave();
    }
  });

  setInsertTab('html');
  renderSnippetsPanel();
  showRightTab('files');

  setupPreview($('preview'), $('device-frame'), {
    onSelect(id) {
      onPreviewSelect(id);
    },
    onInlineEdit(id, text) {
      onPreviewInlineText(id, text);
    },
    onInlineEditing(id, active) {
      if (active) {
        toast('直接改文字：按 Enter 或点别处保存，Esc 取消', 1600);
      }
    },
    onReady(doc) {
      try {
        const h1 = doc.querySelector('h1');
        const main = doc.querySelector('main');
        const mainWidth = main && doc.defaultView ? doc.defaultView.getComputedStyle(main).maxWidth : '-';
        console.log('[ws] preview ready title=' + (doc.title || '-') + ' | h1=' + (h1 ? h1.textContent : '-') + ' | main.maxWidth=' + mainWidth + ' | marks=' + state.marks.length);
      } catch (e) {
        console.log('[ws] preview ready inspect failed: ' + e.message);
      }
      if (state.selectedId && state.designMode) {
        selectById(state.selectedId);
      }
      scheduleDomRefresh();
      applyPreviewContentZoom();
    }
  });

  await loadProjects();
  let lastId = null;
  try {
    lastId = localStorage.getItem('ws.lastProject');
  } catch (e) {
    /* ignore */
  }
  let target = state.projects.find((p) => p.id === lastId);
  if (!target && state.projects.length > 0) {
    target = state.projects[0];
  }
  if (target) {
    await openProject(target);
  } else {
    openProjectsDialog(true);
  }
  applyDevice();
  state.booted = true;
  setTimeout(maybeShowFirstRunGuide, 900);
  reportNativeModeBar();
  reportNativeShortcutBar();
  log('info', '垒页台WebPro 内核已启动');
}

boot().catch((e) => {
  log('error', '启动失败：' + (e && e.message ? e.message : e));
  toast('启动失败：' + (e && e.message ? e.message : e));
});
