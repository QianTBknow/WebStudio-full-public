/**
 * 项目级搜索/替换的纯计算内核（无 DOM、无原生依赖）。
 * 逐行匹配：所有结果都带行号、列号与原始 UTF-16 偏移，方便 CodeMirror 定位。
 * 正则模式支持分组替换（$1 等）；普通模式按字面文本替换。
 */

export const PROJECT_SEARCH_MAX_FILE_BYTES = 512 * 1024;
export const PROJECT_SEARCH_MAX_FILES = 500;
export const PROJECT_SEARCH_MAX_TOTAL_CHARS = 8 * 1024 * 1024;
export const PROJECT_SEARCH_MAX_MATCHES = 500;
export const PROJECT_SEARCH_MAX_MATCHES_PER_FILE = 100;

const TEXT_EXTENSIONS = new Set([
  'html', 'htm', 'xhtml', 'css', 'scss', 'sass', 'less', 'txt', 'md', 'markdown',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'json', 'json5', 'jsonc',
  'xml', 'svg', 'vue', 'svelte', 'astro', 'yaml', 'yml', 'toml', 'ini', 'conf',
  'sh', 'bash', 'zsh', 'bat', 'cmd', 'ps1', 'py', 'java', 'kt', 'kts', 'c', 'h',
  'cc', 'cpp', 'cxx', 'hpp', 'cs', 'go', 'rs', 'php', 'rb', 'swift', 'sql',
  'graphql', 'gql', 'env', 'properties', 'gitignore', 'gitattributes', 'editorconfig'
]);
const TEXT_BASENAMES = new Set([
  'readme', 'license', 'licence', 'notice', 'makefile', 'dockerfile', '.gitignore',
  '.gitattributes', '.editorconfig', '.env', '.env.local', '.npmrc', '.prettierrc'
]);

/** 只把明确的文本类文件作为项目搜索候选，避免读取图片、字体、压缩包等二进制。 */
export function isSearchableProjectPath(path) {
  const p = String(path || '').replace(/\\/g, '/');
  if (!p || p === 'project.json' || p.endsWith('/project.json')) {
    return false;
  }
  const base = p.slice(p.lastIndexOf('/') + 1);
  const lower = base.toLowerCase();
  if (TEXT_BASENAMES.has(lower) || lower.startsWith('.env.')) {
    return true;
  }
  const dot = lower.lastIndexOf('.');
  if (dot <= 0) {
    return false;
  }
  return TEXT_EXTENSIONS.has(lower.slice(dot + 1));
}

/** 编译用户输入。空查询、非法正则、能匹配空字符串的模式都不允许执行。 */
export function compileSearchPattern(query, options) {
  const opts = options || {};
  if (typeof query !== 'string' || query.length === 0) {
    throw new Error('请输入要查找的内容');
  }
  const source = opts.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const flags = opts.caseSensitive ? 'g' : 'gi';
  let regex;
  try {
    regex = new RegExp(source, flags);
  } catch (e) {
    throw new Error('正则表达式无效：' + (e && e.message ? e.message : '语法错误'));
  }
  regex.lastIndex = 0;
  if (regex.test('')) {
    throw new Error('查找模式不能匹配空字符串，请让表达式至少包含一个字符');
  }
  regex.lastIndex = 0;
  return regex;
}

function makePreview(line, index, length) {
  const start = Math.max(0, index - 28);
  const end = Math.min(line.length, index + Math.max(length, 1) + 44);
  let text = line.slice(start, end).replace(/\t/g, ' ');
  if (start > 0) {
    text = '…' + text;
  }
  if (end < line.length) {
    text = text + '…';
  }
  return text;
}

/** 在单份文本中逐行查找，返回带全局偏移的结果。 */
export function searchText(text, regex, options) {
  const opts = options || {};
  const maxMatches = opts.maxMatches === undefined ? Infinity : opts.maxMatches;
  const out = [];
  const src = String(text === undefined || text === null ? '' : text);
  let lineStart = 0;
  let lineNo = 1;
  while (lineStart <= src.length) {
    let lineEnd = src.indexOf('\n', lineStart);
    if (lineEnd < 0) {
      lineEnd = src.length;
    }
    let line = src.slice(lineStart, lineEnd);
    if (line.endsWith('\r')) {
      line = line.slice(0, -1);
    }
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(line)) !== null) {
      const length = match[0].length;
      if (length === 0) {
        // compileSearchPattern 已拒绝匹配空串的模式；这里只做防御，避免死循环。
        break;
      }
      out.push({
        line: lineNo,
        column: match.index + 1,
        offset: lineStart + match.index,
        length,
        text: match[0],
        preview: makePreview(line, match.index, length)
      });
      if (out.length >= maxMatches) {
        return out;
      }
      if (regex.lastIndex === match.index) {
        regex.lastIndex++;
      }
      if (match.index + length >= line.length && regex.lastIndex >= line.length) {
        // 下一次 exec 仍会返回 null；保留循环结构即可。
      }
    }
    if (lineEnd === src.length) {
      break;
    }
    lineStart = lineEnd + 1;
    lineNo++;
  }
  return out;
}

/**
 * 在整个项目已读入的文本中搜索。
 * files: [{ path, content }]；返回 matches、扫描文件数、是否达到上限。
 */
export function searchProjectFiles(files, query, options) {
  const opts = options || {};
  const regex = compileSearchPattern(query, opts);
  const maxMatches = opts.maxMatches === undefined ? PROJECT_SEARCH_MAX_MATCHES : opts.maxMatches;
  const maxPerFile = opts.maxMatchesPerFile === undefined
    ? PROJECT_SEARCH_MAX_MATCHES_PER_FILE : opts.maxMatchesPerFile;
  const matches = [];
  let truncated = false;
  let scannedFiles = 0;
  for (const file of files || []) {
    if (!file || typeof file.path !== 'string') {
      continue;
    }
    scannedFiles++;
    const perFile = searchText(file.content, regex, { maxMatches: maxPerFile });
    for (const item of perFile) {
      matches.push({
        path: file.path,
        line: item.line,
        column: item.column,
        offset: item.offset,
        length: item.length,
        text: item.text,
        preview: item.preview
      });
      if (matches.length >= maxMatches) {
        truncated = true;
        break;
      }
    }
    if (truncated) {
      break;
    }
    if (perFile.length >= maxPerFile) {
      truncated = true;
      break;
    }
  }
  return { matches, scannedFiles, truncated };
}

/**
 * 在单份文本中替换所有匹配；保留原始换行（LF 或 CRLF）及无匹配内容。
 * options.regex=false 时，查询和替换都按字面文本处理（替换串里的 $ 不会被当作分组引用）。
 */
export function replaceInText(text, regex, replacement, options) {
  const opts = options || {};
  const src = String(text === undefined || text === null ? '' : text);
  const rawReplacement = replacement === undefined || replacement === null ? '' : String(replacement);
  const replacementArg = opts.regex ? rawReplacement : rawReplacement.replace(/\$/g, '$$$$');
  const flags = regex.flags.includes('g') ? regex.flags : regex.flags + 'g';
  const parts = src.split(/(\r?\n)/);
  let count = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i];
    if (!line) {
      continue;
    }
    const testRegex = new RegExp(regex.source, flags);
    const found = line.match(testRegex);
    if (!found || found.length === 0) {
      continue;
    }
    count += found.length;
    const replaceRegex = new RegExp(regex.source, flags);
    parts[i] = line.replace(replaceRegex, replacementArg);
  }
  return { content: parts.join(''), count };
}
