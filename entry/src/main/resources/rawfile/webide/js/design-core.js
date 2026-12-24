/**
 * 设计视图核心：给 HTML 源码打上 data-ws-id 标记，并维护「元素 → 源码偏移」映射。
 * 纯函数、无 DOM 依赖，可直接在 Node 里做单元测试。
 */

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);

function findTagEnd(src, from) {
  let quote = '';
  for (let k = from; k < src.length; k++) {
    const c = src[k];
    if (quote) {
      if (c === quote) {
        quote = '';
      }
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === '>') {
      return k;
    }
  }
  return -1;
}

/**
 * 解析 HTML 源串，为每个元素注入 data-ws-id，并记录它在源码中的位置。
 * @returns {{html: string, marks: Array, byId: Map<string, object>}}
 */
export function annotateHtml(src) {
  const marks = [];
  const byId = new Map();
  const stack = [];
  let out = '';
  let i = 0;
  let seq = 0;

  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      out += src.slice(i);
      break;
    }
    out += src.slice(i, lt);

    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      const stop = end < 0 ? src.length : end + 3;
      out += src.slice(lt, stop);
      i = stop;
      continue;
    }

    if (src.startsWith('<!', lt) || src.startsWith('<?', lt)) {
      const end = src.indexOf('>', lt);
      const stop = end < 0 ? src.length : end + 1;
      out += src.slice(lt, stop);
      i = stop;
      continue;
    }

    const closeMatch = /^<\/([a-zA-Z][^\s>]*)\s*>/.exec(src.slice(lt, lt + 240));
    if (closeMatch) {
      const tag = closeMatch[1].toLowerCase();
      out += closeMatch[0];
      const stop = lt + closeMatch[0].length;
      i = stop;
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].tag === tag) {
          stack[s].closeStart = lt;
          stack[s].closeEnd = stop;
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const openMatch = /^<([a-zA-Z][^\s/>]*)/.exec(src.slice(lt, lt + 240));
    if (!openMatch) {
      out += '<';
      i = lt + 1;
      continue;
    }

    const tag = openMatch[1].toLowerCase();
    const tagEnd = findTagEnd(src, lt + 1 + openMatch[1].length);
    if (tagEnd < 0) {
      out += src.slice(lt);
      break;
    }

    const tagText = src.slice(lt, tagEnd + 1);
    const selfClose = /\/\s*>$/.test(tagText);
    seq += 1;
    const id = 'e' + seq;
    const mark = {
      id,
      tag,
      start: lt,
      tagEnd: tagEnd + 1,
      selfClose,
      closeStart: -1,
      closeEnd: -1,
      depth: stack.length
    };
    marks.push(mark);
    byId.set(id, mark);

    const nameEnd = 1 + openMatch[1].length;
    out += tagText.slice(0, nameEnd) + ' data-ws-id="' + id + '"' + tagText.slice(nameEnd);
    i = tagEnd + 1;

    if (RAW_TEXT_TAGS.has(tag) && !selfClose) {
      const re = new RegExp('</' + tag + '\\s*>', 'i');
      const rest = src.slice(i);
      const cm = re.exec(rest);
      if (cm) {
        out += src.slice(i, i + cm.index);
        i = i + cm.index;
      } else {
        out += src.slice(i);
        i = src.length;
      }
      continue;
    }

    if (!selfClose && !VOID_TAGS.has(tag)) {
      stack.push(mark);
    }
  }

  return { html: out, marks, byId };
}

export function offsetToPos(src, offset) {
  const limit = Math.max(0, Math.min(offset, src.length));
  let line = 0;
  let last = 0;
  for (let k = 0; k < limit; k++) {
    if (src[k] === '\n') {
      line += 1;
      last = k + 1;
    }
  }
  return { line, ch: limit - last };
}

export function posToLine(src, line, ch) {
  let idx = 0;
  let cur = 0;
  while (cur < line) {
    const next = src.indexOf('\n', idx);
    if (next < 0) {
      return src.length;
    }
    idx = next + 1;
    cur += 1;
  }
  return Math.min(idx + ch, src.length);
}

export function lineOf(src, offset) {
  return offsetToPos(src, offset).line;
}

