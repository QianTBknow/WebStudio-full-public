import { call, bridgeReady } from './bridge.js';
import { state, setProject, markDirty } from './store.js';
import { TEMPLATES, findTemplate } from './templates.js';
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
import { renderPropsPanel } from './props.js';
import { findStyleBlocks, findStyleLinks, parseCss, setCssDecl, removeCssDecl } from './css-core.js';
import { applyCssUnit, cssExampleFor, cssUnitOfValue, cssUnitsFor, cssValueSuggestions } from './css-hints.js';
import {
  setAttr, removeAttr, setStyle, removeStyleProp, setText, setTag, annotateHtml, normalizeClassValue
} from './design-core.js';
import { classifyDeviceProfile, chooseLayoutMode, supportsHalfFold } from './device-profile.js';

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
let csdSuggestionSeq = 0;
let deviceProfile = null;
let forcePhonePortrait = false;
let halfFoldActive = false;
let deviceProfileRefreshTimer = null;

/** 原生系统键盘高度变化时调用：不改页面布局，只用于把虚拟代码窗定位到键盘上方。 */
function applySystemKeyboardHeight(height) {
  const keyboardHeight = Math.max(0, Math.min(Number(height) || 0, window.innerHeight));
  systemKeyboardHeight = keyboardHeight;
  document.documentElement.style.setProperty('--keyboard-height', keyboardHeight + 'px');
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
    meta.textContent = '入口 ' + p.entry + ' · ' + when;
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
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      const yes = await askConfirm('删除项目', '确定删除「' + p.name + '」？该操作不可恢复。');
      if (!yes) {
        return;
      }
      await call('project.delete', { projectId: p.id });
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

async function createProject(name, templateId) {
  const template = findTemplate(templateId);
  const project = await call('project.create', { name, template: templateId });
  for (const path of Object.keys(template.files)) {
    await call('fs.write', { projectId: project.id, path, content: template.files[path] });
  }
  await loadProjects();
  await openProject(project);
  toast('项目已创建');
}

async function openProject(project) {
  flushSave();
  setProject(project);
  $('project-name').textContent = project.name;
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
  await loadTree();
  renderTabs();
  state.previewPath = project.entry;
  await openFile(project.entry);
  await refreshPreview();
  setSaveState();
  if (isPhone()) {
    setMode('split');
  }
}

/* ---------------- 文件树 ---------------- */

async function loadTree() {
  if (!state.project) {
    return;
  }
  try {
    state.tree = (await call('fs.tree', { projectId: state.project.id })) || [];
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
}

async function openFile(path) {
  if (!state.project || !path) {
    return;
  }
  if (state.activePath === path) {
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
    setStatusFile(path);
    setSaveState();
    renderTabs();
    renderTree();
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
    toast('打开失败：' + e.message);
  }
}

/* ---------------- 保存 / 预览 ---------------- */

function scheduleSave() {
  markDirty(true);
  setSaveState();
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
    return;
  }
  saving = true;
  try {
    await call('fs.write', { projectId: state.project.id, path: state.activePath, content });
    state.lastSaved = content;
    markDirty(false);
    setSaveState();
    if (state.activePath === previewSourcePath()) {
      state.entryHtml = content;
    }
    if (!skipPreview) {
      schedulePreview();
    }
  } catch (e) {
    log('error', '保存失败：' + e.message);
    toast('保存失败：' + e.message);
  } finally {
    saving = false;
    if (pendingSave) {
      pendingSave = false;
      doSave();
    }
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

/* ---------------- 设计模式 ---------------- */

function clearPropsPanel(message) {
  $('props-tag').textContent = '未选中';
  renderPropsPanel($('props-body'), null, '', null, onDesignEdit);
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
    renderPropsPanel($('props-body'), mark, state.entryHtml, element, onDesignEdit);
    $('props-tag').textContent = '<' + mark.tag + '>';
    if (window.matchMedia('(max-width: 839px)').matches) {
      $('props-panel').classList.add('open');
    }
  });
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

async function openSystemBrowserForPath(path) {
  if (!state.project) {
    toast('请先打开项目');
    return;
  }
  if (!path) {
    toast('没有可预览的 HTML 页面');
    return;
  }
  const saved = await saveBeforeBrowser();
  if (!saved) {
    toast('保存失败，未打开系统浏览器');
    return;
  }
  try {
    await call('browser.openSystem', { projectId: state.project.id, path });
    toast('已保存，正在用系统浏览器打开…', 1600);
  } catch (e) {
    log('error', '打开系统浏览器失败：' + e.message);
    toast('打开系统浏览器失败：' + e.message);
  }
}

function openInSystemBrowser() {
  const path = previewSourcePath();
  openSystemBrowserForPath(path);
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
  const systemBtn = $('browser-system');
  if (systemBtn) {
    systemBtn.addEventListener('click', () => {
      const path = browserCurrentPath || browserInitialPath;
      openSystemBrowserForPath(path);
    });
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
  renderPropsPanel($('props-body'), best, src, el, onDesignEdit);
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
  renderPropsPanel($('props-body'), mark, src, el, onDesignEdit);
  $('props-tag').textContent = '<' + mark.tag + '>';
  if (el) {
    selectById(mark.id);
  }
}

async function onDesignEdit(edit) {
  if (!state.project || !state.selectedId) {
    return;
  }
  const ctx = state.propContext;
  const path = ctx && ctx.path ? ctx.path : previewSourcePath();
  if (state.activePath !== path) {
    await openFile(path);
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
    toast('修改失败：' + e.message);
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
  refreshPropsAfterEdit();
  scheduleDomRefresh();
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
    if (browserViewOpen || cssModalOpen || halfCodeInput) {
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
  const map = { files: 'file-tree', css: 'css-designer', dom: 'dom-tree', snippets: 'snippets-panel' };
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
    if (rail === 'files' || rail === 'css' || rail === 'dom' || rail === 'snippets') {
      b.classList.toggle('active', rail === name);
    }
  });
  if (name === 'dom') {
    refreshDomTree();
  }
  if (name === 'snippets') {
    renderSnippetsPanel();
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
    return;
  }
  for (const src of csd.sources) {
    const b = document.createElement('button');
    b.className = 'csd-source' + (src.key === csd.sourceKey ? ' active' : '');
    b.textContent = src.label;
    b.title = src.label;
    b.addEventListener('click', () => {
      csd.sourceKey = src.key;
      csd.selectedRule = -1;
      csd.selectedSelector = '';
      csd.selectedMedia = '';
      refreshCssDesigner(false);
    });
    srcHost.appendChild(b);
  }
  renderCssRulesList();
  renderCssProps();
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
  renderPropsPanel($('props-body'), mark, src, el, onDesignEdit);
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

function toggleTheme() {
  const next = state.theme === 'dark' ? 'light' : 'dark';
  state.theme = next;
  document.body.setAttribute('data-theme', next);
  try {
    localStorage.setItem('ws.theme', next);
  } catch (e) {
    /* ignore */
  }
  notifyNativeTheme();
}

async function exportZip() {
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
  } catch (e) {
    toast('导出失败：' + e.message);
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
      'Ctrl-S': () => doSave(),
      'Cmd-S': () => doSave()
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
    { label: '从手机文件打开…', action: () => openFromFiles() },
    { label: '保存', key: 'Ctrl+S', action: () => doSave() },
    { sep: true },
    { label: '项目列表…', action: async () => { await loadProjects(); openProjectsDialog(true); } },
    { label: '导入 zip 项目…', action: () => importZipProject() },
    { label: '导出 zip', action: () => exportZip() }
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
    { label: '切换注释', key: 'Ctrl+/', action: () => { toggleCommentSelection(); } },
    { label: '应用注释', action: () => { const ok = applyCommentSelection(); toast(ok ? '已应用注释' : '当前选择已是注释或无法添加注释'); } },
    { label: '删除注释', action: () => { const ok = removeCommentSelection(); toast(ok ? '已删除注释' : '没有可删除的注释'); } },
    { label: '代码提示', key: 'Ctrl+Space', action: () => execCommand('autocomplete') }
  ],
  tools: [
    { label: '代码提示', key: 'Ctrl+Space', action: () => execCommand('autocomplete') },
    { label: '切换注释', key: 'Ctrl+/', action: () => { toggleCommentSelection(); } },
    { sep: true },
    { label: '刷新预览', action: () => refreshPreview().then(() => toast('已刷新')) },
    { label: '清空控制台', action: () => { const box = $('console-log'); if (box) { box.innerHTML = ''; } } },
    { label: '切换主题', action: () => toggleTheme() },
    { sep: true },
    { label: '悬浮键盘', action: () => toggleFloatingKeyboard() }
  ],
  find: [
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
    { label: '在系统浏览器打开', action: () => openInSystemBrowser() },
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
    { label: '从手机文件打开…', action: () => openFromFiles() },
    { label: '导入 zip…', action: () => importZipProject() },
    { label: '导出 zip', action: () => exportZip() }
  ],
  window: [
    { label: '文件面板', action: () => windowPanel('files') },
    { label: 'CSS 设计器', action: () => windowPanel('css') },
    { label: 'DOM 树', action: () => windowPanel('dom') },
    { label: '代码片段', action: () => windowPanel('snippets') },
    { sep: true },
    { label: '属性面板', action: () => { if (isPhone() || document.body.getAttribute('data-land') === '1' || halfFoldActive) toggleDrawer('props-panel'); } },
    { label: '控制台', action: () => $('console-drawer').classList.toggle('open') },
    { sep: true },
    { label: '悬浮键盘', action: () => toggleFloatingKeyboard() },
    { label: '系统键盘', action: () => focusEditor() }
  ],
  help: [
    { label: '关于垒页台WebPro', action: () => toast('垒页台WebPro 1.0 · 鸿蒙上的网页设计工作台') },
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
  const pre = document.createElement('pre');
  pre.className = 'license-text';
  pre.textContent = 'CodeMirror 5.65.18\n\n' + text;
  const close = button('关闭 Close');
  close.addEventListener('click', closeModal);
  const modal = buildModal('开源许可 Open Source Licenses', pre, [close]);
  showModal(modal);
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
    doSave();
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
  bindDw('dw-btn-save', () => doSave());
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
      if (rail === 'files' || rail === 'css' || rail === 'dom' || rail === 'snippets') {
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
    csdRefresh.addEventListener('click', () => refreshCssDesigner(false));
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
      renderPropsPanel($('props-body'), null, '', null, onDesignEdit);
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
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      doSave();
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
      doSave();
    }
  });

  setInsertTab('html');
  renderSnippetsPanel();
  showRightTab('files');

  setupPreview($('preview'), $('device-frame'), {
    onSelect(id) {
      onPreviewSelect(id);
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
  reportNativeModeBar();
  reportNativeShortcutBar();
  log('info', '垒页台WebPro 内核已启动');
}

boot().catch((e) => {
  log('error', '启动失败：' + (e && e.message ? e.message : e));
  toast('启动失败：' + (e && e.message ? e.message : e));
});
