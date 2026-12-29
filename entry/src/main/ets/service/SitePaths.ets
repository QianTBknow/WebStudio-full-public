import { common } from '@kit.AbilityKit';
import { fileIo as fs, Environment, fileUri } from '@kit.CoreFileKit';

/** 设置文件（workspaceUri / outputUri）。 */
export interface StoredSettingsRaw {
  workspaceUri?: string;
  outputUri?: string;
}

/** project.json 里用到的字段（轻量读取）。 */
export interface SiteMetaLite {
  id?: string;
  name?: string;
  entry?: string;
  createdAt?: number;
  updatedAt?: number;
}

/** 用户通过系统文件夹选择器授权的真实项目文件夹记录（应用不改动原文件夹里的 project.json）。 */
export interface ExternalProjectRecord {
  id: string;
  name: string;
  uri: string;
  entry: string;
  createdAt: number;
  updatedAt: number;
}

export function externalProjectsFileOf(ctx: common.UIAbilityContext): string {
  return ctx.filesDir + '/external-projects.json';
}

export function loadExternalProjects(ctx: common.UIAbilityContext): ExternalProjectRecord[] {
  try {
    const f = externalProjectsFileOf(ctx);
    if (fs.accessSync(f)) {
      const raw = JSON.parse(fs.readTextSync(f)) as ExternalProjectRecord[];
      if (raw !== undefined && raw !== null) {
        return raw;
      }
    }
  } catch (e) {
    // ignore broken registry
  }
  return [];
}

export function saveExternalProjects(ctx: common.UIAbilityContext, list: ExternalProjectRecord[]): void {
  const file = fs.openSync(externalProjectsFileOf(ctx),
    fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
  try {
    fs.writeSync(file.fd, JSON.stringify(list));
  } finally {
    fs.closeSync(file);
  }
}

export function findExternalProject(ctx: common.UIAbilityContext, id: string): ExternalProjectRecord | null {
  const list = loadExternalProjects(ctx);
  for (const item of list) {
    if (item.id === id) {
      return item;
    }
  }
  return null;
}

export function settingsFileOf(ctx: common.UIAbilityContext): string {
  return ctx.filesDir + '/settings.json';
}

export function loadStoredRaw(ctx: common.UIAbilityContext): StoredSettingsRaw {
  const out: StoredSettingsRaw = { workspaceUri: '', outputUri: '' };
  try {
    const f = settingsFileOf(ctx);
    if (fs.accessSync(f)) {
      const raw = JSON.parse(fs.readTextSync(f)) as StoredSettingsRaw;
      if (raw.workspaceUri !== undefined) {
        out.workspaceUri = raw.workspaceUri;
      }
      if (raw.outputUri !== undefined) {
        out.outputUri = raw.outputUri;
      }
    }
  } catch (e) {
    // ignore
  }
  return out;
}

/** 工作区根目录：设置里选了手机文件夹就用它（URI），否则用应用目录 files/workspace。 */
/** 预授权公共目录：优先「文档/垒页台」，其次「下载/垒页台」，都不行回退沙箱。 */
export function publicBaseDir(ctx: common.UIAbilityContext): string {
  return ctx.filesDir + '/workspace';
}

export function workspaceRootOf(ctx: common.UIAbilityContext): string {
  return publicBaseDir(ctx);
}

export function defaultOutputDirOf(ctx: common.UIAbilityContext): string {
  return ctx.filesDir + '/output';
}

export function outputRootOf(ctx: common.UIAbilityContext): string {
  // 成品目录可在设置里用系统文件夹选择器更改（FILE_ACCESS_PERSIST 持久化授权）。
  const raw = loadStoredRaw(ctx);
  if (raw.outputUri !== undefined && raw.outputUri.length > 0) {
    return raw.outputUri;
  }
  return defaultOutputDirOf(ctx);
}

/** 在工作区里按 project.id 找站点文件夹（含 project.json 的那一层）；找不到返回空串。 */
export function findSiteDir(ctx: common.UIAbilityContext, id: string): string {
  const external = findExternalProject(ctx, id);
  if (external !== null && external.uri.length > 0) {
    // listFileSync/statSync 等目录 API 需要文件路径，而不是 Picker 返回的 file://docs URI。
    let path = new fileUri.FileUri(external.uri).path;
    while (path.length > 1 && path.endsWith('/')) {
      path = path.substring(0, path.length - 1);
    }
    return path;
  }
  const root = workspaceRootOf(ctx);
  try {
    const names = fs.listFileSync(root);
    for (const name of names) {
      const dir = root + '/' + name;
      try {
        if (!fs.statSync(dir).isDirectory()) {
          continue;
        }
        const mf = dir + '/project.json';
        if (!fs.accessSync(mf)) {
          continue;
        }
        const meta = JSON.parse(fs.readTextSync(mf)) as SiteMetaLite;
        if (meta.id !== undefined && meta.id === id) {
          return dir;
        }
      } catch (e) {
        continue;
      }
    }
  } catch (e) {
    // ignore
  }
  return '';
}
