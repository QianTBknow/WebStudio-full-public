/**
 * 离线双向同步的补丁内核：用 jsdiff 5.2.0（BSD-3-Clause）生成/应用 Git 兼容的统一 diff。
 * 不访问网络；桌面端可把导出的 .patch 用 `git apply` 应用到仓库，反向也可用 git diff 生成后粘贴/导入。
 */

function getDiff(options) {
  const diff = options && options.Diff ? options.Diff : globalThis.Diff;
  if (!diff || typeof diff.createTwoFilesPatch !== 'function' || typeof diff.applyPatch !== 'function') {
    throw new Error('补丁引擎 jsdiff 5.2.0 尚未加载');
  }
  return diff;
}

function toFileMap(files) {
  const map = new Map();
  if (Array.isArray(files)) {
    for (const item of files) {
      if (item && typeof item.path === 'string') {
        map.set(item.path, String(item.content === undefined || item.content === null ? '' : item.content));
      }
    }
  } else if (files && typeof files === 'object') {
    for (const key of Object.keys(files)) {
      map.set(key, String(files[key] === undefined || files[key] === null ? '' : files[key]));
    }
  }
  return map;
}

function cleanPatchPath(name) {
  let path = String(name || '');
  if (path === '/dev/null') {
    return '/dev/null';
  }
  path = path.replace(/\\/g, '/').replace(/^\.\//, '');
  if (path.startsWith('a/') || path.startsWith('b/')) {
    path = path.slice(2);
  }
  return path;
}

/** 生成项目级统一 diff；返回 { patch, changed: [{path,type}], skippedDeleted }。 */
export function createProjectPatch(baseFiles, currentFiles, options) {
  const opts = options || {};
  const diff = getDiff(opts);
  const base = toFileMap(baseFiles);
  const current = toFileMap(currentFiles);
  const paths = Array.from(new Set([...base.keys(), ...current.keys()])).sort();
  const pieces = [];
  const changed = [];
  const skippedDeleted = [];
  for (const path of paths) {
    const inBase = base.has(path);
    const inCurrent = current.has(path);
    const oldText = inBase ? base.get(path) : '';
    const newText = inCurrent ? current.get(path) : '';
    if (!inCurrent && oldText === '') {
      // 空文件被删除无法仅凭文本差异可靠识别，保留记录但不生成删除补丁。
      skippedDeleted.push(path);
      continue;
    }
    if (oldText === newText) {
      continue;
    }
    const oldName = inBase ? 'a/' + path : '/dev/null';
    const newName = inCurrent ? 'b/' + path : '/dev/null';
    pieces.push(diff.createTwoFilesPatch(oldName, newName, oldText, newText, '', '', { context: 3 }));
    changed.push({ path, type: !inBase ? 'added' : (!inCurrent ? 'deleted' : 'modified') });
  }
  return { patch: pieces.join(''), changed, skippedDeleted };
}

/** 应用统一 diff；返回 { files: [{path,content}], applied: [{path,type}], conflicts: [{path,reason}] }。 */
export function applyProjectPatch(files, patchText, options) {
  const opts = options || {};
  const diff = getDiff(opts);
  const source = String(patchText === undefined || patchText === null ? '' : patchText);
  if (source.trim().length === 0) {
    throw new Error('补丁内容为空');
  }
  let parsed;
  try {
    parsed = diff.parsePatch(source);
  } catch (e) {
    throw new Error('补丁格式无效：' + (e && e.message ? e.message : '无法解析'));
  }
  if (Array.isArray(parsed)) {
    parsed = parsed.filter((item) => item && Array.isArray(item.hunks) && item.hunks.length > 0);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('补丁格式无效：没有可应用的差异块');
  }
  const map = toFileMap(files);
  const applied = [];
  const conflicts = [];
  for (const item of parsed) {
    const freshName = cleanPatchPath(item.newFileName);
    const oldName = cleanPatchPath(item.oldFileName);
    const path = freshName === '/dev/null' ? oldName : freshName;
    if (!path || path === '/dev/null' || path.startsWith('/') || path.split('/').includes('..') || path.includes('\u0000')) {
      conflicts.push({ path: path || '(unknown)', reason: '补丁包含不安全的文件路径' });
      continue;
    }
    if (typeof opts.isAllowedPath === 'function' && !opts.isAllowedPath(path)) {
      conflicts.push({ path, reason: '不支持同步此文件类型（仅文本文件）' });
      continue;
    }
    const exists = map.has(path);
    const oldText = exists ? map.get(path) : '';
    if (freshName === '/dev/null') {
      // 删除标记：只有补丁对象明确指向 /dev/null 才允许删除，避免把清空内容误判为删除。
      if (!exists) {
        conflicts.push({ path, reason: '要删除的文件不存在' });
        continue;
      }
      map.delete(path);
      applied.push({ path, type: 'deleted' });
      continue;
    }
    let result;
    try {
      result = diff.applyPatch(oldText, item);
    } catch (e) {
      result = false;
    }
    if (result === false) {
      conflicts.push({ path, reason: '上下文不匹配：文件已被修改或补丁已应用' });
      continue;
    }
    map.set(path, result);
    applied.push({ path, type: exists ? 'modified' : 'added' });
  }
  const out = [];
  for (const path of Array.from(map.keys()).sort()) {
    out.push({ path, content: map.get(path) });
  }
  return { files: out, applied, conflicts };
}

export function isPatchText(text) {
  const s = String(text || '');
  return s.includes('--- ') && s.includes('+++ ') && s.includes('@@ ');
}
