/**
 * 会话恢复 + 未保存草稿（纯函数，可在 Node 里直接测试）。
 *
 * 数据存在 localStorage['ws.session.v1']，结构：
 * {
 *   v: 1,
 *   projectId: 'p_xxx',
 *   openFiles: ['index.html', 'css/app.css'],
 *   activePath: 'index.html',
 *   drafts: { 'index.html': '……还没保存的编辑器内容……' }
 * }
 *
 * drafts 只在“已改动但还没成功保存”时存在；保存成功后马上清掉。
 */

export const SESSION_KEY = 'ws.session.v1';
export const SESSION_VERSION = 1;
export const DRAFT_MAX_CHARS = 512 * 1024;

export function createSession(projectId) {
  return {
    v: SESSION_VERSION,
    projectId: projectId || null,
    openFiles: [],
    activePath: null,
    drafts: {}
  };
}

/** 校验并清洗从 localStorage 读出来的对象；结构不对返回 null。 */
export function normalizeSession(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  if (raw.v !== SESSION_VERSION) {
    return null;
  }
  const projectId = typeof raw.projectId === 'string' && raw.projectId ? raw.projectId : null;
  if (!projectId) {
    return null;
  }
  const openFiles = [];
  if (Array.isArray(raw.openFiles)) {
    for (const path of raw.openFiles) {
      if (typeof path === 'string' && path && !openFiles.includes(path)) {
        openFiles.push(path);
      }
    }
  }
  const activePath = typeof raw.activePath === 'string' && openFiles.includes(raw.activePath)
    ? raw.activePath
    : (openFiles[0] || null);
  const drafts = {};
  if (raw.drafts && typeof raw.drafts === 'object') {
    for (const path of Object.keys(raw.drafts)) {
      const content = raw.drafts[path];
      if (typeof content === 'string' && content.length <= DRAFT_MAX_CHARS) {
        drafts[path] = content;
      }
    }
  }
  return { v: SESSION_VERSION, projectId, openFiles, activePath, drafts };
}

export function parseSession(text) {
  if (typeof text !== 'string' || !text) {
    return null;
  }
  try {
    return normalizeSession(JSON.parse(text));
  } catch (e) {
    return null;
  }
}

export function serializeSession(session) {
  return JSON.stringify(session);
}

/**
 * 按当前项目里真实存在的文件过滤恢复的标签页。
 * existingFiles: 文件路径数组（或 Set）。返回 { openFiles, activePath }。
 */
export function pickExistingOpenFiles(session, existingFiles) {
  const exists = existingFiles instanceof Set ? existingFiles : new Set(existingFiles || []);
  const source = session && Array.isArray(session.openFiles) ? session.openFiles : [];
  const openFiles = source.filter((path) => exists.has(path));
  const wanted = session ? session.activePath : null;
  const activePath = wanted && exists.has(wanted) ? wanted : (openFiles[0] || null);
  return { openFiles, activePath };
}

export function sessionDraftFor(session, path) {
  if (!session || !session.drafts || typeof path !== 'string') {
    return null;
  }
  const content = session.drafts[path];
  return typeof content === 'string' ? content : null;
}

/** 记一条草稿；超过单个草稿上限（超大文件）就不记，返回是否记下。 */
export function setSessionDraft(session, path, content) {
  if (!session || typeof path !== 'string' || !path || typeof content !== 'string') {
    return false;
  }
  if (!session.drafts || typeof session.drafts !== 'object') {
    session.drafts = {};
  }
  if (content.length > DRAFT_MAX_CHARS) {
    delete session.drafts[path];
    return false;
  }
  session.drafts[path] = content;
  return true;
}

export function clearSessionDraft(session, path) {
  if (session && session.drafts && typeof path === 'string') {
    delete session.drafts[path];
  }
}