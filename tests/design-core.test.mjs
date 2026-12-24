import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  annotateHtml, offsetToPos, lineOf, getAttr, setAttr, removeAttr,
  getStyle, setStyle, setText, getText, hasChildTags, diffRange,
  setTag, elementAtOffset
} from '../entry/src/main/resources/rawfile/webide/js/design-core.js';
import { findStyleBlocks, findStyleLinks, parseCss, setCssDecl, removeCssDecl } from '../entry/src/main/resources/rawfile/webide/js/css-core.js';

const SRC = `<!DOCTYPE html>
<html lang="zh">
<head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="css/style.css">
</head>
<body>
  <!-- 注释里的 <div> 不应该被标记 -->
  <header class="site-header">
    <h1>标题</h1>
    <p>一段 <b>加粗</b> 文字</p>
  </header>
  <img src="a.png">
  <script>
    var s = "<div>not a tag</div>";
    console.log(s);
  </script>
</body>
</html>`;

test('annotateHtml injects ids and keeps offsets accurate', () => {
  const { html, marks, byId } = annotateHtml(SRC);
  assert.ok(marks.length > 6);
  assert.match(html, /<html data-ws-id="e1"/);
  for (const mark of marks) {
    assert.equal(SRC[mark.start], '<', 'mark.start points at <');
    assert.ok(SRC.slice(mark.start, mark.tagEnd).toLowerCase().startsWith('<' + mark.tag));
    assert.ok(byId.has(mark.id));
    assert.ok(html.includes('data-ws-id="' + mark.id + '"'));
  }
});

test('script content is treated as raw text', () => {
  const { marks } = annotateHtml(SRC);
  const tags = marks.map((m) => m.tag);
  assert.ok(tags.includes('script'));
  assert.ok(!tags.includes('console'.slice(0, 3)));
  // 脚本里的 <div> 不能被当成元素
  assert.equal(tags.filter((t) => t === 'div').length, 0);
});

test('comments are skipped', () => {
  const { marks } = annotateHtml(SRC);
  const divInComment = marks.find((m) => m.tag === 'div');
  assert.equal(divInComment, undefined);
});

test('close tags are matched', () => {
  const { marks } = annotateHtml('<section><p>hi</p></section>');
  const section = marks.find((m) => m.tag === 'section');
  const p = marks.find((m) => m.tag === 'p');
  assert.ok(section.closeStart > 0);
  assert.ok(p.closeStart > p.tagEnd);
  assert.equal(getText('<section><p>hi</p></section>', p), 'hi');
  assert.equal(hasChildTags('<section><p>hi</p></section>', section), true);
  assert.equal(hasChildTags('<section><p>hi</p></section>', p), false);
});

test('offsetToPos / lineOf', () => {
  const src = 'line0\nline1\nline2';
  assert.deepEqual(offsetToPos(src, 0), { line: 0, ch: 0 });
  assert.deepEqual(offsetToPos(src, 6), { line: 1, ch: 0 });
  assert.equal(lineOf(src, 7), 1);
  assert.deepEqual(offsetToPos(src, 12), { line: 2, ch: 0 });
});

test('getAttr / setAttr / removeAttr', () => {
  const src = '<a href="a.html" class="btn">x</a>';
  const { marks, byId } = annotateHtml(src);
  const mark = byId.get('e1');
  assert.equal(getAttr(src, mark, 'href'), 'a.html');
  const withTitle = setAttr(src, mark, 'title', 'hello "world"');
  assert.match(withTitle, /title="hello &quot;world&quot;"/);
  const replaced = setAttr(src, mark, 'href', 'b.html');
  assert.match(replaced, /href="b.html"/);
  assert.doesNotMatch(replaced, /a\.html/);
  const removed = removeAttr(src, mark, 'class');
  assert.doesNotMatch(removed, /class=/);
});

test('self closing tags get attribute before slash', () => {
  const src = '<img src="a.png"/>';
  const { byId } = annotateHtml(src);
  const mark = byId.get('e1');
  const out = setAttr(src, mark, 'alt', 'pic');
  assert.match(out, /alt="pic"\/>/);
});

test('setStyle merges and removes', () => {
  const src = '<div style="color: red; padding: 4px">x</div>';
  const { byId } = annotateHtml(src);
  const mark = byId.get('e1');
  assert.deepEqual(getStyle(src, mark), { color: 'red', padding: '4px' });
  const out = setStyle(src, mark, { color: 'blue', 'font-size': '18px' });
  assert.match(out, /color: blue/);
  assert.match(out, /padding: 4px/);
  assert.match(out, /font-size: 18px/);
});

