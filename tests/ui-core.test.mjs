import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeClassValue } from '../entry/src/main/resources/rawfile/webide/js/design-core.js';
import { commentKindFor } from '../entry/src/main/resources/rawfile/webide/js/comment-core.js';
import { TEMPLATES } from '../entry/src/main/resources/rawfile/webide/js/templates.js';
import {
  applyCssUnit, cssExampleFor, cssUnitOfValue, cssUnitsFor, cssValueSuggestions
} from '../entry/src/main/resources/rawfile/webide/js/css-hints.js';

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

test('联网完整版包含 INTERNET、系统浏览器本地预览与 Vue/React CDN 模板', () => {
  const root = new URL('../entry/src/main/', import.meta.url);
  const manifest = readFileSync(new URL('module.json5', root), 'utf8');
  assert.equal(manifest.includes('ohos.permission.INTERNET'), true);
  assert.equal(manifest.includes('requestPermissions'), true);

  const templateText = JSON.stringify(TEMPLATES);
  assert.deepEqual(TEMPLATES.map((item) => item.id), ['blank', 'landing', 'vue', 'react']);
  assert.equal(/https?:\/\//.test(templateText), true);

  assert.equal(existsSync(fileURLToPath(new URL('ets/service/LocalPreviewServer.ets', root))), true);
  const web = new URL('resources/rawfile/webide/', root);
  const html = readFileSync(new URL('index.html', web), 'utf8');
  const app = readFileSync(new URL('js/app.js', web), 'utf8');
  assert.equal(html.includes('browser-system'), true);
  assert.equal(app.includes('browser.openSystem'), true);
  assert.equal(app.includes('打开系统浏览器'), true);
});
