/**
 * 注释类型判断（纯函数，便于测试）：
 * - CSS 文件 / HTML 内 <style>：/* *\/ 块注释
 * - JS 文件 / HTML 内 <script>：/* *\/ 块注释（选中内容整体包裹）
 * - HTML 标签：<!-- --> 注释
 *
 * HTML 里的语法高亮模式始终是 htmlmixed，不能只看当前编辑器模式；
 * 这里按选区是否完整落在 <style>/<script> 内容范围内来判断。
 */

function insideEmbeddedContent(text, from, to, tag) {
  const lower = String(text || '').toLowerCase();
  const openRe = new RegExp('<' + tag + '\\b[^>]*>', 'ig');
  const closeRe = new RegExp('</' + tag + '\\s*>', 'ig');
  let lastOpenEnd = -1;
  let lastCloseStart = -1;
  let nextCloseStart = -1;
  let match;

  while ((match = openRe.exec(lower))) {
    const end = match.index + match[0].length;
    if (end <= from) {
      lastOpenEnd = end;
    } else {
      break;
    }
  }
  if (lastOpenEnd < 0) {
    return false;
  }

  while ((match = closeRe.exec(lower))) {
    const start = match.index;
    if (start <= from) {
      lastCloseStart = start;
    } else {
      nextCloseStart = start;
      break;
    }
  }
  if (lastCloseStart > lastOpenEnd) {
    return false;
  }
  if (nextCloseStart >= 0) {
    return to <= nextCloseStart;
  }
  return to <= lower.length;
}

export function commentKindFor(mode, text, from, to) {
  const m = String(mode || '').toLowerCase();
  const start = Math.max(0, Math.min(Number(from) || 0, String(text || '').length));
  const end = Math.max(start, Math.min(Number(to) || start, String(text || '').length));
  if (m === 'css' || (m.indexOf('css') >= 0 && m.indexOf('html') < 0)) {
    return 'css';
  }
  if (m === 'js' || m.indexOf('javascript') >= 0) {
    return 'js';
  }
  if (m === 'htmlmixed' || m === 'html' || m === 'xml') {
    if (insideEmbeddedContent(text, start, end, 'style')) {
      return 'css';
    }
    if (insideEmbeddedContent(text, start, end, 'script')) {
      return 'js';
    }
    return 'html';
  }
  if (insideEmbeddedContent(text, start, end, 'style')) {
    return 'css';
  }
  if (insideEmbeddedContent(text, start, end, 'script')) {
    return 'js';
  }
  return 'html';
}