test('setText only works on elements without child tags', () => {
  const src = '<h1>old</h1>';
  const { byId } = annotateHtml(src);
  const mark = byId.get('e1');
  const out = setText(src, mark, 'new <title>');
  assert.equal(out, '<h1>new &lt;title&gt;</h1>');
  const src2 = '<div><b>x</b></div>';
  const m2 = annotateHtml(src2).byId.get('e1');
  assert.equal(setText(src2, m2, 'y'), null);
});

test('diffRange finds minimal edit', () => {
  const a = 'hello world';
  const b = 'hello brave world';
  const d = diffRange(a, b);
  assert.equal(a.slice(0, d.start) + d.insert + a.slice(d.endOld), b);
  assert.ok(d.insert.includes('brave'));
});

test('unicode content keeps offsets intact', () => {
  const src = '<p>你好，世界</p><p>第二段</p>';
  const { marks } = annotateHtml(src);
  assert.equal(marks.length, 2);
  assert.equal(getText(src, marks[0]), '你好，世界');
  assert.equal(marks[1].start, src.indexOf('<p>', 3));
});

test('large document annotates quickly', () => {
  let src = '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>';
  for (let i = 0; i < 2600; i++) {
    src += '<section class="card"><h2>Title ' + i + '</h2><p>Lorem ipsum dolor sit amet.</p></section>';
  }
  src += '</body></html>';
  assert.ok(src.length > 200 * 1024, 'document is larger than 200KB');
  const started = performance.now();
  const { marks } = annotateHtml(src);
  const elapsed = performance.now() - started;
  assert.ok(marks.length >= 7800);
  assert.ok(elapsed < 500, 'annotation should stay under 500ms, got ' + elapsed.toFixed(1) + 'ms');
});

test('marks carry nesting depth', () => {
  const { marks } = annotateHtml('<div><p>hi</p></div>');
  const div = marks.find((m) => m.tag === 'div');
  const p = marks.find((m) => m.tag === 'p');
  assert.equal(div.depth, 0);
  assert.equal(p.depth, 1);
});

test('setTag renames open and close tags', () => {
  const src = '<h1 class="x">hello</h1>';
  const { byId } = annotateHtml(src);
  const mark = byId.get('e1');
  assert.equal(setTag(src, mark, 'h2'), '<h2 class="x">hello</h2>');
  assert.equal(setTag(src, mark, 'br'), null);
});

test('elementAtOffset picks the innermost element', () => {
  const src = '<div class="a"><p>hello</p></div>';
  const found = elementAtOffset(src, src.indexOf('hello') + 2);
  assert.ok(found);
  assert.equal(found.mark.tag, 'p');
  assert.equal(elementAtOffset(src, 0).mark.tag, 'div');
});

test('findStyleBlocks returns content offsets', () => {
  const html = '<head><style>.a{color:red}</style></head>';
  const blocks = findStyleBlocks(html);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].content, '.a{color:red}');
  assert.equal(html.slice(blocks[0].contentStart, blocks[0].contentEnd), '.a{color:red}');
});

test('findStyleLinks picks stylesheet links', () => {
  const links = findStyleLinks('<link rel="stylesheet" href="css/site.css"><link rel="icon" href="a.ico">');
  assert.deepEqual(links, [{ href: 'css/site.css' }]);
});

test('parseCss reads rules and declarations', () => {
  const css = '/* c */\n.foo { color: red; margin: 0 auto; }\n@media (max-width:600px){.bar{color:blue}}';
  const rules = parseCss(css);
  assert.equal(rules.length, 2);
  assert.equal(rules[0].selector, '.foo');
  assert.equal(rules[0].media, '');
  assert.deepEqual(rules[0].decls.map((d) => d.prop), ['color', 'margin']);
  assert.equal(rules[0].decls[1].value, '0 auto');
  assert.equal(rules[1].selector, '.bar');
  assert.equal(rules[1].media, '@media (max-width:600px)');
});

test('setCssDecl replaces value and appends new property', () => {
  const css = '.box {\n  color: red;\n}';
  let rules = parseCss(css);
  let next = setCssDecl(css, rules[0], 'color', 'blue');
  assert.equal(next, '.box {\n  color: blue;\n}');
  rules = parseCss(next);
  const added = setCssDecl(next, rules[0], 'background', '#fff');
  assert.match(added, /background: #fff;/);
  assert.match(added, /color: blue;/);
});

test('removeCssDecl removes only that declaration', () => {
  const css = '.box {\n  color: red;\n  font-size: 14px;\n}';
  const rules = parseCss(css);
  const next = removeCssDecl(css, rules[0], 'color');
  assert.equal(next, '.box {\n  font-size: 14px;\n}');
});

test('setCssDecl then removeCssDecl round-trips multi-line rule', () => {
  const css = '.box {\n    color: red;\n}';
  const added = setCssDecl(css, parseCss(css)[0], 'background', '#fff');
  const removed = removeCssDecl(added, parseCss(added)[0], 'background');
  assert.equal(removed, css);
});