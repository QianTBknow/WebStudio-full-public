import { fileIo as fs } from '@kit.CoreFileKit';
import {
  SnapshotFile, SnapshotRecord, SnapshotSummary, SnapshotDiffResult, SnapshotDiffFile,
  SnapshotDiffLine, RestoreSummary, diffText, wholeFileLines, LineDiffResult
} from './SnapshotCore';

const SNAPSHOT_VERSION: number = 1;
const MAX_SNAPSHOTS_PER_PROJECT: number = 20;
const MAX_SINGLE_TEXT_BYTES: number = 1024 * 1024;
const MAX_TOTAL_TEXT_BYTES: number = 8 * 1024 * 1024;
const ALSO_TOO_LARGE: string = 'WS_SNAPSHOT_TOO_LARGE';

const SNAPSHOT_IGNORED_NAMES: string[] = [
  '.git', '.svn', '.hg', 'node_modules', 'oh_modules', '.hvigor', '.idea', '.cache',
  '.next', '.nuxt', 'coverage', '__MACOSX', '.DS_Store', 'dist', 'build'
];

const SNAPSHOT_TEXT_EXTENSIONS: string[] = [
  'html', 'htm', 'xhtml', 'css', 'scss', 'sass', 'less', 'txt', 'md', 'markdown',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'json', 'json5', 'jsonc',
  'xml', 'svg', 'vue', 'svelte', 'astro', 'yaml', 'yml', 'toml', 'ini', 'conf',
  'sh', 'bash', 'zsh', 'bat', 'cmd', 'ps1', 'py', 'java', 'kt', 'kts', 'c', 'h',
  'cc', 'cpp', 'cxx', 'hpp', 'cs', 'go', 'rs', 'php', 'rb', 'swift', 'sql',
  'graphql', 'gql', 'env', 'properties', 'gitignore', 'gitattributes', 'editorconfig'
];

const SNAPSHOT_TEXT_BASENAMES: string[] = [
  'readme', 'license', 'licence', 'notice', 'makefile', 'dockerfile', '.gitignore',
  '.gitattributes', '.editorconfig', '.env', '.env.local', '.npmrc', '.prettierrc'
];

class CollectState {
  files: SnapshotFile[] = [];
  skipped: number = 0;
  totalBytes: number = 0;
}

function contains(items: string[], target: string): boolean {
  for (const item of items) {
    if (item === target) {
      return true;
    }
  }
  return false;
}

function isSafeToken(value: string): boolean {
  if (value.length === 0 || value.length > 160) {
    return false;
  }
  for (let i = 0; i < value.length; i++) {
    const ch = value.charAt(i);
    const ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
      (ch >= '0' && ch <= '9') || ch === '-' || ch === '_';
    if (!ok) {
      return false;
    }
  }
  return true;
}

function isSnapshotTextFile(name: string): boolean {
  const lower = name.toLowerCase();
  if (contains(SNAPSHOT_TEXT_BASENAMES, lower)) {
    return true;
  }
  const dot = lower.lastIndexOf('.');
  if (dot <= 0 || dot === lower.length - 1) {
    return false;
  }
  return contains(SNAPSHOT_TEXT_EXTENSIONS, lower.substring(dot + 1));
}

/**
 * 原生项目快照库（纯 ArkTS，持久化在 filesDir/project-snapshots/<projectId>/）。
 *
 * - 只保存文本类项目文件，不处理 project.json，二进制/字体/图片等原样保留、不参与回滚。
 * - 快照包含文件全文，可离线差异对比与恢复；不会上传任何内容。
 * - 每个项目最多保留 20 个快照；删除项目时由 WebStudioService 调用 removeAll 清理。
 */
export class ProjectVault {
  private root: string;
  private resolveDir: (projectId: string) => string;

  constructor(root: string, resolveDir: (projectId: string) => string) {
    this.root = root;
    this.resolveDir = resolveDir;
  }

  private safeId(id: string): string {
    let out = '';
    for (let i = 0; i < id.length; i++) {
      const ch = id.charAt(i);
      const ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
        (ch >= '0' && ch <= '9') || ch === '-' || ch === '_';
      out += ok ? ch : '_';
    }
    return out.length > 0 ? out : 'project';
  }

