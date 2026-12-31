/**
 * 导出前检查内核（纯 JS，无 DOM / 无网络）。
 * 目标：普通用户在导出前能看懂「哪里还没弄好」，而不是只拿到一个 zip。
 */
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;

function decodeEntities(text) {
  return String(text || '')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .trim();
}

function attrsOf(tag) {
  const attrs = {};
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  const body = tag.replace(/^<[a-zA-Z0-9-]+/, '').replace(/\/?>$/, '');
  while ((m = re.exec(body)) !== null) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : '')));
  }
  return attrs;
}

function normalizeRel(path) {
  const parts = String(path || '').replace(/\\/g, '/').split('/');
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') {
      continue;
    }
    if (part === '..') {
      out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join('/');
}

function dirOf(path) {
  const p = String(path || '');
  const slash = p.lastIndexOf('/');
  return slash >= 0 ? p.slice(0, slash) : '';
}

function isExternalUrl(ref) {
  return /^(?:https?:)?\/\//i.test(ref);
}

function isIgnoredRef(ref) {
  return !ref || ref.startsWith('#') || /^(data:|blob:|app:|mailto:|tel:|javascript:|sms:)/i.test(ref);
}

function resolveLocal(fromFile, ref) {
  let clean = String(ref || '').trim();
  const cut = clean.search(/[?#]/);
  if (cut >= 0) {
    clean = clean.slice(0, cut);
  }
  try {
    clean = decodeURIComponent(clean);
  } catch (e) {
    /* 保留原始路径 */
  }
  if (clean.startsWith('/')) {
    return normalizeRel(clean);
  }
  return normalizeRel((dirOf(fromFile) ? dirOf(fromFile) + '/' : '') + clean);
}

function cssUrls(content) {
  const list = [];
  const re = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)/gi;
  let m;
  while ((m = re.exec(content)) !== null) {
    list.push(m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[3]));
  }
  return list;
}

