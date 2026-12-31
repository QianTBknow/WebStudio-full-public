/**
 * 可视化配色内核（纯 JS，可在浏览器与 Node 测试中复用）。
 * - 不依赖具体模板：从项目 CSS/HTML 里找最常出现的高饱和品牌色；
 * - 支持把某个颜色值整体替换成新颜色，保留 rgba 透明度；
 * - 所有操作只改本地文本，不访问网络。
 */
export const PALETTE_PRESETS = [
  { id: 'blue', name: '海蓝', color: '#2563EB' },
  { id: 'teal', name: '松石绿', color: '#0F766E' },
  { id: 'forest', name: '森林绿', color: '#2F6B4F' },
  { id: 'orange', name: '暖橙', color: '#EA580C' },
  { id: 'rose', name: '莓果红', color: '#E11D48' },
  { id: 'purple', name: '鸢尾紫', color: '#7C3AED' },
  { id: 'amber', name: '琥珀金', color: '#B45309' },
  { id: 'slate', name: '石墨蓝', color: '#334155' }
];

export function normalizeColor(value) {
  if (typeof value !== 'string') {
    return '';
  }
  const v = value.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(v);
  if (m) {
    return '#' + m[1].split('').map((c) => c + c).join('');
  }
  m = /^#([0-9a-f]{6})$/.exec(v);
  if (m) {
    return v;
  }
  m = /^rgba?\(\s*([0-9]+(?:\.[0-9]+)?)\s*,\s*([0-9]+(?:\.[0-9]+)?)\s*,\s*([0-9]+(?:\.[0-9]+)?)(?:\s*,\s*[^)]+)?\s*\)$/.exec(v);
  if (!m) {
    return '';
  }
  const vals = [m[1], m[2], m[3]].map((x) => Math.max(0, Math.min(255, Math.round(parseFloat(x)))));
  return '#' + vals.map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function hexToRgb(hex) {
  const h = normalizeColor(hex);
  if (!h) {
    return [0, 0, 0];
  }
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

function colorInfo(hex) {
  const [r, g, b] = hexToRgb(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const luminosity = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const saturation = max === 0 ? 0 : (max - min) / max;
  return { max, min, saturation, luminosity };
}

/**
 * 找出项目里最像“品牌主色”的颜色：
 * 只统计出现在 CSS / HTML 的 hex，#rrggbb 与 #rgb 都归一化；忽略黑白灰和极浅底色。
 */
export function findThemeColor(files) {
  // 优先识别设计令牌（CSS 变量），避免把深色背景/按钮文字误当成品牌强调色。
  const NAMED = [
    [/^accent$|^primary$|^brand$/, 20], [/^indigo$|^forest$|^lime$|^teal$/, 18],
    [/^orange$|^rose$|^purple$|^amber$|^gold$|^red$|^blue$|^green$/, 15]
  ];
  let namedBest = null;
  for (const file of files || []) {
    if (!file || typeof file.content !== 'string' || !/\.(css|scss|sass|less|html?|xhtml)$/i.test(file.path || '')) {
      continue;
    }
    const varRe = /--([a-zA-Z0-9-]+)\s*:\s*([^;{}]+);/g;
    let vm;
    while ((vm = varRe.exec(file.content)) !== null) {
      const hex = normalizeColor(vm[2].trim());
      if (!hex) {
        continue;
      }
      const info = colorInfo(hex);
      if (info.max < 48 || info.luminosity > 0.9 || info.luminosity < 0.035 || info.saturation < 0.25) {
        continue;
      }
      const name = vm[1].toLowerCase();
      if (/-deep$|-soft$|-muted$|-hover$|-light$|-weak$|-bg$|-surface$/.test(name)) {
        continue;
      }
      let priority = 0;
      for (const pair of NAMED) {
        if (pair[0].test(name)) {
          priority = pair[1];
          break;
        }
      }
      if (priority > 0 && (!namedBest || priority > namedBest.priority)) {
        namedBest = { color: hex, priority, count: 0 };
      }
    }
  }
  if (namedBest) {
    return { color: namedBest.color, count: namedBest.priority };
  }
  const counts = new Map();
  for (const file of files || []) {
    if (!file || typeof file.content !== 'string' || !/\.(css|scss|sass|less|html?|xhtml)$/i.test(file.path || '')) {
      continue;
    }
    const re = /#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})(?![0-9a-fA-F])/g;
    let m;
    while ((m = re.exec(file.content)) !== null) {
      const hex = normalizeColor('#' + m[1]);
      const info = colorInfo(hex);
      if (!hex || info.max < 48 || info.luminosity > 0.82 || info.luminosity < 0.035 || info.saturation < 0.25) {
        continue;
      }
      counts.set(hex, (counts.get(hex) || 0) + 1);
    }
  }
  let best = null;
  for (const [color, count] of counts.entries()) {
    const info = colorInfo(color);
    const score = count * (0.5 + info.saturation);
    if (!best || score > best.score) {
      best = { color, count, score };
    }
  }
  return best ? { color: best.color, count: best.count } : null;
}

const RGB_RE = /rgba?\(\s*([0-9]+(?:\.[0-9]+)?)\s*,\s*([0-9]+(?:\.[0-9]+)?)\s*,\s*([0-9]+(?:\.[0-9]+)?)(?:\s*,\s*([^)]+))?\s*\)/gi;

/** 在一个文本里替换精确匹配的颜色字面量（hex / rgb / rgba，保留透明度）。 */
export function replaceColorLiterals(content, oldColor, newColor) {
  if (typeof content !== 'string') {
    return content;
  }
  const from = normalizeColor(oldColor);
  const to = normalizeColor(newColor);
  if (!from || !to || from === to) {
    return content;
  }
  let out = content.replace(/#([0-9a-fA-F]{6})(?![0-9a-fA-F])/g, (whole, h) =>
    normalizeColor('#' + h) === from ? to : whole);
  out = out.replace(/(^|[^0-9a-fA-F])#([0-9a-fA-F]{3})(?![0-9a-fA-F])/g, (whole, prefix, h) =>
    normalizeColor('#' + h) === from ? prefix + to : whole);
  const [nr, ng, nb] = hexToRgb(to);
  out = out.replace(RGB_RE, (whole, r, g, b, alpha) => {
    const normalized = normalizeColor(`rgb(${r}, ${g}, ${b})`);
    if (normalized !== from) {
      return whole;
    }
    if (alpha !== undefined && alpha !== null) {
      return `rgba(${nr}, ${ng}, ${nb}, ${String(alpha).trim()})`;
    }
    return `rgb(${nr}, ${ng}, ${nb})`;
  });
  return out;
}

/** 对整个项目的文本做精确主色替换，返回变化的文件与替换次数。 */
export function replaceColorInFiles(files, oldColor, newColor) {
  const changes = [];
  let total = 0;
  for (const file of files || []) {
    if (!file || typeof file.content !== 'string') {
      continue;
    }
    const next = replaceColorLiterals(file.content, oldColor, newColor);
    if (next !== file.content) {
      changes.push({ path: file.path, before: file.content, after: next });
      total += countColorOccurrences(file.content, oldColor);
    }
  }
  return { changes, total };
}

function countColorOccurrences(content, color) {
  const target = normalizeColor(color);
  if (!target) {
    return 0;
  }
  let count = 0;
  content.replace(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})(?![0-9a-fA-F])/g, (whole, h) => {
    if (normalizeColor('#' + h) === target) {
      count++;
    }
    return whole;
  });
  content.replace(RGB_RE, (whole, r, g, b) => {
    if (normalizeColor(`rgb(${r}, ${g}, ${b})`) === target) {
      count++;
    }
    return whole;
  });
  return count;
}