function escapeReg(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** class 列表去除首尾空白并折叠连续空白，避免属性面板产生 "cls " 这类尾空格。 */
export function normalizeClassValue(value) {
  return String(value === undefined || value === null ? '' : value).trim().replace(/\s+/g, ' ');
}

export function getAttr(src, mark, name) {  const tagText = src.slice(mark.start, mark.tagEnd);
  const re = new RegExp('\\s' + escapeReg(name) + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
  const m = re.exec(tagText);
  if (!m) {
    return null;
  }
  if (m[2] !== undefined) {
    return m[2];
  }
  if (m[3] !== undefined) {
    return m[3];
  }
  return m[4] !== undefined ? m[4] : null;
}

export function setAttr(src, mark, name, value) {
  const tagText = src.slice(mark.start, mark.tagEnd);
  const re = new RegExp('(\\s' + escapeReg(name) + '\\s*=\\s*)("[^"]*"|\'[^\']*\'|[^\\s>]+)', 'i');
  const m = re.exec(tagText);
  let newTag;
  if (m) {
    newTag = tagText.slice(0, m.index) + m[1] + '"' + escapeAttr(value) + '"' + tagText.slice(m.index + m[0].length);
  } else {
    const selfClose = /\/\s*>$/.test(tagText);
    let insertAt;
    if (selfClose) {
      insertAt = tagText.lastIndexOf('/');
    } else {
      insertAt = tagText.length - 1;
    }
    if (insertAt < 0) {
      insertAt = tagText.length;
    }
    newTag = tagText.slice(0, insertAt) + ' ' + name + '="' + escapeAttr(value) + '"' + tagText.slice(insertAt);
  }
  return src.slice(0, mark.start) + newTag + src.slice(mark.tagEnd);
}

export function removeAttr(src, mark, name) {
  const tagText = src.slice(mark.start, mark.tagEnd);
  const re = new RegExp('\\s' + escapeReg(name) + '\\s*=\\s*("[^"]*"|\'[^\']*\'|[^\\s>]+)', 'i');
  const m = re.exec(tagText);
  if (!m) {
    return src;
  }
  const newTag = tagText.slice(0, m.index) + tagText.slice(m.index + m[0].length);
  return src.slice(0, mark.start) + newTag + src.slice(mark.tagEnd);
}

export function parseStyle(value) {
  const out = {};
  if (!value) {
    return out;
  }
  const parts = value.split(';');
  for (const part of parts) {
    const idx = part.indexOf(':');
    if (idx <= 0) {
      continue;
    }
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (key && val) {
      out[key] = val;
    }
  }
  return out;
}

export function getStyle(src, mark) {
  return parseStyle(getAttr(src, mark, 'style'));
}

export function setStyle(src, mark, props) {
  const merged = Object.assign({}, getStyle(src, mark), props);
  const keys = Object.keys(merged);
  if (keys.length === 0) {
    return removeAttr(src, mark, 'style');
  }
  const text = keys.map((k) => k + ': ' + merged[k]).join('; ');
  return setAttr(src, mark, 'style', text);
}

export function removeStyleProp(src, mark, prop) {
  const style = getStyle(src, mark);
  delete style[prop];
  const keys = Object.keys(style);
  if (keys.length === 0) {
    return removeAttr(src, mark, 'style');
  }
  return setAttr(src, mark, 'style', keys.map((k) => k + ': ' + style[k]).join('; '));
}

export function getText(src, mark) {
  if (mark.closeStart < 0) {
    return '';
  }
  const inner = src.slice(mark.tagEnd, mark.closeStart);
  return inner.replace(/<[^>]*>/g, '').trim();
}

export function hasChildTags(src, mark) {
  if (mark.closeStart < 0) {
    return false;
  }
  return src.slice(mark.tagEnd, mark.closeStart).indexOf('<') >= 0;
}

export function setText(src, mark, text) {
  if (mark.closeStart < 0) {
    return null;
  }
  const inner = src.slice(mark.tagEnd, mark.closeStart);
  if (inner.indexOf('<') >= 0) {
    return null;
  }
  return src.slice(0, mark.tagEnd) + escapeHtml(text) + src.slice(mark.closeStart);
}

/** 找出两段文本的最小差异区间，用于在编辑器里做局部替换（保留撤销历史）。 */
export function diffRange(oldText, newText) {
  let start = 0;
  const max = Math.min(oldText.length, newText.length);
  while (start < max && oldText[start] === newText[start]) {
    start += 1;
  }
  let endOld = oldText.length;
  let endNew = newText.length;
  while (endOld > start && endNew > start && oldText[endOld - 1] === newText[endNew - 1]) {
    endOld -= 1;
    endNew -= 1;
  }
  return {
    start,
    endOld,
    endNew,
    insert: newText.slice(start, endNew)
  };
}

/** 修改元素标签名（同时改开标签与闭标签），返回新源码；失败返回 null。 */
export function setTag(src, mark, newTag) {
  const lower = String(newTag || '').toLowerCase();
  if (!/^[a-z][a-z0-9-]*$/.test(lower) || VOID_TAGS.has(lower)) {
    return null;
  }
  const openText = src.slice(mark.start, mark.tagEnd);
  const om = /^<([a-zA-Z][^\s/>]*)/.exec(openText);
  if (!om) {
    return null;
  }
  const openNew = '<' + lower + openText.slice(1 + om[1].length);
  if (mark.closeStart < 0) {
    return src.slice(0, mark.start) + openNew + src.slice(mark.tagEnd);
  }
  const closeText = src.slice(mark.closeStart, mark.closeEnd);
  const cm = /^<\/([a-zA-Z][^\s>]*)/.exec(closeText);
  if (!cm) {
    return null;
  }
  const closeNew = '</' + lower + closeText.slice(2 + cm[1].length);
  return src.slice(0, mark.start) + openNew +
    src.slice(mark.tagEnd, mark.closeStart) + closeNew + src.slice(mark.closeEnd);
}

/** 返回包含源码偏移 offset 的最内层元素 mark（无则 null）。 */
export function elementAtOffset(src, offset) {
  const parsed = annotateHtml(src);
  let best = null;
  for (const mark of parsed.marks) {
    const end = mark.closeEnd > 0 ? mark.closeEnd : mark.tagEnd;
    if (mark.start <= offset && offset < end) {
      if (!best || (mark.depth || 0) >= (best.depth || 0)) {
        best = mark;
      }
    }
  }
  return best ? { mark: best, parsed } : null;
}