export function buildExportCheck(input) {
  const files = Array.isArray(input && input.files) ? input.files : [];
  const tree = Array.isArray(input && input.tree) ? input.tree : [];
  const entry = input && input.entry ? String(input.entry) : '';
  const htmlFiles = files.filter((f) => /\.(html?|xhtml)$/i.test(f.path || ''));
  const cssFiles = files.filter((f) => /\.(css|scss|sass|less)$/i.test(f.path || ''));
  const exists = new Set();
  for (const item of tree) {
    if (item && !item.isDir) {
      exists.add(normalizeRel(item.path));
    }
  }
  for (const file of files) {
    exists.add(normalizeRel(file.path));
  }

  const issues = [];
  const add = (level, title, detail, path) => issues.push({ level, title, detail, path: path || '' });
  let imageRefs = 0;
  let missingImages = 0;
  let missingAssets = 0;
  let externalRefs = 0;
  let emptyLinks = 0;
  let missingAlt = 0;
  let missingTargets = 0;
  let checkedTargets = 0;
  let missingTitles = 0;
  let missingViewport = 0;
  let defaultTitleCount = 0;

  if (htmlFiles.length === 0) {
    add('error', '没有 HTML 页面', '项目里没有找到可导出的 .html 页面。请先新建或导入一个 HTML 文件。');
  }
  if (entry && htmlFiles.length > 0 && !exists.has(normalizeRel(entry))) {
    add('error', '首页入口不存在', `project.json 指向的入口 ${entry} 在项目里不存在，请把它改名为现有页面或在项目中新建它。`);
  }
  if (files.length === 0) {
    add('error', '项目为空', '当前项目没有可读取的文本文件，请确认已打开正确项目。');
  }

  for (const file of htmlFiles) {
    const path = file.path;
    const html = file.content || '';
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    const titleText = title ? decodeEntities(title[1]) : '';
    if (!titleText) {
      missingTitles++;
    } else if (/^(无标题文档|未命名|untitled(?: document)?|document|new page|title)$/i.test(titleText)) {
      defaultTitleCount++;
      missingTitles++;
    }
    if (!/<meta\b[^>]*name\s*=\s*["']?viewport["']?/i.test(html)) {
      missingViewport++;
    }
    const ignoredBlocks = html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => (/\bsrc\s*=/.test(m) ? m.replace(/>[\s\S]*<\/script>/i, '></script>') : ' '))
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
    let m;
    const imgRe = /<img\b[^>]*>/gi;
    while ((m = imgRe.exec(ignoredBlocks)) !== null) {
      const attrs = attrsOf(m[0]);
      const src = (attrs.src || '').trim();
      if (!('alt' in attrs) || !String(attrs.alt || '').trim()) {
        missingAlt++;
      }
      if (!src || isIgnoredRef(src)) {
        continue;
      }
      imageRefs++;
      if (isExternalUrl(src)) {
        externalRefs++;
        add('warn', '外部图片离线无法显示', `${path} 的图片地址是外部链接。应用没有联网权限，导出后离线打开会看不到它，建议选择本地图片替换。`, path);
        continue;
      }
      const target = resolveLocal(path, src);
      if (!exists.has(target)) {
        missingImages++;
        add('error', '缺图片：' + target, `${path} 引用了 ${src}，但项目里找不到这个文件。可选中该图片，点「从设备选择图片替换」。`, path);
      }
    }
    const linkRe = /<(link|script)\b[^>]*>/gi;
    while ((m = linkRe.exec(ignoredBlocks)) !== null) {
      const attrs = attrsOf(m[0]);
      const ref = attrs.href || attrs.src || '';
      if (!ref || isIgnoredRef(ref)) {
        continue;
      }
      if (isExternalUrl(ref)) {
        externalRefs++;
        add('warn', '外部资源离线不可用', `${path} 引用了外部 ${m[1] === 'link' ? '样式' : '脚本'} ${ref}。应用没有联网权限，离线预览不会加载它。`, path);
        continue;
      }
      const target = resolveLocal(path, ref);
      if (target && !exists.has(target)) {
        missingAssets++;
        add('error', '缺少样式或脚本：' + target, `${path} 引用的 ${ref} 不存在，页面可能缺少样式或交互。请把文件放回项目，或修改引用路径。`, path);
      }
    }
    const anchorRe = /<a\b[^>]*>/gi;
    while ((m = anchorRe.exec(ignoredBlocks)) !== null) {
      const attrs = attrsOf(m[0]);
      const href = (attrs.href || '').trim();
      if (!href || href === '#') {
        emptyLinks++;
        continue;
      }
      if (isIgnoredRef(href)) {
        continue;
      }
      if (isExternalUrl(href)) {
        externalRefs++;
        continue;
      }
      checkedTargets++;
      const target = resolveLocal(path, href);
      if (target && !exists.has(target)) {
        missingTargets++;
        add('warn', '链接目标不存在：' + target, `${path} 中的链接指向 ${href}，项目里没有这个文件或页面。导出前请改好链接地址。`, path);
      }
    }
    const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
    while ((m = styleRe.exec(html)) !== null) {
      for (const ref of cssUrls(m[1])) {
        if (isIgnoredRef(ref) || /^data:/i.test(ref)) {
          continue;
        }
        if (isExternalUrl(ref)) {
          externalRefs++;
          add('warn', '外部资源离线不可用', `${path} 的样式引用了外部资源 ${ref}。`, path);
          continue;
        }
        const target = resolveLocal(path, ref);
        if (target && !exists.has(target)) {
          missingAssets++;
          add('error', '缺少样式引用的资源：' + target, `${path} 的 <style> 中引用了 ${ref}，但项目里没有这个文件。`, path);
        }
      }
    }
  }

  for (const file of cssFiles) {
    const path = file.path;
    const css = file.content || '';
    for (const ref of cssUrls(css)) {
      if (isIgnoredRef(ref) || /^data:/i.test(ref)) {
        continue;
      }
      if (isExternalUrl(ref)) {
        externalRefs++;
        add('warn', '外部资源离线不可用', `${path} 引用了外部资源 ${ref}。应用没有联网权限，离线预览不会加载它。`, path);
        continue;
      }
      const target = resolveLocal(path, ref);
      if (target && !exists.has(target)) {
        missingAssets++;
        add('error', '缺少样式引用的资源：' + target, `${path} 中引用了 ${ref}，但项目里没有这个文件。请把图片/字体放回项目，或换成本地已有素材。`, path);
      }
    }
    const importRe = /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^;)\s]+))/gi;
    let m;
    while ((m = importRe.exec(css)) !== null) {
      const ref = m[1] || m[2] || m[3] || '';
      if (!ref || isIgnoredRef(ref)) {
        continue;
      }
      if (isExternalUrl(ref)) {
        externalRefs++;
        add('warn', '外部样式无法离线加载', `${path} 通过 @import 引用了外部样式 ${ref}。`, path);
        continue;
      }
      const target = resolveLocal(path, ref);
      if (target && !exists.has(target)) {
        missingAssets++;
        add('error', '缺少 @import 样式：' + target, `${path} 引入了 ${ref}，但项目里没有这个文件。`, path);
      }
    }
  }

  if (missingTitles > 0 && htmlFiles.length > 0) {
    add('warn', '页面标题需要填写', `${missingTitles} 个 HTML 页面缺少有意义的 <title>（或仍是「无标题文档」）。标题会显示在浏览器标签上，也影响分享和搜索。`);
  }
  if (missingViewport > 0) {
    add('warn', '未设置手机适配', `${missingViewport} 个 HTML 页面缺少 viewport 设置，手机上预览可能显示得很小。建议在 <head> 加入 <meta name="viewport" content="width=device-width, initial-scale=1">。`);
  }
  if (emptyLinks > 0) {
    add('warn', '还有占位链接', `${emptyLinks} 个 <a> 链接的 href 是空的或 "#"，点击不会有实际效果。可选中链接，在属性面板填写真实地址。`);
  }
  if (missingAlt > 0) {
    add('warn', '图片缺少替代说明', `${missingAlt} 张图片没有填写 alt 文字。可以在属性面板补充图片说明，方便无障碍阅读。`);
  }
  if (externalRefs > 0) {
    add('warn', '使用了外部资源', `项目里有 ${externalRefs} 处外部地址（http/https）。本应用不申请联网权限，离线预览时这些资源不会加载；如需完整离线展示，请换成本地素材。`);
  }

  let totalBytes = 0;
  for (const item of tree) {
    if (item && !item.isDir) {
      totalBytes += Number(item.size) || 0;
    }
  }
  if (totalBytes === 0) {
    for (const file of files) {
      totalBytes += new TextEncoder().encode(file.content || '').length;
    }
  }
  if (totalBytes > 20 * 1024 * 1024) {
    add('warn', '项目总体积偏大', `当前项目约 ${(totalBytes / 1024 / 1024).toFixed(1)} MB，导出的 zip 和手机打开速度可能变慢。大图片可先压缩后再放入项目。`);
  }
  const entryFile = files.find((f) => normalizeRel(f.path) === normalizeRel(entry));
  if (entry && entryFile && entryFile.content && entryFile.content.length > 512 * 1024) {
    add('warn', '首页文件偏大', `入口页面 ${entry} 约 ${Math.round(entryFile.content.length / 1024)} KB，手机上编辑和预览会更慢。可把大段样式移到 CSS 文件，或精简内容。`);
  }

  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = issues.filter((i) => i.level === 'warn').length;
  return {
    ok: errors === 0,
    errors,
    warnings,
    issues,
    stats: {
      htmlCount: htmlFiles.length,
      cssCount: cssFiles.length,
      imageRefs,
      missingImages,
      missingAssets,
      missingTitles,
      missingViewport,
      missingAlt,
      emptyLinks,
      missingTargets,
      checkedTargets,
      externalRefs,
      totalBytes
    }
  };
}
