import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { normalizeClassValue } from '../entry/src/main/resources/rawfile/webide/js/design-core.js';
import { commentKindFor } from '../entry/src/main/resources/rawfile/webide/js/comment-core.js';
import { TEMPLATES } from '../entry/src/main/resources/rawfile/webide/js/templates.js';
import {
  applyCssUnit, cssExampleFor, cssUnitOfValue, cssUnitsFor, cssValueSuggestions
} from '../entry/src/main/resources/rawfile/webide/js/css-hints.js';

import {
  SESSION_VERSION, DRAFT_MAX_CHARS, createSession, normalizeSession, parseSession,
  serializeSession, pickExistingOpenFiles, sessionDraftFor, setSessionDraft, clearSessionDraft
} from '../entry/src/main/resources/rawfile/webide/js/session-core.js';

import {
  HISTORY_VERSION, HISTORY_LIMIT_PER_FILE, HISTORY_MAX_SNAPSHOT_CHARS, historyKeyFor, createHistory,
  normalizeHistory, parseHistory, serializeHistory, snapshotsFor, recordSnapshot, trimHistory,
  historyTotalChars, formatSnapshotTime
} from '../entry/src/main/resources/rawfile/webide/js/history-core.js';

import { annotateHtml } from '../entry/src/main/resources/rawfile/webide/js/design-core.js';
import { planInsertion, applyInsertion, describeInsertion } from '../entry/src/main/resources/rawfile/webide/js/component-insert-core.js';
import { COMPONENT_GROUPS, allComponents, findComponent } from '../entry/src/main/resources/rawfile/webide/js/components-data.js';
import { ICON_PREVIEWS } from '../entry/src/main/resources/rawfile/webide/js/icon-previews.js';
import {
  isSearchableProjectPath, compileSearchPattern, searchProjectFiles, replaceInText
} from '../entry/src/main/resources/rawfile/webide/js/project-search-core.js';
import { checkSource } from '../entry/src/main/resources/rawfile/webide/js/syntax-check-core.js';
import { parserForPath, isFormattablePath, formatSource } from '../entry/src/main/resources/rawfile/webide/js/code-format-core.js';
import { createProjectPatch, applyProjectPatch, isPatchText } from '../entry/src/main/resources/rawfile/webide/js/patch-sync-core.js';

test('class 属性去首尾空白并折叠连续空格', () => {
  assert.equal(normalizeClassValue('  hero   card  '), 'hero card');
  assert.equal(normalizeClassValue('btn\nprimary\t'), 'btn primary');
  assert.equal(normalizeClassValue(null), '');
});

test('注释上下文：CSS/JS 使用 /* */，HTML 标签使用 <!-- -->', () => {
  assert.equal(commentKindFor('css', '.a { color: red; }', 0, 5), 'css');
  assert.equal(commentKindFor('javascript', 'const a = 1;', 0, 5), 'js');
  assert.equal(commentKindFor('htmlmixed', '<div class="a">x</div>', 0, 5), 'html');

  const html = '<div></div>\n<style>\n.a { color: red; }\n</style>\n<script>\nconst a = 1;\n</script>';
  const styleStart = html.indexOf('.a {');
  const styleEnd = html.indexOf('}', styleStart) + 1;
  assert.equal(commentKindFor('htmlmixed', html, styleStart, styleEnd), 'css');
  const scriptStart = html.indexOf('const a');
  const scriptEnd = html.indexOf(';', scriptStart) + 1;
  assert.equal(commentKindFor('htmlmixed', html, scriptStart, scriptEnd), 'js');
  assert.equal(commentKindFor('htmlmixed', html, 0, 4), 'html');
});

test('CSS 单位选择只处理简单长度值', () => {
  assert.deepEqual(cssUnitsFor('width').slice(0, 3), ['px', '%', 'em']);
  assert.deepEqual(cssUnitsFor('font-size'), ['px', 'em', 'rem', '%', 'vw', 'vh']);
  assert.deepEqual(cssUnitsFor('border-width'), ['px', 'em', 'rem']);
  assert.deepEqual(cssUnitsFor('border-radius'), ['px', '%', 'em', 'rem']);
  assert.deepEqual(cssUnitsFor('color'), []);
  assert.deepEqual(cssUnitsFor('display'), []);

  assert.equal(cssUnitOfValue('16px'), 'px');
  assert.equal(cssUnitOfValue('10px 20px'), 'px');
  assert.equal(cssUnitOfValue('10px 20%'), '');
  assert.equal(cssUnitOfValue('auto'), '');
  assert.equal(applyCssUnit('16px', 'rem'), '16rem');
  assert.equal(applyCssUnit('10px 20px', '%'), '10% 20%');
  assert.equal(applyCssUnit('', 'px'), '0px');
  assert.equal(applyCssUnit('auto', 'px'), 'auto');
  assert.equal(applyCssUnit('calc(100% - 2px)', 'px'), 'calc(100% - 2px)');
});

test('CSS 属性示例与枚举候选覆盖常见初学者项', () => {
  assert.match(cssExampleFor('width'), /px/);
  assert.match(cssExampleFor('margin'), /8px/);
  assert.match(cssExampleFor('display'), /flex/);
  assert.match(cssExampleFor('border'), /solid/);
  assert.ok(cssValueSuggestions('display').includes('flex'));
  assert.ok(cssValueSuggestions('position').includes('absolute'));
  assert.ok(cssValueSuggestions('text-align').includes('center'));
  assert.deepEqual(cssValueSuggestions('color'), []);
});

