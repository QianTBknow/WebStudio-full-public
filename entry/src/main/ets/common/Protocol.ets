/**
 * 原生与 Web 内核之间的数据协议定义。
 * 所有跨端消息都是 JSON 字符串，方法名见 WebStudioService.dispatch。
 */

export class ApiResult {
  ok: boolean = true;
  data: Object | null = null;
  error: string = '';
}

export interface ProjectMeta {
  id: string;
  name: string;
  entry: string;
  createdAt: number;
  updatedAt: number;
  /** 是否是通过系统文件夹选择器打开的真实项目文件夹（不在应用沙箱内）。 */
  external?: boolean;
  /** 从原生模板中心创建时记录的模板 id（旧项目可缺省）。 */
  template?: string;
}

export interface FsEntry {
  path: string;
  name: string;
  isDir: boolean;
  size: number;
}

export interface AppInfo {
  filesDir: string;
  cacheDir: string;
  version: string;
  /** 当前设备是否支持系统文件夹选择器（FolderSelection 仅部分设备开放）。 */
  canPickFolder?: boolean;
}

/** 原生设备基础画像；机型/形态分类在 Web 侧按平台规则统一计算。 */
export class DeviceProfile {
  deviceType: string = '';
  marketName: string = '';
  productModel: string = '';
  productModelAlias: string = '';
  foldable: boolean = false;
  foldStatus: number = 0;
  foldDisplayMode: number = 0;
  foldAngles: number[] = [];
  screenWidth: number = 0;
  screenHeight: number = 0;
  creaseWidth: number = 0;
  creaseHeight: number = 0;
  rotation: number = 0;
  density: number = 0;
}

export interface AppSettingsInfo {
  workspaceUri: string;
  outputUri: string;
  workspacePath: string;
  outputPath: string;
  defaultWorkspacePath: string;
  defaultOutputPath: string;
}

export interface BridgeParams {
  projectId?: string;
  path?: string;
  content?: string;
  name?: string;
  entry?: string;
  template?: string;
  oldPath?: string;
  newPath?: string;
  recursive?: boolean;
  theme?: string;
  /** 原生模板中心保存快照时的备注。 */
  note?: string;
  /** 快照 id。 */
  snapshotId?: string;
  workspaceUri?: string;
  outputUri?: string;
  kind?: string;
  toOutput?: boolean;
  iconMode?: string;
}
