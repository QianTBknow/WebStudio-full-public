/**
 * 组件面板「拖放插入」纯函数：根据 design-core 的 mark（元素 ↔ 源码偏移）计算插入位置，
 * 并做基础的缩进/换行整理（局部格式化）。
 *
 * 规则：
 *  - 落点是容器元素（div/section/body…且成对闭合）→ 插到它的结束标签前（最后一个子元素）；
 *  - 落点是普通元素（h1/p/button…）或自闭合元素（img/input…）→ 插到元素后面，作为兄弟节点；
 *  - 多层缩进/空容器会整理成多行；同一行里的内联内容则直接插在结束标签前。
 */

export const CONTAINER_TAGS = new Set([
  'html', 'body', 'div', 'section', 'main', 'header', 'footer', 'nav', 'article', 'aside',
  'form', 'ul', 'ol', 'dl', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'figure',
  'blockquote', 'details', 'fieldset', 'address'
]);

function newlineOf(src) {
  return src.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
}

function normalizeFragment(fragment) {
  const lines = String(fragment).replace(/\r\n/g, '\n').split('\n');
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines.pop();
  }
  while (lines.length > 0 && lines[0].trim() === '') {
    lines.shift();
  }
  return lines;
}

function indentLines(lines, indent, nl) {
  return lines.map((line) => (line ? indent + line : line)).join(nl);
}

function planInside(src, mark, fragment) {
  const nl = newlineOf(src);
  const closeStart = mark.closeStart;
  const lineStart = src.lastIndexOf('\n', closeStart - 1) + 1;
  const before = src.slice(lineStart, closeStart);

  if (/^[ \t]*$/.test(before)) {
    // 结束标签独占一行：在它上面加新的一行（或多行），缩进比结束标签多一级
    const closeIndent = before;
    const childIndent = closeIndent + '  ';
    const block = indentLines(normalizeFragment(fragment), childIndent, nl);
    return { start: lineStart, end: closeStart, text: block + nl + closeIndent, mode: 'inside' };
  }

  const inner = src.slice(mark.tagEnd, closeStart);
  if (inner.trim() === '') {
    // <div></div> 这种同一行的空容器：展开成多行
    const openLineStart = src.lastIndexOf('\n', mark.start - 1) + 1;
    const openBefore = src.slice(openLineStart, mark.start);
    const openIndent = /^[ \t]*$/.test(openBefore) ? openBefore : '';
    const childIndent = openIndent + '  ';
    const block = indentLines(normalizeFragment(fragment), childIndent, nl);
    return { start: mark.tagEnd, end: closeStart, text: nl + block + nl + openIndent, mode: 'inside' };
  }

  // 同一行里已有内容：直接插到结束标签前（不再换行）
  return { start: closeStart, end: closeStart, text: fragment, mode: 'inside' };
}

function planAfter(src, mark, fragment) {
  const nl = newlineOf(src);
  const offset = mark.closeEnd > 0 ? mark.closeEnd : mark.tagEnd;
  const lineStart = src.lastIndexOf('\n', mark.start - 1) + 1;
  const before = src.slice(lineStart, mark.start);
  const indent = /^[ \t]*$/.test(before) ? before : '';
  const block = indentLines(normalizeFragment(fragment), indent, nl);
  return { start: offset, end: offset, text: nl + block, mode: 'after' };
}

/**
 * 计算插入计划。返回 { start, end, text, mode }：
 * 把 src.slice(start, end) 换成 text 就是插入后的新源码。
 */
export function planInsertion(src, mark, fragment) {
  if (typeof src !== 'string' || !mark || typeof fragment !== 'string' || fragment.trim() === '') {
    return null;
  }
  if (mark.closeStart >= 0 && CONTAINER_TAGS.has(String(mark.tag || '').toLowerCase())) {
    return planInside(src, mark, fragment);
  }
  if (mark.closeEnd > 0 || mark.tagEnd > 0) {
    return planAfter(src, mark, fragment);
  }
  return null;
}

export function applyInsertion(src, plan) {
  if (!plan) {
    return src;
  }
  return src.slice(0, plan.start) + plan.text + src.slice(plan.end);
}

/** 给用户看的落点描述，例如「放进 <div> 内」「插到 <h1> 后面」。 */
export function describeInsertion(plan, mark) {
  if (!plan || !mark) {
    return '';
  }
  if (plan.mode === 'inside') {
    return '放进 <' + mark.tag + '> 内';
  }
  return '插到 <' + mark.tag + '> 后面';
}