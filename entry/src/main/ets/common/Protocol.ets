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
}