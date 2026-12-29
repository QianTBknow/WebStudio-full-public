/**
 * 轻量基础语法检查（原创纯 JS、无第三方依赖）。
 * 目标：尽早发现明显的标签/花括号/注释/脚本语法错误，不替代完整的 HTML/CSS/JS Linter。
 */

function positionOf(text, offset) {
  const before = text.slice(0, offset);
  const lines = before.split('\n');
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function unclosedComment(text, openToken, closeToken) {
  const start = text.lastIndexOf(openToken);
  if (start >= 0 && text.indexOf(closeToken, start + openToken.length) < 0) {
    const pos = positionOf(text, start);
    return { line: pos.line, column: pos.column, severity: 'error', message: '注释没有闭合' };
  }
  return null;
}

function blankRange(text, start, end) {
  return text.slice(start, end).replace(/[^\n]/g, ' ');
}

function checkCss(text) {
  const out = [];
  const comment = unclosedComment(text, '/*', '*/');
  if (comment) {
    out.push(comment);
  }
  let src = text.replace(/\/\*[\s\S]*?\*\//g, (m) => blankRange(m, 0, m.length));
  src = src.replace(/(['"])(?:\\.|(?!\1)[^\\\r\n])*\1/g, (m) => blankRange(m, 0, m.length));
  const stack = [];
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') {
      stack.push(i);
    } else if (ch === '}') {
      if (stack.length === 0) {
        const pos = positionOf(text, i);
        out.push({ line: pos.line, column: pos.column, severity: 'error', message: '多余的右花括号 }' });
      } else {
        stack.pop();
      }
    }
  }
  for (const start of stack) {
    const pos = positionOf(text, start);
    out.push({ line: pos.line, column: pos.column, severity: 'error', message: '花括号 { 没有闭合' });
  }
  return out;
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr'
]);

function checkHtml(text) {
  const out = [];
  const comment = unclosedComment(text, '<!--', '-->');
  if (comment) {
    out.push(comment);
  }
  let src = text.replace(/<!--[\s\S]*?-->/g, (m) => blankRange(m, 0, m.length));
  // script/style 的内部内容不是 HTML 标签；保留换行以保证后面的行号不变。
  src = src.replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi,
    (m, open, tag, body, close) => open + blankRange(m, open.length, open.length + body.length) + close);
  const tagRe = /<(\/?)([a-zA-Z][\w:-]*)\b[^>]*?(\/?)>/g;
  const stack = [];
  let match;
  while ((match = tagRe.exec(src)) !== null) {
    const closing = match[1] === '/';
    const tag = match[2].toLowerCase();
    const selfClose = match[3] === '/';
    if (VOID_TAGS.has(tag) || selfClose) {
      continue;
    }
    if (!closing) {
      stack.push({ tag, index: match.index });
      continue;
    }
    if (stack.length === 0) {
      const pos = positionOf(text, match.index);
      out.push({ line: pos.line, column: pos.column, severity: 'error', message: '多余的结束标签 </' + tag + '>' });
    } else if (stack[stack.length - 1].tag !== tag) {
      const top = stack[stack.length - 1];
      const pos = positionOf(text, match.index);
      out.push({
        line: pos.line, column: pos.column, severity: 'error',
        message: '结束标签 </' + tag + '> 与最近的开始标签 <' + top.tag + '> 不匹配'
      });
      stack.pop();
    } else {
      stack.pop();
    }
  }
  for (const item of stack) {
    const pos = positionOf(text, item.index);
    out.push({ line: pos.line, column: pos.column, severity: 'error', message: '标签 <' + item.tag + '> 没有闭合' });
  }
  out.sort((a, b) => a.line - b.line || a.column - b.column);
  return out;
}

function checkJs(text) {
  // import/export、JSX、TypeScript 不属于普通脚本的 new Function 可验证范围；直接跳过避免误报。
  if (/^\s*(?:import|export)\b/m.test(text) || /\bawait\b/.test(text)) {
    return [];
  }
  try {
    // 仅编译不执行；new Function 在严格模式下检查语法。
    new Function('"use strict";\n' + text);
    return [];
  } catch (e) {
    return [{
      line: 1, column: 1, severity: 'error',
      message: 'JavaScript 语法错误：' + (e && e.message ? e.message : '无法解析')
    }];
  }
}

/** 按扩展名返回基础诊断；不支持的扩展名返回空数组。 */
export function checkSource(path, content) {
  const src = String(content === undefined || content === null ? '' : content);
  const lower = String(path || '').toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    return checkHtml(src);
  }
  if (lower.endsWith('.css')) {
    return checkCss(src);
  }
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return checkJs(src);
  }
  return [];
}