test('上架离线包不声明网络权限，也不提供联网模板或系统浏览器入口', () => {
  const root = new URL('../entry/src/main/', import.meta.url);
  const manifest = readFileSync(new URL('module.json5', root), 'utf8');
  assert.equal(manifest.includes('ohos.permission.INTERNET'), false);
  assert.deepEqual(manifest.match(/ohos\.permission\.[A-Z_]+/g), ['ohos.permission.FILE_ACCESS_PERSIST']);

  const templateText = JSON.stringify(TEMPLATES);
  assert.deepEqual(TEMPLATES.map((item) => item.id), ['blank', 'landing']);
  assert.equal(/https?:\/\//.test(templateText), false);

  assert.equal(existsSync(fileURLToPath(new URL('ets/service/LocalPreviewServer.ets', root))), false);
  const web = new URL('resources/rawfile/webide/', root);
  const html = readFileSync(new URL('index.html', web), 'utf8');
  const app = readFileSync(new URL('js/app.js', web), 'utf8');
  assert.equal(html.includes('browser-system'), false);
  assert.equal(app.includes('browser.openSystem'), false);
  assert.equal(app.includes('打开系统浏览器'), false);
});

test('首次启动展示隐私政策与用户协议同意门禁，并可从帮助中再次查看', () => {
  const web = new URL('../entry/src/main/resources/rawfile/webide/', import.meta.url);
  const app = readFileSync(new URL('js/app.js', web), 'utf8');
  const privacy = readFileSync(new URL('legal/privacy-policy.html', web), 'utf8');
  const agreement = readFileSync(new URL('legal/user-agreement.html', web), 'utf8');

  assert.ok(app.includes('askPrivacyConsent()'));
  assert.ok(app.includes("PRIVACY_CONSENT_KEY = 'ws.privacyConsent'"));
  assert.ok(app.includes('隐私政策与用户协议'));
  assert.ok(app.includes('legal/privacy-policy.html'));
  assert.ok(app.includes('legal/user-agreement.html'));
  assert.ok(app.includes("call('app.exit'"));
  assert.ok(app.includes("label: '隐私政策'"));
  assert.ok(app.includes("label: '用户协议'"));
  assert.match(privacy, /首次启动时会弹窗提示您阅读并同意本政策/);
  assert.match(privacy, /不申请.*网络权限/);
  assert.match(agreement, /首次启动时会弹窗展示/);
});


test('会话恢复：校验快照、过滤已不存在的文件并回退当前文件', () => {
  assert.equal(normalizeSession(null), null);
  assert.equal(normalizeSession({ v: 2, projectId: 'p1' }), null);
  assert.equal(normalizeSession({ v: SESSION_VERSION, projectId: '' }), null);

  const s = normalizeSession({
    v: SESSION_VERSION,
    projectId: 'p1',
    openFiles: ['index.html', 'index.html', 42, '', 'css/app.css'],
    activePath: 'missing.html',
    drafts: { 'index.html': 'draft', bad: 123 }
  });
  assert.deepEqual(s.openFiles, ['index.html', 'css/app.css']);
  assert.equal(s.activePath, 'index.html');
  assert.deepEqual(s.drafts, { 'index.html': 'draft' });

  const picked = pickExistingOpenFiles(s, ['css/app.css', 'js/app.js']);
  assert.deepEqual(picked.openFiles, ['css/app.css']);
  assert.equal(picked.activePath, 'css/app.css');

  assert.equal(parseSession('{bad json'), null);
  const round = parseSession(serializeSession(s));
  assert.equal(round.projectId, 'p1');
  assert.equal(round.activePath, 'index.html');
});

test('会话草稿：写入/清除与超大文件保护', () => {
  const s = createSession('p1');
  assert.equal(setSessionDraft(s, 'index.html', '<h1>新</h1>'), true);
  assert.equal(sessionDraftFor(s, 'index.html'), '<h1>新</h1>');
  assert.equal(sessionDraftFor(s, 'other.html'), null);

  clearSessionDraft(s, 'index.html');
  assert.equal(sessionDraftFor(s, 'index.html'), null);

  const huge = 'x'.repeat(DRAFT_MAX_CHARS + 1);
  assert.equal(setSessionDraft(s, 'big.html', huge), false);
  assert.equal(sessionDraftFor(s, 'big.html'), null);
  assert.equal(setSessionDraft(s, 'a.html', 'x'), true);
  assert.equal(sessionDraftFor(s, 'a.html'), 'x');
});

test('会话恢复已接入启动流程：保存会话、草稿、恢复标签页', () => {
  const web = new URL('../entry/src/main/resources/rawfile/webide/', import.meta.url);
  const app = readFileSync(new URL('js/app.js', web), 'utf8');
  assert.ok(app.includes("from './session-core.js'"));
  assert.ok(app.includes('saveSessionNow()'));
  assert.ok(app.includes('rememberSessionDraft('));
  assert.ok(app.includes('forgetSessionDraft('));
  assert.ok(app.includes('pickExistingOpenFiles(previousSession'));
  assert.ok(app.includes('已恢复上次打开的标签页'));
});


test('本地历史快照：记录、去重、每文件上限', () => {
  const h = createHistory();
  assert.equal(recordSnapshot(h, 'index.html', 'v1', 1000), true);
  assert.equal(recordSnapshot(h, 'index.html', 'v1', 2000), false);
  assert.equal(recordSnapshot(h, 'index.html', 'v2', 3000), true);
  assert.equal(snapshotsFor(h, 'index.html').length, 2);
  assert.equal(snapshotsFor(h, 'index.html')[1].content, 'v2');

  for (let i = 0; i < HISTORY_LIMIT_PER_FILE + 5; i++) {
    recordSnapshot(h, 'a.css', 'body{} /* ' + i + ' */', 10000 + i);
  }
  const cssList = snapshotsFor(h, 'a.css');
  assert.equal(cssList.length, HISTORY_LIMIT_PER_FILE);
  assert.equal(cssList[cssList.length - 1].content, 'body{} /* ' + (HISTORY_LIMIT_PER_FILE + 4) + ' */');

  assert.equal(recordSnapshot(h, 'big.html', 'x'.repeat(HISTORY_MAX_SNAPSHOT_CHARS + 1), 1), false);
  assert.equal(snapshotsFor(h, 'big.html').length, 0);
});

test('本地历史快照：总字符预算丢最旧、序列化校验', () => {
  const h = createHistory();
  recordSnapshot(h, 'a.html', 'a'.repeat(100), 1);
  recordSnapshot(h, 'b.html', 'b'.repeat(100), 2);
  recordSnapshot(h, 'a.html', 'c'.repeat(100), 3);
  assert.equal(historyTotalChars(h), 300);
  trimHistory(h, 150);
  assert.equal(historyTotalChars(h), 100);
  assert.deepEqual(snapshotsFor(h, 'a.html').map((s) => s.content), ['c'.repeat(100)]);
  assert.equal(snapshotsFor(h, 'b.html').length, 0);

  const round = parseHistory(serializeHistory(h));
  assert.equal(round.v, HISTORY_VERSION);
  assert.equal(snapshotsFor(round, 'a.html')[0].content, 'c'.repeat(100));
  assert.equal(parseHistory('{bad'), null);
  assert.equal(normalizeHistory({ v: 2, files: {} }), null);

  assert.equal(historyKeyFor('p1'), 'ws.history.v1.p1');
  const ts = new Date(2026, 11, 25, 23, 45, 9).getTime();
  assert.equal(formatSnapshotTime(ts), '12-25 23:45:09');
});

test('本地历史快照已接入保存流程与文件菜单', () => {
  const web = new URL('../entry/src/main/resources/rawfile/webide/', import.meta.url);
  const app = readFileSync(new URL('js/app.js', web), 'utf8');
  const css = readFileSync(new URL('css/app.css', web), 'utf8');
  assert.ok(app.includes("from './history-core.js'"));
  assert.ok(app.includes('rememberHistorySnapshot(state.activePath, content)'));
  assert.ok(app.includes('openHistoryDialog()'));
  assert.ok(app.includes('本地历史快照…'));
  assert.ok(app.includes('restoreHistorySnapshot(path, snap)'));
  assert.ok(css.includes('.history-row'));
});


test('组件拖放插入：容器内追加、空容器展开、非容器并到后面、保留缩进', () => {
  const insert = (src, index, fragment) => {
    const parsed = annotateHtml(src);
    const mark = parsed.marks[index];
    const plan = planInsertion(src, mark, fragment);
    return { plan, mark, out: applyInsertion(src, plan) };
  };

  const inside = insert('<div class="box">\n  <p>hello</p>\n</div>', 0, '<span>新</span>');
  assert.equal(inside.plan.mode, 'inside');
  assert.equal(inside.out, '<div class="box">\n  <p>hello</p>\n  <span>新</span>\n</div>');
  assert.equal(describeInsertion(inside.plan, inside.mark), '放进 <div> 内');

  const empty = insert('<div></div>', 0, '<span>x</span>');
  assert.equal(empty.out, '<div>\n  <span>x</span>\n</div>');

  const after = insert('<section>\n  <h1>Title</h1>\n  <p>para</p>\n</section>', 1, '<button>x</button>');
  assert.equal(after.plan.mode, 'after');
  assert.equal(after.out, '<section>\n  <h1>Title</h1>\n  <button>x</button>\n  <p>para</p>\n</section>');
  assert.equal(describeInsertion(after.plan, after.mark), '插到 <h1> 后面');

  const voidEl = insert('<div>\n  <img src="a.png">\n</div>', 1, '<p>hi</p>');
  assert.equal(voidEl.out, '<div>\n  <img src="a.png">\n  <p>hi</p>\n</div>');

  const inline = insert('<div>text</div>', 0, '<span>x</span>');
  assert.equal(inline.out, '<div>text<span>x</span></div>');

  const nested = insert('<main>\n  <section>\n    <p>a</p>\n  </section>\n</main>', 1, '<div>x</div>');
  assert.equal(nested.out, '<main>\n  <section>\n    <p>a</p>\n    <div>x</div>\n  </section>\n</main>');

  assert.equal(planInsertion('<div></div>', annotateHtml('<div></div>').marks[0], '  '), null);
});

test('组件面板数据：分组完整、id 唯一、片段自包含', () => {
  assert.ok(COMPONENT_GROUPS.length >= 4);
  const all = allComponents();
  assert.ok(all.length >= 15);
  const ids = new Set();
  for (const item of all) {
    assert.ok(item.id && item.label && item.html);
    assert.equal(ids.has(item.id), false, '重复 id: ' + item.id);
    ids.add(item.id);
    assert.equal(/https?:\/\//.test(item.html), false);
    assert.equal(/<script/i.test(item.html), false);
    assert.ok(item.html.includes('style='), item.id + ' 应该自带内联样式');
  }
  assert.equal(findComponent('button').id, 'button');
  assert.equal(findComponent('nope'), null);
});

test('组件面板已接入：右侧标签、拖放落点高亮与 pointer 拖拽', () => {
  const web = new URL('../entry/src/main/resources/rawfile/webide/', import.meta.url);
  const html = readFileSync(new URL('index.html', web), 'utf8');
  const app = readFileSync(new URL('js/app.js', web), 'utf8');
  const css = readFileSync(new URL('css/app.css', web), 'utf8');
  const preview = readFileSync(new URL('js/preview.js', web), 'utf8');
  assert.ok(html.includes('data-right-tab="components"'));
  assert.ok(html.includes('id="components-panel"'));
  assert.ok(html.includes('data-rail="components"'));
  assert.ok(app.includes("from './component-insert-core.js'"));
  assert.ok(app.includes('renderComponentsPanel()'));
  assert.ok(app.includes('startComponentDrag('));
  assert.ok(app.includes('dropComponentOnElement('));
  assert.ok(app.includes("data-ws-drop"));
  assert.ok(css.includes('.comp-item'));
  assert.ok(css.includes('.comp-ghost'));
  assert.ok(preview.includes('[data-ws-drop]'));
});


test('设置页已接入：主题切换、隐私声明、开源许可与关于入口', () => {
  const web = new URL('../entry/src/main/resources/rawfile/webide/', import.meta.url);
  const app = readFileSync(new URL('js/app.js', web), 'utf8');
  const css = readFileSync(new URL('css/app.css', web), 'utf8');
  assert.ok(app.includes('function openSettingsDialog()'));
  assert.ok(app.includes('function applyTheme('));
  assert.ok(app.includes('function openPrivacyStatementDialog()'));
  assert.ok(app.includes("label: '设置…'"));
  assert.ok(css.includes('.settings-section'));
  assert.ok(css.includes('.settings-seg-btn'));
});


test('离线版成品文件夹可用系统选择器更改，只额外申请 FILE_ACCESS_PERSIST', () => {
  const app = readFileSync(new URL('../entry/src/main/resources/rawfile/webide/js/app.js', import.meta.url), 'utf8');
  const svc = readFileSync(new URL('../entry/src/main/ets/service/WebStudioService.ets', import.meta.url), 'utf8');
  const manifest = readFileSync(new URL('../entry/src/main/module.json5', import.meta.url), 'utf8');
  assert.ok(app.includes("call('settings.get'"));
  assert.ok(app.includes('folder.pickStart'));
  assert.ok(app.includes('settings.set'));
  assert.ok(svc.includes("case 'settings.get'"));
  assert.ok(svc.includes("case 'folder.pickStart'"));
  assert.ok(svc.includes('fileShare.persistPermission'));
  assert.ok(svc.includes('DocumentSelectMode.FOLDER'));
  assert.ok(manifest.includes('ohos.permission.FILE_ACCESS_PERSIST'));
  assert.equal(manifest.includes('ohos.permission.INTERNET'), false);
});

test('新建项目重名：显示名跟唯一文件夹名一致，避免列表里出现无法区分的同名项目', () => {
  const svc = readFileSync(new URL('../entry/src/main/ets/service/WebStudioService.ets', import.meta.url), 'utf8');
  assert.ok(svc.includes('const folder = this.uniqueFolderName(requested);'));
  assert.ok(svc.includes('name: folder,'));
  assert.ok(svc.includes('meta.name = folder;'));
  assert.ok(svc.includes('this.normalizeSiteNames();'));
  assert.ok(svc.includes('private normalizeSiteNames(): void'));
});

test('显式保存有「已保存」反馈，自动保存仍走原来的 doSave 路径', () => {
  const app = readFileSync(new URL('../entry/src/main/resources/rawfile/webide/js/app.js', import.meta.url), 'utf8');
  assert.ok(app.includes('async function manualSave()'));
  assert.ok(app.includes("toast('已保存')"));
  assert.ok(app.includes("bindDw('dw-btn-save', () => manualSave())"));
  assert.ok(app.includes("'Ctrl-S': () => manualSave()"));
  assert.ok(app.includes('saveTimer = setTimeout(() => {\n    doSave();'));
});

test('DW 横屏也能看到当前项目名', () => {
  const app = readFileSync(new URL('../entry/src/main/resources/rawfile/webide/js/app.js', import.meta.url), 'utf8');
  assert.ok(app.includes("const menubarTitle = $('menubar-title');"));
  assert.ok(app.includes('menubarTitle.textContent = project.name;'));
});

test('CSS 设计器可直接编辑源码：可折叠代码框 + 写回当前样式源 + 源列表编辑源码入口', () => {
  const web = new URL('../entry/src/main/resources/rawfile/webide/', import.meta.url);
  const app = readFileSync(new URL('js/app.js', web), 'utf8');
  const html = readFileSync(new URL('index.html', web), 'utf8');
  const css = readFileSync(new URL('css/app.css', web), 'utf8');
  assert.ok(html.includes('id="csd-code-editor"'));
  assert.ok(html.includes('id="csd-code-toggle"'));
  assert.ok(html.includes('id="csd-code-apply"'));
  assert.ok(app.includes('async function commitCssCodeEditor()'));
  assert.ok(app.includes('async function openCssSourceInEditor(src)'));
  assert.ok(app.includes("edit.textContent = '编辑源码'"));
  assert.ok(app.includes('await commitCssSource(src, nextCss);'));
  assert.ok(app.includes('function toggleCssCodePanel(force)'));
  assert.ok(css.includes('.csd-code-editor'));
  assert.ok(css.includes('.csd-code-section.open .csd-code-body'));
  assert.ok(css.includes('.csd-source-edit'));
  assert.ok(app.includes("classList.toggle('ws-keyboard-open'"));
  assert.ok(css.includes('body.ws-keyboard-open #sidebar .css-designer.csd-code-open .csd-code-section'));
});

test('浅色主题代码语法配色：所有语法色在编辑器底/行号底/代码浮窗底上对比度 >= 4.5:1', () => {
  const css = readFileSync(new URL('../entry/src/main/resources/rawfile/webide/css/app.css', import.meta.url), 'utf8');
  const start = css.indexOf('浅色主题的代码配色');
  const block = css.slice(start, css.indexOf('#statusbar', start));
  assert.ok(start >= 0 && block.includes('cm-s-material-darker'));

  const luminance = (hex) => {
    const n = hex.replace('#', '');
    const channels = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255);
    const lin = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  };
  const contrast = (a, b) => {
    const x = luminance(a);
    const y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const tokens = ['keyword', 'attribute', 'property', 'operator', 'variable-3', 'type', 'builtin', 'meta',
    'qualifier', 'atom', 'number', 'def', 'string', 'string-2', 'variable', 'tag', 'comment', 'variable-2'];
  const backgrounds = ['#f6f7f9', '#ffffff', '#d6dbe2'];
  for (const token of tokens) {
    const m = block.match(new RegExp(`\\.cm-${token}(?=[\\s,{])[^{}]*\\{[^}]*color:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, 'missing light token color: ' + token);
    for (const bg of backgrounds) {
      assert.ok(contrast(m[1], bg) >= 4.5, `${token} ${m[1]} on ${bg} = ${contrast(m[1], bg).toFixed(2)}`);
    }
  }
  const root = block.match(/cm-s-material-darker\.CodeMirror\s*\{\s*color:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(root);
  for (const bg of backgrounds) {
    assert.ok(contrast(root[1], bg) >= 4.5, `default text on ${bg}`);
  }
});

test('浅色主题次级文字、错误红与代码浮窗提示色也满足 4.5:1', () => {
  const css = readFileSync(new URL('../entry/src/main/resources/rawfile/webide/css/app.css', import.meta.url), 'utf8');
  const block = css.slice(css.indexOf('[data-theme="light"] {'), css.indexOf('}', css.indexOf('[data-theme="light"] {')));
  const colorOf = (name) => {
    const m = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, 'missing light var: ' + name);
    return m[1];
  };
  const luminance = (hex) => {
    const n = hex.replace('#', '');
    const channels = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255);
    const lin = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  };
  const contrast = (a, b) => {
    const x = luminance(a);
    const y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  for (const bg of ['#f6f7f9', '#ffffff', '#eef1f5']) {
    for (const name of ['fg-dim', 'danger', 'accent-2']) {
      const ratio = contrast(colorOf(name), bg);
      assert.ok(ratio >= 4.5, `--${name} ${colorOf(name)} on ${bg} = ${ratio.toFixed(2)}`);
    }
  }
  assert.ok(contrast(colorOf('code-glass-fg-dim'), '#d6dbe2') >= 4.5);
});

test('应用图标：五套分层图标、原生切换与跟随系统深浅色', () => {
  const appScope = new URL('../AppScope/', import.meta.url);
  const root = new URL('../entry/src/main/', import.meta.url);
  const appJson = readFileSync(new URL('app.json5', appScope), 'utf8');
  const variants = ['matte', 'glass', 'light', 'ceramic', 'glass_color'];
  for (const name of variants) {
    assert.ok(appJson.includes(`"name": "${name}"`), 'missing alternateIcons entry: ' + name);
    assert.ok(appJson.includes(`"icon": "$media:layered_image_${name}"`), 'missing alternate icon resource: ' + name);
    const spec = JSON.parse(readFileSync(new URL(`resources/base/media/layered_image_${name}.json`, appScope), 'utf8'));
    assert.equal(spec['layered-image'].foreground, `$media:foreground_${name}`);
    assert.equal(spec['layered-image'].background, `$media:background_${name}`);
    for (const base of [appScope, root]) {
      for (const layer of ['foreground', 'background']) {
        const rel = `resources/base/media/${layer}_${name}.png`;
        assert.ok(existsSync(new URL(rel, base)), 'missing resource: ' + rel + ' in ' + base);
      }
      assert.ok(existsSync(new URL(`resources/base/media/layered_image_${name}.json`, base)), 'missing layered spec in ' + base);
    }
    for (const layer of ['foreground', 'background']) {
      const png = readFileSync(new URL(`resources/base/media/${layer}_${name}.png`, appScope));
      assert.equal(png.toString('ascii', 1, 4), 'PNG');
      assert.equal(png.readUInt32BE(16), 1024, layer + ' width: ' + name);
      assert.equal(png.readUInt32BE(20), 1024, layer + ' height: ' + name);
    }
    assert.ok(typeof ICON_PREVIEWS[name] === 'string' && ICON_PREVIEWS[name].startsWith('data:image/png;base64,'), 'missing preview: ' + name);
  }
  for (const base of [appScope, root]) {
    for (const layer of ['foreground', 'background']) {
      assert.ok(readFileSync(new URL(`resources/base/media/${layer}.png`, base))
        .equals(readFileSync(new URL(`resources/base/media/${layer}_glass_color.png`, base))), 'default icon should be 05 glass_color: ' + layer);
    }
  }

  const app = readFileSync(new URL('resources/rawfile/webide/js/app.js', root), 'utf8');
  const css = readFileSync(new URL('resources/rawfile/webide/css/app.css', root), 'utf8');
  const svc = readFileSync(new URL('ets/service/WebStudioService.ets', root), 'utf8');
  const ability = readFileSync(new URL('ets/entryability/EntryAbility.ets', root), 'utf8');
  assert.ok(app.includes("call('icon.get'"));
  assert.ok(app.includes("call('icon.set'"));
  assert.ok(app.includes('跟随系统深浅色'));
  assert.ok(app.includes('05 彩色玻璃'));
  assert.ok(app.includes("from './icon-previews.js'"));
  assert.ok(css.includes('.icon-grid'));
  assert.ok(css.includes('.icon-choice.active'));
  assert.ok(svc.includes("case 'icon.get'"));
  assert.ok(svc.includes("case 'icon.set'"));
  assert.ok(svc.includes('bundleManager.setAlternateIcon(target)'));
  assert.ok(svc.includes("this.systemDark ? 'glass_color' : 'light'"));
  assert.ok(svc.includes('setSystemColorMode'));
  assert.ok(svc.includes("filesDir + '/icon-mode.json'"));
  assert.ok(svc.includes("private iconMode: string = 'glass_color'"));
  assert.ok(ability.includes('onConfigurationUpdate'));
  assert.ok(ability.includes('setSystemColorMode'));
});

test('真实项目文件夹：系统选择器授权、URI 转路径原地读写、外部项目仅移除记录', () => {
  const root = new URL('../entry/src/main/', import.meta.url);
  const app = readFileSync(new URL('resources/rawfile/webide/js/app.js', root), 'utf8');
  const svc = readFileSync(new URL('ets/service/WebStudioService.ets', root), 'utf8');
  const site = readFileSync(new URL('ets/service/SitePaths.ets', root), 'utf8');
  const privacy = readFileSync(new URL('resources/rawfile/webide/legal/privacy-policy.html', root), 'utf8');
  const terms = readFileSync(new URL('resources/rawfile/webide/legal/user-agreement.html', root), 'utf8');
  assert.ok(svc.includes("case 'project.openFolderStart'"));
  assert.ok(svc.includes('startOpenFolder'));
  assert.ok(svc.includes('pickOpenFolder'));
  assert.ok(svc.includes('findExternalEntry'));
  assert.ok(svc.includes('activateExternalPermissions'));
  assert.ok(svc.includes("selectMode: picker.DocumentSelectMode.FOLDER"));
  assert.ok(svc.includes('fileShare.persistPermission([policy])'));
  assert.ok(svc.includes('fileShare.activatePermission(policies)'));
  assert.ok(site.includes('external-projects.json'));
  assert.ok(site.includes('loadExternalProjects'));
  assert.ok(site.includes('saveExternalProjects'));
  assert.ok(site.includes('new fileUri.FileUri(external.uri).path'));
  assert.ok(svc.includes("name === 'node_modules'") && svc.includes("name === '.git'"));
  assert.ok(svc.includes("canIUse('SystemCapability.FileManagement.UserFileService.FolderSelection')"));
  assert.ok(svc.includes('只从应用列表移除') && svc.includes('绝不删除用户原文件夹'));
  assert.ok(app.includes('打开已有文件夹…'));
  assert.ok(app.includes("project.openFolderStart"));
  assert.ok(app.includes('外部文件夹 · '));
  assert.ok(app.includes('不会删除原文件夹中的任何文件'));
  assert.ok(app.includes("state.info && state.info.canPickFolder"));
  assert.ok(app.includes("PRIVACY_CONSENT_VERSION = '2026-12-29'"));
  assert.ok(privacy.includes('真实项目文件夹') && privacy.includes('2026年12月29日'));
  assert.ok(terms.includes('真实项目文件夹') && terms.includes('2026年12月29日'));
});

test('项目中查找替换内核：行号/偏移、大小写、正则、字面替换与非法输入', () => {
  assert.equal(isSearchableProjectPath('index.html'), true);
  assert.equal(isSearchableProjectPath('src/app.tsx'), true);
  assert.equal(isSearchableProjectPath('README'), true);
  assert.equal(isSearchableProjectPath('assets/logo.png'), false);
  assert.equal(isSearchableProjectPath('project.json'), false);

  const files = [
    { path: 'index.html', content: '<h1>Hello</h1>\n<p>hello world</p>\n' },
    { path: 'css/style.css', content: 'Hello css\r\nfoo HELLO\r\n' }
  ];
  const all = searchProjectFiles(files, 'hello');
  assert.equal(all.matches.length, 4);
  assert.equal(all.matches[0].path, 'index.html');
  assert.equal(all.matches[0].line, 1);
  assert.equal(all.matches[0].column, 5);
  assert.equal(all.matches[0].offset, 4);
  assert.equal(all.matches[0].length, 5);
  assert.equal(all.matches[1].line, 2);
  assert.equal(all.matches[1].column, 4);
  assert.equal(all.matches[1].offset, 18);
  assert.equal(all.matches[1].preview.includes('hello world'), true);
  assert.equal(all.matches[2].path, 'css/style.css');
  assert.equal(all.matches[3].line, 2);
  assert.equal(all.matches[3].column, 5);
  assert.equal(all.truncated, false);

  const sensitive = searchProjectFiles(files, 'HELLO', { caseSensitive: true });
  assert.equal(sensitive.matches.length, 1);
  assert.equal(sensitive.matches[0].path, 'css/style.css');
  assert.equal(sensitive.matches[0].line, 2);

  const patternSearch = searchProjectFiles(files, 'h.llo', { regex: true });
  assert.equal(patternSearch.matches.length, 4);

  const limited = searchProjectFiles(files, 'hello', { maxMatches: 2 });
  assert.equal(limited.matches.length, 2);
  assert.equal(limited.truncated, true);

  assert.throws(() => compileSearchPattern('', {}), /请输入/);
  assert.throws(() => compileSearchPattern('(', { regex: true }), /正则表达式无效/);
  assert.throws(() => compileSearchPattern('a*', { regex: true }), /不能匹配空字符串/);

  const regexLiteral = 'old';
  assert.equal(compileSearchPattern(regexLiteral, {}).test('old'), true);
  const groupPattern = compileSearchPattern('(old)\\.html', { regex: true });
  const groupResult = replaceInText('<a href="old.html">old</a>\r\nold html\n', groupPattern, '$1.php', { regex: true });
  assert.equal(groupResult.count, 1);
  assert.equal(groupResult.content, '<a href="old.php">old</a>\r\nold html\n');
  const literalPattern = compileSearchPattern('price', {});
  const literalResult = replaceInText('Hello price\r\nprice 10', literalPattern, '$&$1', { regex: false });
  assert.equal(literalResult.count, 2);
  assert.equal(literalResult.content, 'Hello $&$1\r\n$&$1 10');
  const caseResult = replaceInText('Hello hello', compileSearchPattern('hello', {}), 'Hi', { regex: false });
  assert.equal(caseResult.count, 2);
  assert.equal(caseResult.content, 'Hi Hi');
});

test('项目中查找替换 UI 已接入：菜单/快捷键、文本筛选、确认后替换全项目', () => {
  const root = new URL('../entry/src/main/', import.meta.url);
  const app = readFileSync(new URL('resources/rawfile/webide/js/app.js', root), 'utf8');
  const css = readFileSync(new URL('resources/rawfile/webide/css/app.css', root), 'utf8');
  assert.ok(app.includes("from './project-search-core.js'"));
  assert.ok(app.includes('function openProjectSearchDialog'));
  assert.ok(app.includes("key: 'Ctrl+Shift+F'"));
  assert.ok(app.includes('项目中查找/替换…'));
  assert.ok(app.includes('再次点击「确认替换」执行'));
  assert.ok(app.includes('PROJECT_SEARCH_MAX_FILE_BYTES'));
  assert.ok(app.includes('isSearchableProjectPath(item.path)'));
  assert.ok(app.includes("call('fs.write', { projectId: state.project.id, path: p, content: changed.content })"));
  assert.ok(app.includes('await openFile(state.activePath, true)'));
  assert.ok(css.includes('.project-search-results'));
  assert.ok(css.includes('.project-search-result'));
});

test('原子保存：同目录临时文件 + fsync + rename，失败时安全回退并清理临时文件', () => {
  const root = new URL('../entry/src/main/', import.meta.url);
  const svc = readFileSync(new URL('ets/service/WebStudioService.ets', root), 'utf8');
  assert.ok(svc.includes("const tempPath = dirPart + '.ws-save-'"));
  assert.ok(svc.includes('fs.fsyncSync(tempFile.fd)'));
  assert.ok(svc.includes('fs.renameSync(tempPath, path)'));
  assert.ok(svc.includes('atomic write fallback'));
  assert.ok(svc.includes('fs.unlinkSync(tempPath)'));
  assert.ok(svc.includes("name.startsWith('.ws-save-')"));
  assert.ok(svc.includes('fs.fsyncSync(file.fd)'));
  assert.ok(svc.includes("version: '1.4.1'"));
});

test('基础语法检查：HTML 标签/注释、CSS 花括号、普通 JS 语法与跳过范围', () => {
  assert.deepEqual(checkSource('index.html', '<!doctype html><html><body><!-- ok --><h1>Hi</h1><br><img src="a"></body></html>'), []);
  const brokenHtml = checkSource('index.html', '<div>\n  <span>Hi</div>\n<!-- open');
  assert.ok(brokenHtml.some((d) => d.message.includes('不匹配') || d.message.includes('没有闭合')));
  assert.ok(brokenHtml.some((d) => d.message === '注释没有闭合' && d.line === 3));
  assert.ok(checkSource('a.css', 'body { color: red; }\n@media screen { .x { color: blue; } }').length === 0);
  const brokenCss = checkSource('a.css', 'body {\n color: red;\n');
  assert.equal(brokenCss.length, 1);
  assert.equal(brokenCss[0].line, 1);
  assert.ok(brokenCss[0].message.includes('没有闭合'));
  assert.equal(checkSource('a.css', 'a { color: red; }}').length, 1);
  assert.deepEqual(checkSource('app.js', 'const x = 1;\nfunction add(a, b) { return a + b; }'), []);
  const brokenJs = checkSource('app.js', 'const x = ;');
  assert.equal(brokenJs.length, 1);
  assert.ok(brokenJs[0].message.includes('JavaScript 语法错误'));
  assert.deepEqual(checkSource('module.js', 'import x from "./x.js"; export const y = x;'), []);
  assert.deepEqual(checkSource('README.md', '# title\nhello'), []);
});

test('基础语法检查 UI 已接入工具菜单并支持诊断列出', () => {
  const root = new URL('../entry/src/main/', import.meta.url);
  const app = readFileSync(new URL('resources/rawfile/webide/js/app.js', root), 'utf8');
  assert.ok(app.includes("from './syntax-check-core.js'"));
  assert.ok(app.includes('function runCodeCheck'));
  assert.ok(app.includes('检查当前文件语法'));
  assert.ok(app.includes('未发现基础语法问题'));
  assert.ok(app.includes("log('warn', '基础语法检查：'"));
});

test('Prettier 2.8.8（MIT）格式化：JS/CSS/HTML/TS/JSON、未知类型与语法错误提示', () => {
  const base = new URL('../entry/src/main/resources/rawfile/webide/vendor/prettier/', import.meta.url);
  const req = createRequire(import.meta.url);
  const prettier = req(fileURLToPath(new URL('standalone.js', base)));
  const pluginBabel = req(fileURLToPath(new URL('parser-babel.js', base)));
  const pluginHtml = req(fileURLToPath(new URL('parser-html.js', base)));
  const pluginPostcss = req(fileURLToPath(new URL('parser-postcss.js', base)));
  const opts = { prettier, plugins: [pluginBabel, pluginHtml, pluginPostcss] };
  assert.equal(prettier.version, '2.8.8');
  assert.equal(parserForPath('a.html'), 'html');
  assert.equal(parserForPath('a.tsx'), 'babel-ts');
  assert.equal(parserForPath('a.py'), null);
  assert.equal(isFormattablePath('README.md'), false);

  assert.equal(formatSource('app.js', 'const x=1', opts).content, 'const x = 1;\n');
  assert.equal(formatSource('app.jsx', 'const el=<div>hi</div>', opts).content, 'const el = <div>hi</div>;\n');
  assert.equal(formatSource('app.ts', 'const a:number=1', opts).content, 'const a: number = 1;\n');
  assert.equal(formatSource('a.css', 'a{color:red}', opts).content, 'a {\n  color: red;\n}\n');
  assert.equal(formatSource('data.json', '{"a":1,"b":[2,3]}', opts).content, '{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}\n');
  const htmlOut = formatSource('page.html', '<div><section><h1>Hello</h1><p>Text</p></section></div>', opts).content;
  assert.ok(htmlOut.startsWith('<div>'));
  assert.ok(htmlOut.includes('<h1>Hello</h1>'));
  assert.ok(htmlOut.includes('\n'));
  assert.throws(() => formatSource('app.js', 'const x = ;', opts), /格式化失败.*第 1 行.*第 12 列/);
  assert.throws(() => formatSource('notes.txt', 'hello', opts), /暂不支持格式化/);
  assert.throws(() => formatSource('app.js', 'const x=1', { prettier, plugins: [] }), /格式化引擎/);
  const license = readFileSync(new URL('LICENSE', base), 'utf8');
  assert.ok(license.includes('MIT license') && license.includes('Permission is hereby granted'));
});

test('格式化 UI/许可接入：内置 Prettier 脚本、工具菜单、写回编辑器并保留 MIT 声明', () => {
  const root = new URL('../entry/src/main/', import.meta.url);
  const app = readFileSync(new URL('resources/rawfile/webide/js/app.js', root), 'utf8');
  const index = readFileSync(new URL('resources/rawfile/webide/index.html', root), 'utf8');
  assert.ok(app.includes("from './code-format-core.js'"));
  assert.ok(app.includes('async function runFormatCurrent'));
  assert.ok(app.includes('格式化当前文件（Prettier）'));
  assert.ok(app.includes("applyDiffEdit(before, result.content)"));
  assert.ok(app.includes("await doSave()"));
  assert.ok(app.includes("vendor/prettier/LICENSE"));
  assert.ok(app.includes('Prettier 2.8.8 (formatting engine)'));
  assert.ok(index.indexOf('vendor/prettier/standalone.js') > 0);
  assert.ok(index.indexOf('vendor/prettier/parser-babel.js') > 0);
  assert.ok(index.indexOf('vendor/prettier/parser-html.js') > 0);
  assert.ok(index.indexOf('vendor/prettier/parser-postcss.js') > 0);
  assert.ok(index.indexOf('vendor/prettier/standalone.js') < index.indexOf('js/app.js'));
  for (const name of ['standalone.js', 'parser-babel.js', 'parser-html.js', 'parser-postcss.js', 'LICENSE']) {
    assert.ok(existsSync(new URL('resources/rawfile/webide/vendor/prettier/' + name, root)), 'missing vendor prettier: ' + name);
  }
});

test('离线双向同步内核：jsdiff 生成 Git 兼容补丁、可逆应用、修改/新增/删除与冲突检测', () => {
  const base = new URL('../entry/src/main/resources/rawfile/webide/vendor/jsdiff/', import.meta.url);
  const req = createRequire(import.meta.url);
  const Diff = req(fileURLToPath(new URL('diff.js', base)));
  const baseFiles = [
    { path: 'src/a.js', content: 'x\ny\nz\n' },
    { path: 'b.txt', content: 'same\n' },
    { path: 'old.txt', content: 'to delete\n' }
  ];
  const currentFiles = [
    { path: 'src/a.js', content: 'x\nY\nz\n' },
    { path: 'b.txt', content: 'same\n' },
    { path: 'new.txt', content: 'hello\n' }
  ];
  const out = createProjectPatch(baseFiles, currentFiles, { Diff });
  assert.equal(out.changed.length, 3);
  assert.deepEqual(out.changed.map((c) => c.type).sort(), ['added', 'deleted', 'modified']);
  assert.equal(isPatchText(out.patch), true);
  assert.ok(out.patch.includes('--- a/src/a.js'));
  assert.ok(out.patch.includes('+++ b/src/a.js'));
  assert.ok(out.patch.includes('--- /dev/null'));
  assert.ok(out.patch.includes('+++ b/new.txt'));
  assert.ok(out.patch.includes('+++ /dev/null'));
  assert.ok(out.patch.includes('-to delete'));

  const back = applyProjectPatch(baseFiles, out.patch, { Diff });
  assert.deepEqual(back.conflicts, []);
  assert.equal(back.applied.length, 3);
  assert.deepEqual(back.files.map((f) => f.path), ['b.txt', 'new.txt', 'src/a.js']);
  assert.equal(back.files.find((f) => f.path === 'src/a.js').content, 'x\nY\nz\n');
  assert.equal(back.files.find((f) => f.path === 'new.txt').content, 'hello\n');
  assert.equal(!!back.files.find((f) => f.path === 'old.txt'), false);

  // 同一补丁再次应用应检测冲突，不能悄悄重复修改。
  const again = applyProjectPatch(back.files, out.patch, { Diff });
  assert.ok(again.conflicts.length > 0);

  // 空补丁/非法补丁/路径穿越都必须拒绝。
  assert.throws(() => applyProjectPatch(baseFiles, '', { Diff }), /补丁内容为空/);
  assert.throws(() => applyProjectPatch(baseFiles, 'not a patch', { Diff }), /补丁格式无效/);
  const evil = Diff.createTwoFilesPatch('a/../evil.txt', 'b/../evil.txt', 'a\n', 'b\n', '', '', { context: 3 });
  const blocked = applyProjectPatch(baseFiles, evil, { Diff });
  assert.equal(blocked.applied.length, 0);
  assert.ok(blocked.conflicts.some((c) => c.reason.includes('不安全')));
  const license = readFileSync(new URL('LICENSE', base), 'utf8');
  assert.ok(license.includes('BSD 3-Clause License') && license.includes('Redistributions of source code'));
});

test('离线补丁同步 UI/原生基线接入：同步对话框、沙箱基线、写回/删除与许可声明', () => {
  const root = new URL('../entry/src/main/', import.meta.url);
  const app = readFileSync(new URL('resources/rawfile/webide/js/app.js', root), 'utf8');
  const svc = readFileSync(new URL('ets/service/WebStudioService.ets', root), 'utf8');
  const index = readFileSync(new URL('resources/rawfile/webide/index.html', root), 'utf8');
  const privacy = readFileSync(new URL('resources/rawfile/webide/legal/privacy-policy.html', root), 'utf8');
  assert.ok(app.includes("from './patch-sync-core.js'"));
  assert.ok(app.includes('function openSyncDialog'));
  assert.ok(app.includes('离线同步（Git 补丁）…'));
  assert.ok(app.includes('建立/更新同步基线'));
  assert.ok(app.includes('生成变更补丁'));
  assert.ok(app.includes('复制补丁'));
  assert.ok(app.includes('应用传入补丁'));
  assert.ok(app.includes("call('sync.baseLoad'"));
  assert.ok(app.includes("call('sync.baseSave'"));
  assert.ok(app.includes('applyProjectPatch(current.files, patchText, { isAllowedPath: isSearchableProjectPath })'));
  assert.ok(app.includes("call('fs.remove', { projectId: projectId, path: item.path })"));
  assert.ok(app.includes("'vendor/jsdiff/LICENSE'"));
  assert.ok(app.includes('jsdiff 5.2.0 (offline patch engine)'));
  assert.ok(svc.includes("case 'sync.baseLoad'") && svc.includes("case 'sync.baseSave'"));
  assert.ok(svc.includes("'/sync-baselines/'"));
  assert.ok(svc.includes('private loadSyncBaseline') && svc.includes('private saveSyncBaseline'));
  const delBlock = svc.slice(svc.indexOf('private deleteProject('), svc.indexOf('private renameProject('));
  assert.ok(delBlock.includes('this.removeSyncBaseline(id)'));
  assert.ok(svc.includes('private removeSyncBaseline') && svc.includes('fs.unlinkSync(file)'));
  assert.ok(index.includes('vendor/jsdiff/diff.js') && index.indexOf('vendor/jsdiff/diff.js') < index.indexOf('js/app.js'));
  assert.ok(privacy.includes('同步基线'));
  assert.ok(existsSync(new URL('resources/rawfile/webide/vendor/jsdiff/diff.js', root)));
  assert.ok(existsSync(new URL('resources/rawfile/webide/vendor/jsdiff/LICENSE', root)));
});

test('冷启动页：圆角深色 startIcon、三张玻璃页面依次弹入、真实图标交叉淡入与延迟挂载 WebView', () => {
  const root = new URL('../entry/src/main/', import.meta.url);
  const idx = readFileSync(new URL('ets/pages/Index.ets', root), 'utf8');
  const baseColor = JSON.parse(readFileSync(new URL('resources/base/element/color.json', root), 'utf8'));
  const darkColor = JSON.parse(readFileSync(new URL('resources/dark/element/color.json', root), 'utf8'));
  assert.equal(baseColor.color.find((c) => c.name === 'start_window_background').value, '#070B16');
  assert.equal(darkColor.color.find((c) => c.name === 'start_window_background').value, '#070B16');
  const startIcon = readFileSync(new URL('resources/base/media/startIcon.png', root));
  assert.equal(startIcon.toString('ascii', 1, 4), 'PNG');
  assert.equal(startIcon.readUInt32BE(16), 288);
  assert.equal(startIcon.readUInt32BE(20), 288);
  assert.equal(startIcon[25], 6, 'startIcon must be RGBA with transparent rounded corners');
  for (const name of ['splash_page_bottom.png', 'splash_page_mid.png', 'splash_page_top.png', 'splash_glow.png']) {
    const p = readFileSync(new URL('resources/base/media/' + name, root));
    assert.equal(p.toString('ascii', 1, 4), 'PNG');
    assert.equal(p.readUInt32BE(16), 512, name + ' width');
    assert.equal(p[25], 6, name + ' RGBA');
  }
  assert.ok(idx.includes('@State splashVisible'));
  assert.ok(idx.includes('@State webMounted'));
  assert.ok(idx.includes('private scheduleSplashAnimation'));
  assert.ok(idx.includes('curves.springMotion'));
  assert.ok(idx.includes("if (this.webMounted)"));
  assert.ok(idx.includes("app.media.splash_page_bottom"));
  assert.ok(idx.includes("app.media.splash_page_mid"));
  assert.ok(idx.includes("app.media.splash_page_top"));
  assert.ok(idx.includes("app.media.foreground_glass_color"));
  assert.ok(idx.includes('this.splashRealOpacity = 1'));
  assert.ok(idx.includes('this.splashPagesOpacity = 0'));
  assert.ok(idx.includes('this.webMounted = true'));
  assert.ok(idx.indexOf('this.webMounted = true') > idx.indexOf('private scheduleSplashAnimation'));
  assert.ok(idx.includes("this.scheduleSplashDismiss()"));
});

test('模板中心 2.0：4 套新原创模板 + 2 套基础模板在 rawfile 完整存在、离线响应式、原生目录引用一致', () => {
  const root = new URL('../entry/src/main/resources/rawfile/webide/', import.meta.url);
  const expected = {
    blank: ['index.html'],
    landing: ['index.html', 'css/style.css'],
    portfolio: ['index.html', 'css/style.css', 'js/main.js'],
    resume: ['index.html', 'css/style.css', 'js/main.js'],
    pricing: ['index.html', 'css/style.css', 'js/main.js'],
    event: ['index.html', 'css/style.css', 'js/main.js']
  };
  const catalog = readFileSync(new URL('ets/templates/TemplateCatalog.ets', new URL('../entry/src/main/', import.meta.url)), 'utf8');
  const idx = readFileSync(new URL('ets/pages/Index.ets', new URL('../entry/src/main/', import.meta.url)), 'utf8');
  const svc = readFileSync(new URL('ets/service/WebStudioService.ets', new URL('../entry/src/main/', import.meta.url)), 'utf8');
  for (const id of Object.keys(expected)) {
    assert.ok(catalog.includes("makeTemplate('" + id + "'"), 'catalog missing ' + id);
    const dir = new URL('templates/' + id + '/', root);
    for (const rel of expected[id]) {
      assert.ok(existsSync(new URL(rel, dir)), 'missing template file ' + id + '/' + rel);
    }
    const html = readFileSync(new URL('index.html', dir), 'utf8');
    assert.ok(html.includes('name="viewport"') && html.includes('lang="zh-CN"'), id + ' viewport/lang');
    assert.ok(html.includes('<link rel="stylesheet" href="css/') || id === 'blank', id + ' local stylesheet');
    assert.ok(!/(?:src|href)\s*=\s*["']https?:\/\//i.test(html), id + ' must not reference remote resources');
    const css = id === 'blank' ? '' : readFileSync(new URL('css/style.css', dir), 'utf8');
    if (id !== 'blank') {
      // 旧版 landing 仅做流式宽度；4 套新模板必须明确包含响应式媒体查询。
      if (id !== 'landing') {
        assert.ok(css.includes('@media'), id + ' responsive media query');
      }
      assert.ok(!/@font-face|@import\s+url|url\(\s*["']?https?:\/\//i.test(css), id + ' must not embed remote fonts/css');
      assert.ok(css.includes(':root') || css.includes('font-family'), id + ' local CSS');
    }
  }
  for (const id of ['portfolio', 'resume', 'pricing', 'event']) {
    const js = readFileSync(new URL('templates/' + id + '/js/main.js', root), 'utf8');
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket/.test(js), id + ' main.js must stay offline');
    const media = readFileSync(new URL('resources/base/media/template_' + id + '.png', new URL('../entry/src/main/', import.meta.url)));
    assert.equal(media.toString('ascii', 1, 4), 'PNG');
    assert.equal(media.readUInt32BE(16), 640);
    assert.equal(media.readUInt32BE(20), 450);
  }
  // 旧 Web 模板清单仍保留兼容，原生模板 ID 包含基础两套。
  assert.deepEqual(TEMPLATES.map((t) => t.id), ['blank', 'landing']);
  assert.ok(catalog.includes("返回 ['全部'") || catalog.includes("return ['全部'"));
  assert.ok(idx.includes("import { TemplateCenter } from '../components/TemplateCenter'"));
  assert.ok(idx.includes("__wsOpenTemplateCenter__|"));
  assert.ok(idx.includes("window.__wsOnNativeProjectCreated"));
  assert.ok(svc.includes("case 'template.list'") && svc.includes("case 'template.create'"));
  assert.ok(svc.includes('private readRawText') && svc.includes('getRawFileContentSync(rawPath)'));
  assert.ok(svc.includes('createFromTemplate(name: string, templateId: string)'));
  assert.ok(svc.includes('private createProjectFromTemplate'));
});

test('版本快照（原生 ArkTS）：ProjectVault 持久化/对比/恢复、删除项目联动清理与 Web 回调接线', () => {
  const main = new URL('../entry/src/main/', import.meta.url);
  const idx = readFileSync(new URL('ets/pages/Index.ets', main), 'utf8');
  const svc = readFileSync(new URL('ets/service/WebStudioService.ets', main), 'utf8');
  const vault = readFileSync(new URL('ets/service/ProjectVault.ets', main), 'utf8');
  const core = readFileSync(new URL('ets/service/SnapshotCore.ets', main), 'utf8');
  const panel = readFileSync(new URL('ets/components/SnapshotCenter.ets', main), 'utf8');
  const app = readFileSync(new URL('resources/rawfile/webide/js/app.js', main), 'utf8');
  const css = readFileSync(new URL('resources/rawfile/webide/css/app.css', main), 'utf8');

  assert.ok(svc.includes("this.vault = new ProjectVault(ctx.filesDir + '/project-snapshots'"));
  assert.ok(svc.includes('private requireVault'));
  for (const m of ['snapshot.list', 'snapshot.create', 'snapshot.diff', 'snapshot.restore', 'snapshot.remove']) {
    assert.ok(svc.includes("case '" + m + "'"), 'bridge missing ' + m);
  }
  const delBlock = svc.slice(svc.indexOf('private deleteProject('), svc.indexOf('private renameProject('));
  assert.ok(delBlock.includes('this.vault.removeAll(id)'), 'deleting project must clear snapshot copies');
  assert.ok(vault.includes("ctx") === false && vault.includes("'/project-snapshots'") === false, 'vault root is injected by service');
  assert.ok(vault.includes('MAX_SNAPSHOTS_PER_PROJECT') && vault.includes('MAX_TOTAL_TEXT_BYTES'));
  assert.ok(vault.includes('writeAtomic') && vault.includes('this.prune(projectId)'));
  assert.ok(vault.includes('this.collect(projectId)') && vault.includes('this.assertSafeRel(file.path)'));
  assert.ok(vault.includes("change: 'removed'") && vault.includes("change: 'added'") && vault.includes("change: 'modified'"));
  assert.ok(vault.includes("fs.unlinkSync(full)") && vault.includes('removedFiles: removed'));
  assert.ok(vault.includes('removeAll(projectId: string)') && vault.includes('rmrf'));
  assert.ok(core.includes('export function diffText') && core.includes('Int32Array') && core.includes('prefers-reduced-motion') === false);
  assert.ok(core.includes('export function wholeFileLines') && core.includes("kinds.push('-')") && core.includes("kinds.push('+')"));
  assert.ok(panel.includes("Text('版本快照')") && panel.includes('对比当前') && panel.includes('恢复此版本'));
  assert.ok(panel.includes('service.diffSnapshot') && panel.includes('service.restoreProjectSnapshot'));
  assert.ok(panel.includes('service.createSnapshot') && panel.includes('备份') === false || panel.includes('最近备份'));
  assert.ok(idx.includes("import { SnapshotCenter }"));
  assert.ok(idx.includes("__wsOpenSnapshotCenter__|") && idx.includes('window.__wsOnNativeSnapshotRestored'));
  assert.ok(idx.includes('onBackPress(): boolean'));
  assert.ok(app.includes('async function openNativeSnapshotCenter'));
  assert.ok(app.includes('window.__wsOnNativeSnapshotRestored = async function'));
  assert.ok(app.includes("label: '项目版本快照（原生 ArkTS）…'"));
  assert.ok(app.includes('saveBeforeBrowser()') && app.includes('editorSession.drafts = {}'));
  // 补丁冲突界面：结构化结果容器、冲突原因卡片、统计样式
  assert.ok(app.includes("reviewEl.className = 'patch-review hidden'"));
  assert.ok(app.includes('const renderReview = (result) =>') && app.includes('renderReview(result)'));
  assert.ok(app.includes('patch-conflict-card') && app.includes('patch-conflict-path') && app.includes('patch-conflict-reason'));
  assert.ok(css.includes('.patch-review') && css.includes('.patch-conflict-card') && css.includes('.patch-review-note'));
});

test('低版本系统兼容：compatibleSdkVersion 5.0.0(12) 且 API26 沉浸光感有运行时回退', () => {
  const root = new URL('../', import.meta.url);
  const profile = readFileSync(new URL('build-profile.json5', root), 'utf8');
  assert.ok(profile.includes('"compatibleSdkVersion": "5.0.0(12)"'));
  assert.ok(profile.includes('"targetSdkVersion": "26.0.1"'));
  const idx = readFileSync(new URL('entry/src/main/ets/pages/Index.ets', root), 'utf8');
  // 字段初始化器不能调用 API26 才存在的构造函数，否则旧系统启动即崩。
  assert.ok(idx.includes('private modeMaterial: uiMaterial.ImmersiveMaterial | null = null;'));
  assert.ok(!/private modeMaterial: uiMaterial\.ImmersiveMaterial = new uiMaterial\.ImmersiveMaterial/.test(idx));
  assert.ok(idx.includes('deviceInfo.sdkApiVersion < 26'));
  assert.ok(idx.includes('if (this.modeBarVisible && this.useNativeMaterial)'));
  assert.ok(idx.includes('if (this.modeBarVisible && !this.useNativeMaterial)'));
  assert.ok(idx.includes('@State useNativeMaterial: boolean = false'));
  const svc = readFileSync(new URL('entry/src/main/ets/service/WebStudioService.ets', root), 'utf8');
  assert.ok(svc.includes("deviceInfo.sdkApiVersion >= 14 ? deviceInfo.productModelAlias : ''"));
});
