import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PALETTE_PRESETS, normalizeColor, findThemeColor, replaceColorLiterals, replaceColorInFiles
} from '../entry/src/main/resources/rawfile/webide/js/palette-core.js';
import { buildExportCheck } from '../entry/src/main/resources/rawfile/webide/js/export-check-core.js';
import {
  GUIDE_STEPS, TEMPLATE_GUIDES, createGuideState, normalizeGuideState, markGuideStep,
  skipOptionalStep, nextIncompleteStep, guideCompletedCount, guideIsComplete, friendlyError, getTemplateGuide
} from '../entry/src/main/resources/rawfile/webide/js/guide-core.js';

const main = new URL('../entry/src/main/', import.meta.url);
const web = new URL('resources/rawfile/webide/', main);

test('调色板内核：识别模板主色，精确替换 hex/rgb/rgba 并保留透明度', () => {
  assert.ok(PALETTE_PRESETS.length >= 6);
  assert.equal(normalizeColor('#ABC'), '#aabbcc');
  assert.equal(normalizeColor('rgb(37, 99, 235)'), '#2563eb');
  assert.equal(normalizeColor('rgba(37, 99, 235, 0.5)'), '#2563eb');
  assert.equal(replaceColorLiterals('a{color:#1D4B3A;background:rgba(29, 75, 58, 0.5);border:1px solid #1D4B3A}', '#1d4b3a', '#2563eb'),
    'a{color:#2563eb;background:rgba(37, 99, 235, 0.5);border:1px solid #2563eb}');
  assert.equal(replaceColorLiterals('a{color:#fff}', '#1d4b3a', '#2563eb'), 'a{color:#fff}');
  for (const id of ['portfolio', 'resume', 'pricing', 'event', 'landing']) {
    const files = [];
    for (const name of ['index.html', 'css/style.css']) {
      files.push({ path: name, content: readFileSync(new URL('templates/' + id + '/' + name, web), 'utf8') });
    }
    const found = findThemeColor(files);
    assert.ok(found && /^#[0-9a-f]{6}$/.test(found.color), id + ' should detect theme color');
  }
  const result = replaceColorInFiles([{ path: 'a.css', content: 'x{color:#123456}' }, { path: 'b.css', content: 'y{color:#fff}' }], '#123456', '#7c3aed');
  assert.equal(result.changes.length, 1);
  assert.equal(result.total, 1);
  assert.equal(result.changes[0].after, 'x{color:#7c3aed}');
});

test('导出前检查：缺图片/样式/链接/标题/占位链接给出可读清单，完整项目通过', () => {
  const broken = buildExportCheck({
    entry: 'index.html',
    tree: [{ path: 'index.html', isDir: false, size: 800 }, { path: 'css', isDir: true, size: 0 }],
    files: [
      { path: 'index.html', content: '<html><body><a href="about.html">关于</a><a href="#">空链接</a><img src="assets/hero.jpg"><link rel="stylesheet" href="css/missing.css"></body></html>' },
      { path: 'css/main.css', content: 'body{background:url("../assets/bg.png") no-repeat} .x{background:url("https://example.com/a.png")}' }
    ]
  });
  assert.equal(broken.ok, false);
  assert.ok(broken.stats.missingImages >= 1);
  assert.ok(broken.errors >= 2);
  assert.ok(broken.warnings >= 1);
  const titles = broken.issues.map((i) => i.title).join('\n');
  assert.ok(titles.includes('缺图片'));
  assert.ok(titles.includes('缺少样式或脚本'));
  assert.ok(titles.includes('链接目标不存在'));
  assert.ok(titles.includes('页面标题需要填写'));
  assert.ok(titles.includes('还有占位链接'));
  assert.ok(broken.issues.some((i) => i.level === 'error' && /hero\.jpg|bg\.png|missing\.css/.test(i.title + i.detail)));

  const good = buildExportCheck({
    entry: 'index.html',
    tree: [
      { path: 'index.html', isDir: false, size: 500 }, { path: 'css/style.css', isDir: false, size: 100 },
      { path: 'assets/logo.png', isDir: false, size: 300 }
    ],
    files: [
      { path: 'index.html', content: '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width"><title>我的小店</title><link rel="stylesheet" href="css/style.css"></head><body><img src="assets/logo.png" alt="小店标志"><a href="css/style.css">查看样式</a></body></html>' },
      { path: 'css/style.css', content: 'body{font-family:sans-serif}' }
    ]
  });
  assert.equal(good.errors, 0);
  assert.equal(good.warnings, 0);
  assert.equal(good.ok, true);
  assert.equal(good.stats.imageRefs, 1);
});

test('教学内核：6 步引导、模板提示、可选步骤跳过、完成进度与友好错误', () => {
  assert.equal(GUIDE_STEPS.length, 6);
  assert.deepEqual(GUIDE_STEPS.map((s) => s.id), ['template', 'text', 'color', 'image', 'preview', 'export']);
  assert.equal(TEMPLATE_GUIDES.portfolio.name, '个人作品集');
  assert.ok(getTemplateGuide('unknown').tip.includes('文字'));
  let g = createGuideState('p1', 'portfolio', 1000);
  assert.equal(guideCompletedCount(g), 0);
  assert.equal(nextIncompleteStep(g), 'template');
  g = markGuideStep(g, 'template', 1100);
  assert.equal(nextIncompleteStep(g), 'text');
  assert.equal(guideCompletedCount(g), 1);
  g = skipOptionalStep(g, 'image', 1200);
  assert.equal(g.done.image, undefined);
  assert.equal(g.skipped.image, true);
  assert.equal(guideCompletedCount(g), 2);
  for (const id of ['text', 'color', 'preview', 'export']) {
    g = markGuideStep(g, id, 1300);
  }
  assert.equal(guideIsComplete(g), true);
  assert.equal(guideCompletedCount(g), 6);
  assert.equal(nextIncompleteStep(g), '');
  const restored = normalizeGuideState(JSON.parse(JSON.stringify(g)), 'p1');
  assert.equal(restored.skipped.image, true);
  assert.equal(normalizeGuideState(g, 'other'), null);
  assert.ok(friendlyError(new Error('path traversal is not allowed')).includes('路径不安全'));
  assert.ok(friendlyError(new Error('Permission denied')).includes('权限'));
  assert.ok(friendlyError(new Error('No such file or directory')).includes('找不到'));
  assert.equal(friendlyError(new Error('已取消选择图片')), '已取消选择。');
});

test('4+3 教学层接线：简易编辑、图片导入、内联改字、导出清单与引导入口都已接入', () => {
  const app = readFileSync(new URL('resources/rawfile/webide/js/app.js', main), 'utf8');
  const props = readFileSync(new URL('resources/rawfile/webide/js/props.js', main), 'utf8');
  const preview = readFileSync(new URL('resources/rawfile/webide/js/preview.js', main), 'utf8');
  const html = readFileSync(new URL('resources/rawfile/webide/index.html', main), 'utf8');
  const svc = readFileSync(new URL('ets/service/WebStudioService.ets', main), 'utf8');
  assert.ok(props.includes('简易编辑 · 不用写代码'));
  assert.ok(props.includes('项目主色') && props.includes('type: \'themeColor\''));
  assert.ok(props.includes('from \'./palette-core.js\'') || props.includes("from './palette-core.js'"));
  assert.ok(props.includes('直接在预览里改字') && props.includes('type: \'inlineEdit\''));
  assert.ok(props.includes('从设备选择图片替换') && props.includes('type: \'pickImage\''));
  assert.ok(props.includes('元素间距 gap') && props.includes("range.type = 'range'"));
  assert.ok(props.includes('undoVisual') && props.includes('redoVisual'));
  assert.ok(preview.includes('export function beginInlineEdit') && preview.includes('contenteditable') && preview.includes('onInlineEdit'));
  assert.ok(app.includes('beginInlineEdit') && app.includes('onPreviewInlineText'));
  assert.ok(app.includes('applyProjectThemeColor') && app.includes('replaceColorInFiles'));
  assert.ok(app.includes('image.importStart') && app.includes('pickImageForSelected'));
  assert.ok(app.includes('undoVisualEdit') && app.includes('redoVisualEdit') && app.includes('recordVisualHistory'));
  assert.ok(app.includes('buildCurrentExportCheck') && app.includes('openExportCheckDialog') && app.includes('buildExportCheck'));
  assert.ok(svc.includes("case 'image.importStart'") && svc.includes('private async importImage') && svc.includes('assets'));
  assert.ok(app.includes('function guideIsComplete') === false && app.includes("from './guide-core.js'"));
  assert.ok(app.includes('function openGuide') && app.includes('function renderGuidePanel') && app.includes('function runGuideAction'));
  assert.ok(app.includes('function openLearningRecordDialog') && app.includes('function showGuideWelcome'));
  assert.ok(app.includes("label: '新手引导（6 步做出第一页）'") && app.includes("label: '学习记录…'"));
  assert.ok(html.includes('id="guide-layer"') && html.includes('id="guide-spotlight"') && html.includes('id="guide-bubble"') && html.includes('id="guide-dots"') && html.includes('id="btn-guide"') && html.includes('id="guide-body"'));
  assert.ok(!html.includes('id="guide-panel"'), 'old blocking floating panel should be removed');
  assert.ok(app.includes('function positionGuideBubble') && app.includes('function prepareGuideStep') && app.includes('function buildGuideDemo'));
  assert.ok(app.includes('function getGuideTargetRect') && app.includes('guidePreviewElementRect') && app.includes('guideClamp'));
  assert.ok(app.includes('scenePreview') === false && app.includes('scrollIntoView({ block: \'center\''));
  assert.ok(app.includes('startGuideLayoutLoop') && app.includes('stopGuideLayoutLoop'));
  const css = readFileSync(new URL('resources/rawfile/webide/css/app.css', main), 'utf8');
  for (const anim of ['wsGuidePulse', 'demoType', 'demoBlink', 'demoBounce', 'demoSpin', 'demoScan', 'demoPop', 'demoFloat']) {
    assert.ok(css.includes('@keyframes ' + anim), 'missing animation ' + anim);
  }
  assert.ok(css.includes('.guide-layer') && css.includes('.guide-spotlight') && css.includes('.guide-bubble'));
  assert.ok(css.includes('box-shadow: 0 0 0 9999px') && css.includes('prefers-reduced-motion'));
  assert.ok(app.includes("guide-core.js") && app.includes('friendlyError(e)'));
  assert.ok(html.includes('data-rail="props"') && html.includes('属性面板 Properties'), 'compact phone landscape needs a visible properties entry');
  assert.ok(app.includes("rail === 'props'") && app.includes('function syncPropsEntryState'), 'rail properties entry should toggle the props drawer and active state');
  assert.ok(css.includes('.left-rail .rail-btn[data-rail="props"]') && css.includes('body[data-dw="1"][data-land="1"] .left-rail .rail-btn[data-rail="props"]'), 'rail properties button should show in compact landscape');
  assert.ok(css.includes('body[data-phone-portrait="1"] #topbar .spacer { display: none; }') && css.includes('body[data-phone-portrait="1"] #topbar .tool-btn { white-space: nowrap; }'), 'portrait topbar buttons should not shrink away');
});

test('空白模板引导：没有文字时插入 h1 进入编辑，没有主题色时点色块创建主题色', () => {
  const blank = readFileSync(new URL('templates/blank/index.html', web), 'utf8');
  const app = readFileSync(new URL('js/app.js', web), 'utf8');
  const props = readFileSync(new URL('js/props.js', web), 'utf8');
  assert.ok(/<body[^>]*>\s*<\/body>/i.test(blank), 'blank template should start with an empty body');
  assert.ok(!/<body[^>]*>[\s\S]*<(h1|p|button|a)\b/i.test(blank), 'blank template has no editable elements');
  for (const needle of [
    'function findGuideHeadingElement',
    'function insertGuideHeadingAndStartEdit',
    'function applyStarterThemeColor',
    "guideTitleText = '先加一个标题（h1）'",
    "guideActionText = '✎ 插入 h1 标题并开始改字'",
    'await insertGuideHeadingAndStartEdit();',
    'applyDiffEdit(src, next)',
    'recordVisualHistory(\'插入示例标题和正文\'',
    'await applyStarterThemeColor(newColor);',
    'setStyle(src, mark, { color: newColor })',
    'recordVisualHistory(\'创建主题色 \' + newColor',
    "completeGuideStep('color');"
  ]) {
    assert.ok(app.includes(needle), 'app.js missing blank-page handling: ' + needle);
  }
  assert.ok(!app.includes('这个页面没有可修改的标题或正文，可以换一个模板'));
  assert.ok(!app.includes('页面没有明显的强调色；可以直接点属性面板里的文字色/背景色'));
  assert.ok(!app.includes("toast('没有识别到可替换的主色；可以在下方给选中元素单独换色')"));
  assert.ok(props.includes("'还没有主题色'"));
  assert.ok(props.includes("'这个页面还没有主题色。点一个色块，会把标题设成这个主题色，之后还能整页一起换。'"));
  assert.ok(props.includes("ctx.primary ? '整页换成：' : '把标题设为主题色：'"));
  assert.ok(props.includes("ctx.primary ? '整页换成' : '设为主题色'"));
  assert.ok(TEMPLATE_GUIDES.blank.tip.includes('插入 h1 标题并开始改字'));
  for (const p of PALETTE_PRESETS) {
    const filled = blank.replace('</body>', '<h1 style="color:' + p.color + '">在这里写下标题</h1></body>');
    const found = findThemeColor([{ path: 'index.html', content: filled }]);
    assert.equal(found && found.color, p.color.toLowerCase(), 'starter color should become the detected theme: ' + p.name);
  }
});