  private snapshotDir(projectId: string): string {
    return this.root + '/' + this.safeId(projectId);
  }

  private ensureDir(path: string): void {
    if (path.length === 0) {
      return;
    }
    try {
      if (!fs.accessSync(path)) {
        fs.mkdirSync(path, true);
      }
    } catch (e) {
      if (!fs.accessSync(path)) {
        throw e as Error;
      }
    }
  }

  /** 原子写入文本；失败时清理临时文件并回退直接写入。 */
  private writeAtomic(path: string, content: string): void {
    const slash = path.lastIndexOf('/');
    const dirPart = slash >= 0 ? path.substring(0, slash + 1) : '';
    const baseName = slash >= 0 ? path.substring(slash + 1) : path;
    const tempPath = dirPart + '.ws-save-vault-' + Date.now().toString(36) +
      Math.floor(Math.random() * 1000000).toString(36) + '-' + baseName;
    try {
      const f = fs.openSync(tempPath, fs.OpenMode.WRITE_ONLY | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
      try {
        fs.writeSync(f.fd, content);
        try {
          fs.fsyncSync(f.fd);
        } catch (syncErr) {
          // 某些文件系统不支持 fsync，继续 rename。
        }
      } finally {
        fs.closeSync(f);
      }
      fs.renameSync(tempPath, path);
      return;
    } catch (e) {
      try {
        if (fs.accessSync(tempPath)) {
          fs.unlinkSync(tempPath);
        }
      } catch (cleanErr) {
        // ignore cleanup failure
      }
    }
    const fallback = fs.openSync(path, fs.OpenMode.WRITE_ONLY | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
    try {
      fs.writeSync(fallback.fd, content);
    } finally {
      fs.closeSync(fallback);
    }
  }

  private collect(projectId: string): CollectState {
    const dir = this.resolveDir(projectId);
    if (dir.length === 0) {
      throw new Error('项目目录不存在或尚未授权');
    }
    const state = new CollectState();
    this.walk(dir, '', state);
    return state;
  }

  private walk(dir: string, relBase: string, state: CollectState): void {
    let names: string[] = [];
    try {
      names = fs.listFileSync(dir);
    } catch (e) {
      return;
    }
    for (const name of names) {
      if (name.startsWith('.ws-save-') || contains(SNAPSHOT_IGNORED_NAMES, name)) {
        continue;
      }
      const full = dir + '/' + name;
      const rel = relBase.length === 0 ? name : relBase + '/' + name;
      try {
        const st = fs.statSync(full);
        if (st.isDirectory()) {
          this.walk(full, rel, state);
          continue;
        }
        // 快照只包含项目正文文本；project.json 由应用管理，不纳入快照以避免覆盖名称/入口。
        if (name === 'project.json' || !isSnapshotTextFile(name) || st.size > MAX_SINGLE_TEXT_BYTES) {
          state.skipped++;
          continue;
        }
        if (state.totalBytes + st.size > MAX_TOTAL_TEXT_BYTES) {
          throw new Error(ALSO_TOO_LARGE);
        }
        const content = fs.readTextSync(full);
        const file: SnapshotFile = { path: rel, content: content };
        state.files.push(file);
        state.totalBytes += st.size;
      } catch (e) {
        const err = e as Error;
        if (err.message === ALSO_TOO_LARGE) {
          throw new Error('项目文本内容超过 8MB，未创建快照。可先用 zip 导出做完整备份。');
        }
        state.skipped++;
      }
    }
  }

  private toSummary(record: SnapshotRecord): SnapshotSummary {
    const summary: SnapshotSummary = {
      id: record.id,
      createdAt: record.createdAt,
      note: record.note,
      fileCount: record.files.length,
      totalBytes: record.totalBytes,
      skipped: record.skipped
    };
    return summary;
  }

  private loadSnapshot(projectId: string, snapshotId: string): SnapshotRecord {
    if (!isSafeToken(snapshotId)) {
      throw new Error('快照编号无效');
    }
    const path = this.snapshotDir(projectId) + '/' + snapshotId + '.json';
    const text = fs.readTextSync(path);
    const record = JSON.parse(text) as SnapshotRecord;
    if (record.projectId !== projectId || record.id !== snapshotId || record.files === undefined) {
      throw new Error('快照数据不完整或不属于当前项目');
    }
    return record;
  }

  /** 按创建时间倒序列出项目快照摘要。 */
  list(projectId: string): SnapshotSummary[] {
    const out: SnapshotSummary[] = [];
    const dir = this.snapshotDir(projectId);
    try {
      if (!fs.accessSync(dir)) {
        return out;
      }
    } catch (e) {
      return out;
    }
    let names: string[] = [];
    try {
      names = fs.listFileSync(dir);
    } catch (e) {
      return out;
    }
    for (const name of names) {
      if (!name.endsWith('.json')) {
        continue;
      }
      try {
        const record = JSON.parse(fs.readTextSync(dir + '/' + name)) as SnapshotRecord;
        if (record.id !== undefined && record.files !== undefined) {
          out.push(this.toSummary(record));
        }
      } catch (e) {
        // 跳过损坏的快照文件
      }
    }
    out.sort((a: SnapshotSummary, b: SnapshotSummary) => b.createdAt - a.createdAt);
    return out;
  }

  create(projectId: string, projectName: string, note: string): SnapshotSummary {
    const state = this.collect(projectId);
    if (state.files.length === 0) {
      throw new Error('当前项目没有可保存的文本文件（二进制/依赖目录不会纳入快照）');
    }
    const now = Date.now();
    const id = 'v' + now.toString(36) + Math.floor(Math.random() * 1296).toString(36);
    const record: SnapshotRecord = {
      version: SNAPSHOT_VERSION,
      id: id,
      projectId: projectId,
      projectName: projectName,
      createdAt: now,
      note: note.trim(),
      files: state.files,
      skipped: state.skipped,
      totalBytes: state.totalBytes
    };
    const dir = this.snapshotDir(projectId);
    this.ensureDir(dir);
    this.writeAtomic(dir + '/' + id + '.json', JSON.stringify(record));
    this.prune(projectId);
    return this.toSummary(record);
  }

  private prune(projectId: string): void {
    const list = this.list(projectId);
    for (let i = MAX_SNAPSHOTS_PER_PROJECT; i < list.length; i++) {
      try {
        fs.unlinkSync(this.snapshotDir(projectId) + '/' + list[i].id + '.json');
      } catch (e) {
        // ignore prune failure
      }
    }
  }

  remove(projectId: string, snapshotId: string): void {
    if (!isSafeToken(snapshotId)) {
      throw new Error('快照编号无效');
    }
    const path = this.snapshotDir(projectId) + '/' + snapshotId + '.json';
    try {
      if (fs.accessSync(path)) {
        fs.unlinkSync(path);
      }
    } catch (e) {
      throw new Error('删除快照失败');
    }
  }

  private rmrf(path: string): void {
    try {
      if (!fs.accessSync(path)) {
        return;
      }
      const st = fs.statSync(path);
      if (st.isDirectory()) {
        for (const name of fs.listFileSync(path)) {
          this.rmrf(path + '/' + name);
        }
        fs.rmdirSync(path);
      } else {
        fs.unlinkSync(path);
      }
    } catch (e) {
      // ignore cleanup failure
    }
  }

  /** 删除项目 / 移除外部项目时清除其全部快照（隐私：不保留已删除项目的内容）。 */
  removeAll(projectId: string): void {
    this.rmrf(this.snapshotDir(projectId));
  }

  /** 对比指定快照与当前项目，返回变更文件、增删行数和原生生成的差异预览。 */
  diff(projectId: string, snapshotId: string): SnapshotDiffResult {
    const record = this.loadSnapshot(projectId, snapshotId);
    const current = this.collect(projectId);
    const currentByPath = new Map<string, SnapshotFile>();
    for (const file of current.files) {
      currentByPath.set(file.path, file);
    }
    const snapshotPaths = new Set<string>();
    const files: SnapshotDiffFile[] = [];
    let unchanged = 0;
    let addedCount = 0;
    let removedCount = 0;
    let modifiedCount = 0;
    let addedLines = 0;
    let removedLines = 0;

    for (const oldFile of record.files) {
      snapshotPaths.add(oldFile.path);
      const nowFile = currentByPath.get(oldFile.path);
      if (nowFile === undefined) {
        const contentDiff = wholeFileLines(oldFile.content, '-');
        const removedFile: SnapshotDiffFile = {
          path: oldFile.path, change: 'removed', added: 0, removed: contentDiff.removed,
          lines: contentDiff.lines, truncated: contentDiff.truncated
        };
        files.push(removedFile);
        removedCount++;
        removedLines += contentDiff.removed;
      } else if (nowFile.content !== oldFile.content) {
        const lineDiff: LineDiffResult = diffText(oldFile.content, nowFile.content);
        const modifiedFile: SnapshotDiffFile = {
          path: oldFile.path, change: 'modified', added: lineDiff.added, removed: lineDiff.removed,
          lines: lineDiff.lines, truncated: lineDiff.truncated
        };
        files.push(modifiedFile);
        modifiedCount++;
        addedLines += lineDiff.added;
        removedLines += lineDiff.removed;
      } else {
        unchanged++;
      }
    }
    for (const nowFile of current.files) {
      if (snapshotPaths.has(nowFile.path)) {
        continue;
      }
      const contentDiff = wholeFileLines(nowFile.content, '+');
      const addedFile: SnapshotDiffFile = {
        path: nowFile.path, change: 'added', added: contentDiff.added, removed: 0,
        lines: contentDiff.lines, truncated: contentDiff.truncated
      };
      files.push(addedFile);
      addedCount++;
      addedLines += contentDiff.added;
    }
    files.sort((a: SnapshotDiffFile, b: SnapshotDiffFile) => a.path.localeCompare(b.path));
    const result: SnapshotDiffResult = {
      snapshotId: snapshotId,
      createdAt: record.createdAt,
      note: record.note,
      unchanged: unchanged,
      addedCount: addedCount,
      removedCount: removedCount,
      modifiedCount: modifiedCount,
      skipped: current.skipped,
      addedLines: addedLines,
      removedLines: removedLines,
      files: files
    };
    return result;
  }

  private assertSafeRel(rel: string): void {
    if (rel.length === 0 || rel.startsWith('/') || rel.endsWith('/')) {
      throw new Error('快照文件路径无效');
    }
    for (const part of rel.split('/')) {
      if (part.length === 0 || part === '.' || part === '..') {
        throw new Error('快照文件路径无效');
      }
    }
  }

  /**
   * 恢复到某快照的文本状态：
   * - 写回快照中的所有文本文件
   * - 删除当前有、但快照中没有的文本文件
   * - 二进制 / 超大 / 忽略目录中的文件保持原样不动
   */
  restore(projectId: string, snapshotId: string): RestoreSummary {
    const record = this.loadSnapshot(projectId, snapshotId);
    const dir = this.resolveDir(projectId);
    if (dir.length === 0) {
      throw new Error('项目目录不存在或尚未授权');
    }
    const current = this.collect(projectId);
    const snapshotPaths = new Set<string>();
    let restored = 0;
    for (const file of record.files) {
      this.assertSafeRel(file.path);
      snapshotPaths.add(file.path);
      const full = dir + '/' + file.path;
      const slash = full.lastIndexOf('/');
      this.ensureDir(full.substring(0, slash));
      this.writeAtomic(full, file.content);
      restored++;
    }
    let removed = 0;
    for (const file of current.files) {
      if (snapshotPaths.has(file.path)) {
        continue;
      }
      const full = dir + '/' + file.path;
      try {
        if (fs.accessSync(full)) {
          fs.unlinkSync(full);
          removed++;
        }
      } catch (e) {
        // 单个文件清理失败不阻断其他恢复；最终数量按实际删除统计。
      }
    }
    const summary: RestoreSummary = {
      restoredFiles: restored,
      removedFiles: removed,
      skipped: current.skipped
    };
    return summary;
  }
}
