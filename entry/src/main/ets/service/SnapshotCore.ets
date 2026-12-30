/**
 * 离线项目版本快照的数据结构与纯 ArkTS 行级差异算法。
 * 不依赖 Web 内核或 jsdiff：原生版本面板与后续教学演示可直接复用。
 */
export interface SnapshotFile {
  path: string;
  content: string;
}

export interface SnapshotRecord {
  version: number;
  id: string;
  projectId: string;
  projectName: string;
  createdAt: number;
  note: string;
  files: SnapshotFile[];
  skipped: number;
  totalBytes: number;
}

export interface SnapshotSummary {
  id: string;
  createdAt: number;
  note: string;
  fileCount: number;
  totalBytes: number;
  skipped: number;
}

export interface SnapshotDiffLine {
  kind: string;
  text: string;
  oldNo: number;
  newNo: number;
}

export interface SnapshotDiffFile {
  path: string;
  change: string;
  added: number;
  removed: number;
  lines: SnapshotDiffLine[];
  truncated: boolean;
}

export interface SnapshotDiffResult {
  snapshotId: string;
  createdAt: number;
  note: string;
  unchanged: number;
  addedCount: number;
  removedCount: number;
  modifiedCount: number;
  skipped: number;
  addedLines: number;
  removedLines: number;
  /** 以文件修改时间倒序或路径排序后的变更列表；只含发生变更的文件。 */
  files: SnapshotDiffFile[];
}

export interface RestoreSummary {
  restoredFiles: number;
  removedFiles: number;
  skipped: number;
}

export interface LineDiffResult {
  added: number;
  removed: number;
  lines: SnapshotDiffLine[];
  truncated: boolean;
}

function pushLine(out: SnapshotDiffLine[], kind: string, text: string, oldNo: number,
  newNo: number): void {
  const line: SnapshotDiffLine = { kind: kind, text: text, oldNo: oldNo, newNo: newNo };
  out.push(line);
}

/** 按行切分；统一 CRLF，结尾换行不额外生成空行。 */
export function splitSourceLines(text: string): string[] {
  let s = text;
  while (s.includes('\r\n')) {
    s = s.replace('\r\n', '\n');
  }
  s = s.replace('\r', '\n');
  if (s.endsWith('\n')) {
    s = s.substring(0, s.length - 1);
  }
  if (s.length === 0) {
    return [];
  }
  return s.split('\n');
}

/**
 * 对两个文本做行级 LCS 差异：
 * - 返回完整新增/删除行数（只按行，不含字符级）
 * - lines 只保留变更行及前后 2 行上下文，超过 maxLines 时截断并置 truncated=true
 * - 超长文件（n*m > 2,500,000）退化为“公共前后缀 + 中间整块替换”，并明确标记近似
 */
export function diffText(oldText: string, newText: string, maxLines: number = 160): LineDiffResult {
  const a = splitSourceLines(oldText);
  const b = splitSourceLines(newText);
  const out: SnapshotDiffLine[] = [];
  if (oldText === newText) {
    const same: LineDiffResult = { added: 0, removed: 0, lines: out, truncated: false };
    return same;
  }
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) {
    // 只有换行符差异
    const onlyEol: LineDiffResult = { added: 0, removed: 0, lines: out, truncated: false };
    return onlyEol;
  }
  if (n * m <= 2500000) {
    const w = m + 1;
    const dp = new Int32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (a[i] === b[j]) {
          dp[i * w + j] = dp[(i + 1) * w + j + 1] + 1;
        } else {
          const down = dp[(i + 1) * w + j];
          const right = dp[i * w + j + 1];
          dp[i * w + j] = down >= right ? down : right;
        }
      }
    }
    // 回溯成操作序列（kind: ' ' | '-' | '+'）
    const kinds: string[] = [];
    const texts: string[] = [];
    const oldNos: number[] = [];
    const newNos: number[] = [];
    let i = 0;
    let j = 0;
    let added = 0;
    let removed = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        kinds.push(' ');
        texts.push(a[i]);
        oldNos.push(i + 1);
        newNos.push(j + 1);
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
        kinds.push('-');
        texts.push(a[i]);
        oldNos.push(i + 1);
        newNos.push(0);
        removed++;
        i++;
      } else {
        kinds.push('+');
        texts.push(b[j]);
        oldNos.push(0);
        newNos.push(j + 1);
        added++;
        j++;
      }
    }
    while (i < n) {
      kinds.push('-');
      texts.push(a[i]);
      oldNos.push(i + 1);
      newNos.push(0);
      removed++;
      i++;
    }
    while (j < m) {
      kinds.push('+');
      texts.push(b[j]);
      oldNos.push(0);
      newNos.push(j + 1);
      added++;
      j++;
    }
    const count = kinds.length;
    const include = new Uint8Array(count);
    for (let k = 0; k < count; k++) {
      if (kinds[k] !== ' ') {
        const from = k - 2 >= 0 ? k - 2 : 0;
        const to = k + 2 < count ? k + 2 : count - 1;
        for (let q = from; q <= to; q++) {
          include[q] = 1;
        }
      }
    }
    let truncated = false;
    let emitted = 0;
    let previousIncluded = -1;
    for (let k = 0; k < count; k++) {
      if (include[k] === 0) {
        continue;
      }
      if (previousIncluded >= 0 && k > previousIncluded + 1 && emitted + 1 < maxLines) {
        pushLine(out, '…', '', 0, 0);
        emitted++;
      }
      if (emitted >= maxLines) {
        truncated = true;
        break;
      }
      pushLine(out, kinds[k], texts[k], oldNos[k], newNos[k]);
      emitted++;
      previousIncluded = k;
    }
    const result: LineDiffResult = { added: added, removed: removed, lines: out, truncated: truncated };
    return result;
  }
  // 大文件近似：保留公共前后缀，中间按删除+新增展示。
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) {
    suffix++;
  }
  const removed = n - prefix - suffix;
  const added = m - prefix - suffix;
  for (let k = prefix - 2 >= 0 ? prefix - 2 : 0; k < prefix; k++) {
    if (out.length < maxLines) {
      pushLine(out, ' ', a[k], k + 1, k + 1);
    }
  }
  for (let k = prefix; k < n - suffix; k++) {
    if (out.length >= maxLines) {
      break;
    }
    pushLine(out, '-', a[k], k + 1, 0);
  }
  for (let k = prefix; k < m - suffix; k++) {
    if (out.length >= maxLines) {
      break;
    }
    pushLine(out, '+', b[k], 0, k + 1);
  }
  for (let k = n - suffix; k < n; k++) {
    if (out.length >= maxLines) {
      break;
    }
    pushLine(out, ' ', a[k], k + 1, m - suffix + (k - (n - suffix)) + 1);
  }
  const truncated = out.length >= maxLines && (removed + added > maxLines);
  const approx: LineDiffResult = { added: added, removed: removed, lines: out, truncated: truncated };
  return approx;
}

/** 整个文件新增/删除时的预览（最多 maxLines 行）。 */
export function wholeFileLines(text: string, kind: string, maxLines: number = 80): LineDiffResult {
  const lines = splitSourceLines(text);
  const out: SnapshotDiffLine[] = [];
  for (let i = 0; i < lines.length && i < maxLines; i++) {
    if (kind === '+') {
      pushLine(out, '+', lines[i], 0, i + 1);
    } else {
      pushLine(out, '-', lines[i], i + 1, 0);
    }
  }
  const n = lines.length;
  const result: LineDiffResult = {
    added: kind === '+' ? n : 0,
    removed: kind === '-' ? n : 0,
    lines: out,
    truncated: n > maxLines
  };
  return result;
}
