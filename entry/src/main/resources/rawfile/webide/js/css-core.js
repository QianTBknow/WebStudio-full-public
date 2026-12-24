/**
 * CSS 设计器核心：纯函数。
 * - 从 HTML 中找 <style> 块和 <link rel=stylesheet> 引用
 * - 解析 CSS 规则与声明，记录源码偏移
 * - 设置/删除声明时只替换对应片段，不重排整个文件
 */

export function findStyleBlocks(html) {
  const blocks = [];
  const re = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const openEnd = m.index + m[0].indexOf('>') + 1;
    const content = m[1];
    blocks.push({
      start: m.index,
      contentStart: openEnd,
      contentEnd: openEnd + content.length,
      end: m.index + m[0].length,
      content: content
    });
  }
  return blocks;
}

export function findStyleLinks(html) {
  const links = [];
  const re = /<link\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const hrefMatch = tag.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!hrefMatch) {
      continue;
    }
    const href = hrefMatch[1] !== undefined ? hrefMatch[1] : (hrefMatch[2] !== undefined ? hrefMatch[2] : hrefMatch[3]);
    const relMatch = tag.match(/rel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rel = relMatch ? (relMatch[1] || relMatch[2] || relMatch[3] || '') : '';
    if (/stylesheet/i.test(rel) || /\.css($|[?#])/i.test(href)) {
      links.push({ href: href });
    }
  }
  return links;
}

function skipSpaceAndComments(css, i, limit) {
  while (i < limit) {
    const ch = css[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end < 0 || end + 2 > limit ? limit : end + 2;
      continue;
    }
    break;
  }
  return i;
}

function parseDecls(css, from, to) {
  const decls = [];
  let i = from;
  while (i < to) {
    i = skipSpaceAndComments(css, i, to);
    if (i >= to) {
      break;
    }
    if (css[i] === ';') {
      i += 1;
      continue;
    }
    const propStart = i;
    const colon = css.indexOf(':', i);
    if (colon < 0 || colon >= to) {
      break;
    }
    const brace = css.indexOf('{', i);
    if (brace >= 0 && brace < colon) {
      break;
    }
    const prop = css.slice(propStart, colon).trim();
    if (!prop || /\s/.test(prop)) {
      i = colon + 1;
      continue;
    }
    let semi = css.indexOf(';', colon + 1);
    if (semi < 0 || semi > to) {
      semi = to;
    }
    let valueEnd = semi;
    while (valueEnd > colon + 1 && /\s/.test(css[valueEnd - 1])) {
      valueEnd -= 1;
    }
    let valueStart = colon + 1;
    while (valueStart < valueEnd && /\s/.test(css[valueStart])) {
      valueStart += 1;
    }
    const value = css.slice(valueStart, valueEnd);
    decls.push({
      prop: prop,
      value: value,
      propStart: propStart,
      colon: colon,
      valueStart: valueStart,
      valueEnd: valueEnd,
      end: semi < to ? semi + 1 : semi
    });
    i = semi < to ? semi + 1 : to;
  }
  return decls;
}

export function parseCss(css) {
  const rules = [];
  parseCssRange(css, 0, css.length, '', rules);
  return rules;
}

function parseCssRange(css, from, to, media, out) {
  let i = from;
  while (i < to) {
    i = skipSpaceAndComments(css, i, to);
    if (i >= to) {
      break;
    }
    if (css[i] === '@' && css.slice(i, i + 8) === '@import ') {
      const semi = css.indexOf(';', i);
      i = semi < 0 || semi >= to ? to : semi + 1;
      continue;
    }
    const start = i;
    const brace = css.indexOf('{', i);
    if (brace < 0 || brace >= to) {
      break;
    }
    const semi = css.indexOf(';', i);
    if (semi >= 0 && semi < brace) {
      i = semi + 1;
      continue;
    }
    const selector = css.slice(start, brace).trim();
    let depth = 0;
    let close = -1;
    for (let j = brace; j < to; j += 1) {
      const ch = css[j];
      if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          close = j;
          break;
        }
      }
    }
    if (close < 0) {
      break;
    }
    const bodyStart = brace + 1;
    const bodyEnd = close;
    if (selector.startsWith('@') && css.slice(bodyStart, bodyEnd).indexOf('{') >= 0) {
      parseCssRange(css, bodyStart, bodyEnd, media ? media + ' ' + selector : selector, out);
    } else {
      out.push({
        selector: selector,
        media: media,
        start: start,
        openBrace: brace,
        bodyStart: bodyStart,
        bodyEnd: bodyEnd,
        closeBrace: close,
        decls: parseDecls(css, bodyStart, bodyEnd)
      });
    }
    i = close + 1;
  }
}

export function setCssDecl(css, rule, prop, value) {
  const cleanProp = String(prop || '').trim();
  const cleanValue = value === undefined || value === null ? '' : String(value).trim();
  if (!cleanProp) {
    return css;
  }
  if (cleanValue === '') {
    return removeCssDecl(css, rule, cleanProp);
  }
  const existing = (rule.decls || []).find((d) => d.prop.toLowerCase() === cleanProp.toLowerCase());
  if (existing) {
    return css.slice(0, existing.valueStart) + cleanValue + css.slice(existing.valueEnd);
  }
  const body = css.slice(rule.bodyStart, rule.bodyEnd);
  const trimmed = body.replace(/\s+$/, '');
  const needsSemi = trimmed.length > 0 && !trimmed.endsWith(';');
  let insertion;
  if (/[\r\n][ \t]*$/.test(body)) {
    insertion = (needsSemi ? ';' : '') + '  ' + cleanProp + ': ' + cleanValue + ';\n';
  } else if (trimmed.length === 0) {
    insertion = '\n  ' + cleanProp + ': ' + cleanValue + ';\n';
  } else {
    insertion = (needsSemi ? ';' : '') + '\n  ' + cleanProp + ': ' + cleanValue + ';\n';
  }
  return css.slice(0, rule.bodyEnd) + insertion + css.slice(rule.bodyEnd);
}

export function removeCssDecl(css, rule, prop) {
  const cleanProp = String(prop || '').trim().toLowerCase();
  const existing = (rule.decls || []).find((d) => d.prop.toLowerCase() === cleanProp);
  if (!existing) {
    return css;
  }
  let start = existing.propStart;
  while (start > rule.bodyStart && (css[start - 1] === ' ' || css[start - 1] === '\t')) {
    start -= 1;
  }
  let end = existing.end;
  if (css[end] === '\n') {
    end += 1;
  }
  return css.slice(0, start) + css.slice(end);
}
