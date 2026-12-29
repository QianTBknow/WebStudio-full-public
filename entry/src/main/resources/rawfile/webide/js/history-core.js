/**
 * 本地历史快照（纯函数，可在 Node 里直接测试）。
 *
 * 存在 localStorage['ws.history.v1.<projectId>']：
 * {
 *   v: 1,
 *   files: {
 *     'index.html': [ { t: 1766..., len: 1234, content: '……' } ]
 *   }
 * }
 *
 * - 每个文件最多 HISTORY_LIMIT_PER_FILE 条（默认 20），按时间从旧到新排；
 * - 单条内容超过 HISTORY_MAX_SNAPSHOT_CHARS 不记（超大文件跳过）；
 * - 整个项目的快照总字符数不超过 HISTORY_MAX_TOTAL_CHARS，超了从最旧的开始丢。
 */

export const HISTORY_VERSION = 1;
export const HISTORY_KEY_PREFIX = 'ws.history.v1.';
export const HISTORY_LIMIT_PER_FILE = 20;
export const HISTORY_MAX_SNAPSHOT_CHARS = 120000;
export const HISTORY_MAX_TOTAL_CHARS = 1500000;

export function historyKeyFor(projectId) {
  return HISTORY_KEY_PREFIX + projectId;
}

export function createHistory() {
  return { v: HISTORY_VERSION, files: {} };
}

/** 校验并清洗从 localStorage 读出来的对象；结构不对返回 null。 */
export function normalizeHistory(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== HISTORY_VERSION) {
    return null;
  }
  if (!raw.files || typeof raw.files !== 'object') {
    return null;
  }
  const files = {};
  for (const path of Object.keys(raw.files)) {
    const list = raw.files[path];
    if (!Array.isArray(list)) {
      continue;
    }
    const clean = [];
    for (const item of list) {
      if (item && typeof item === 'object' && typeof item.content === 'string' && typeof item.t === 'number') {
        clean.push({ t: item.t, len: item.content.length, content: item.content });
      }
    }
    if (clean.length > 0) {
      files[path] = clean;
    }
  }
  return { v: HISTORY_VERSION, files };
}

export function parseHistory(text) {
  if (typeof text !== 'string' || !text) {
    return null;
  }
  try {
    return normalizeHistory(JSON.parse(text));
  } catch (e) {
    return null;
  }
}

export function serializeHistory(history) {
  return JSON.stringify(history);
}

export function snapshotsFor(history, path) {
  if (!history || !history.files) {
    return [];
  }
  const list = history.files[path];
  return Array.isArray(list) ? list : [];
}

/**
 * 记一条快照。返回是否真的新增（与上一条内容相同 / 空参数 / 超大文件 → false）。
 */
export function recordSnapshot(history, path, content, time, limit) {
  if (!history || typeof path !== 'string' || !path || typeof content !== 'string') {
    return false;
  }
  if (content.length > HISTORY_MAX_SNAPSHOT_CHARS) {
    return false;
  }
  if (!history.files || typeof history.files !== 'object') {
    history.files = {};
  }
  const list = Array.isArray(history.files[path]) ? history.files[path] : [];
  const last = list[list.length - 1];
  if (last && last.content === content) {
    return false;
  }
  list.push({ t: typeof time === 'number' ? time : Date.now(), len: content.length, content });
  const max = typeof limit === 'number' && limit > 0 ? limit : HISTORY_LIMIT_PER_FILE;
  while (list.length > max) {
    list.shift();
  }
  history.files[path] = list;
  return true;
}

export function historyTotalChars(history) {
  let total = 0;
  if (!history || !history.files) {
    return 0;
  }
  for (const path of Object.keys(history.files)) {
    const list = history.files[path];
    if (Array.isArray(list)) {
      for (const item of list) {
        total += item.content.length;
      }
    }
  }
  return total;
}

/** 超过总字符预算时，从最旧的一条开始丢。 */
export function trimHistory(history, maxChars) {
  const budget = typeof maxChars === 'number' && maxChars > 0 ? maxChars : HISTORY_MAX_TOTAL_CHARS;
  while (historyTotalChars(history) > budget) {
    let oldestPath = null;
    let oldestIndex = -1;
    let oldestTime = Infinity;
    for (const path of Object.keys(history.files)) {
      const list = history.files[path];
      if (!Array.isArray(list)) {
        continue;
      }
      for (let i = 0; i < list.length; i++) {
        if (list[i].t < oldestTime) {
          oldestTime = list[i].t;
          oldestPath = path;
          oldestIndex = i;
        }
      }
    }
    if (!oldestPath) {
      break;
    }
    history.files[oldestPath].splice(oldestIndex, 1);
    if (history.files[oldestPath].length === 0) {
      delete history.files[oldestPath];
    }
  }
  return history;
}

export function formatSnapshotTime(ts) {
  const d = new Date(ts);
  const p2 = (n) => (n < 10 ? '0' + n : '' + n);
  return p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
}