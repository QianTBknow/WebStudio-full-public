/**
 * 设备形态分类（纯函数，方便单元测试）。
 *
 * 原则：
 * - 华为折叠屏按机型号归类；
 * - 非折叠屏使用系统 deviceType（phone / tablet / 2in1）；
 * - 未知折叠屏按屏幕长宽比兜底；
 * - UI 模式与具体设备解耦：这里只产出 group/class/fold 信息，布局仍由页面按窗口形状决定。
 * - halfFold 表示“已开始折叠但尚未完全闭合”，供大折叠悬停/半折叠界面使用。
 *
 * group:
 *   phone       正常手机、折叠屏外屏、小折叠
 *   wide-inner  阔折叠内屏、平板、2in1（暂按平板）、三折叠、接近 16:9~4:3 的未知折叠屏
 *   large-inner 接近方形的大折叠内屏（后续单独适配）
 */

const FOLD_STATE_NAMES = {
  0: 'unknown',
  1: 'expanded',
  2: 'folded',
  3: 'half',
  11: 'expanded-second-expanded',
  12: 'folded-second-expanded',
  13: 'half-second-expanded',
  21: 'expanded-second-half',
  22: 'folded-second-half',
  23: 'half-second-half'
};

const DISPLAY_MODE_NAMES = {
  0: 'unknown',
  1: 'full',
  2: 'main',
  3: 'sub',
  4: 'coordination'
};

function str(value) {
  return value === undefined || value === null ? '' : String(value);
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function deviceKind(raw, name) {
  // 华为折叠屏按机型归组；先匹配三折叠，避免 "Mate XT" 被 "Mate X" 吃掉。
  if (name.includes('mate xt')) {
    return 'trifold';
  }
  if (name.includes('pura x')) {
    return 'widefold';
  }
  if (name.includes('mate x')) {
    return 'largefold';
  }
  if (name.includes('pocket') || name.includes('flip')) {
    return 'smallfold';
  }
  if (raw.deviceType === 'tablet') {
    return 'tablet';
  }
  if (raw.deviceType === '2in1') {
    return '2in1';
  }
  if (raw.foldable) {
    return 'unknown-fold';
  }
  return 'normal-phone';
}

function foldStateName(status) {
  return FOLD_STATE_NAMES[status] || 'unknown';
}

function displayModeName(mode) {
  return DISPLAY_MODE_NAMES[mode] || 'unknown';
}

/**
 * 展开/内屏判断。优先使用系统 foldDisplayMode 和 foldStatus；
 * 都拿不到时用屏幕长宽比兜底（外屏/小折叠通常是竖长屏）。
 */
function isOuter(kind, foldStatus, foldDisplayMode, aspect) {
  if (kind === 'normal-phone' || kind === 'tablet' || kind === '2in1') {
    return false;
  }
  if (kind === 'smallfold') {
    return foldDisplayMode === 3;
  }
  if (kind === 'trifold') {
    return foldStatus === 2;
  }
  if (kind === 'widefold' || kind === 'largefold') {
    if (foldStatus === 2 || foldDisplayMode === 2 || foldDisplayMode === 3) {
      return true;
    }
    if (foldDisplayMode === 1 || foldDisplayMode === 4) {
      return false;
    }
    // 系统未报告折叠状态时，用屏幕形状兜底：细长屏更像外屏/手机屏。
    return aspect >= 1.8;
  }
  // 未知折叠屏主要看形状，其次看系统状态。
  return foldStatus === 2 || foldDisplayMode === 3 || aspect >= 1.8;
}

/**
 * 设备分组 + 当前窗口形状 -> 布局骨架。
 * phone 横屏强制走直板机横屏套；wide-inner 横屏强制走阔折叠内屏 DW；
 * large-inner 暂按原窗口阈值兜底，后续单独适配。
 */
/** 半折叠悬停方案适用的设备组：大折叠内屏 + 阔折叠/平板/三折叠等宽内屏。 */
export function supportsHalfFold(group) {
  return group === 'large-inner' || group === 'wide-inner';
}

export function chooseLayoutMode(width, height, group) {
  const landscape = width >= 600 && width > height * 1.05;
  let regularDw = landscape && height >= 420;
  let land = landscape && !regularDw;
  if (landscape) {
    if (group === 'wide-inner') {
      regularDw = true;
      land = false;
    } else if (group === 'phone') {
      regularDw = false;
      land = true;
    }
  }
  // 大折叠内屏接近方形，宽高比不会达到横屏阈值；这里先让它进入折叠屏内屏 DW 作为基线，
  // 后续再根据近方形比例单独调整。窄窗口仍保留响应式兜底。
  if (group === 'large-inner' && width >= 600) {
    regularDw = true;
    land = false;
  }
  return {
    landscape,
    regularDw,
    land,
    dw: regularDw || land,
    phonePortrait: !landscape && (group === 'phone' || group === 'wide-inner')
  };
}

export function classifyDeviceProfile(input) {
  const raw = (input && typeof input === 'object') ? input : {};
  const deviceType = str(raw.deviceType).toLowerCase();
  const marketName = str(raw.marketName);
  const productModel = str(raw.productModel);
  const productModelAlias = str(raw.productModelAlias);
  const name = (marketName + ' ' + productModelAlias + ' ' + productModel).toLowerCase();

  const foldStatus = num(raw.foldStatus);
  const foldDisplayMode = num(raw.foldDisplayMode);
  const foldAngles = Array.isArray(raw.foldAngles)
    ? raw.foldAngles.map((v) => num(v)).filter((v) => v > 0)
    : [];
  const foldName = foldStateName(foldStatus);
  // 折叠/展开两端各留 10° 框量，避免接近完全展开时因传感器读数 178~179° 卡在半折叠。
  const HALF_FOLD_MARGIN = 10;
  const halfByAngle = foldAngles.some((v) => v > HALF_FOLD_MARGIN && v < 180 - HALF_FOLD_MARGIN);
  // 有实时角度时以角度为准，避免系统 foldStatus 短暂滞后导致展开后一直不恢复；
  // 没有角度数据时才退回系统 half 状态。
  const halfFold = foldAngles.length > 0 ? halfByAngle : foldName.includes('half');
  const creaseWidth = num(raw.creaseWidth);
  const creaseHeight = num(raw.creaseHeight);
  // 折痕是屏幕坐标中的一条带状区域：宽>高 => 横向折痕（转轴沿 x）；高>宽 => 竖向折痕（转轴沿 y）。
  const creaseAxis = creaseWidth > 0 && creaseHeight > 0
    ? (creaseWidth >= creaseHeight ? 'x' : 'y')
    : 'unknown';
  const screenWidth = num(raw.screenWidth);
  const screenHeight = num(raw.screenHeight);
  const aspect = screenWidth > 0 && screenHeight > 0
    ? Math.max(screenWidth, screenHeight) / Math.min(screenWidth, screenHeight)
    : 1;
  const kind = deviceKind({ deviceType, foldable: !!raw.foldable }, name);
  const foldable = !!raw.foldable ||
    kind === 'trifold' || kind === 'widefold' || kind === 'largefold' ||
    kind === 'smallfold' || kind === 'unknown-fold';
  const outer = isOuter(kind, foldStatus, foldDisplayMode, aspect);

  let group = 'phone';
  let deviceClass = 'normal-phone';
  let inner = false;

  if (kind === 'tablet') {
    group = 'wide-inner';
    deviceClass = 'tablet';
  } else if (kind === '2in1') {
    group = 'wide-inner';
    deviceClass = '2in1';
  } else if (kind === 'normal-phone') {
    group = 'phone';
    deviceClass = 'normal-phone';
  } else if (kind === 'smallfold') {
    group = 'phone';
    deviceClass = 'smallfold';
    inner = !outer;
  } else if (kind === 'widefold') {
    if (outer) {
      group = 'phone';
      deviceClass = 'foldable-outer';
    } else {
      group = 'wide-inner';
      deviceClass = 'widefold-inner';
      inner = true;
    }
  } else if (kind === 'largefold') {
    if (outer) {
      group = 'phone';
      deviceClass = 'foldable-outer';
    } else {
      group = 'large-inner';
      deviceClass = 'largefold-inner';
      inner = true;
    }
  } else if (kind === 'trifold') {
    if (outer) {
      group = 'phone';
      deviceClass = 'foldable-outer';
    } else {
      group = 'wide-inner';
      deviceClass = 'trifold-inner';
      inner = true;
    }
  } else {
    // 未识别到机型的折叠屏：靠屏幕长宽比兜底。
    if (outer) {
      group = 'phone';
      deviceClass = 'foldable-outer';
    } else if (aspect >= 1.8) {
      group = 'phone';
      deviceClass = 'foldable-tall';
    } else if (aspect >= 1.25) {
      group = 'wide-inner';
      deviceClass = 'unknown-fold-wide';
      inner = true;
    } else {
      group = 'large-inner';
      deviceClass = 'unknown-fold-large';
      inner = true;
    }
  }

  let hingeAxis = creaseAxis;
  if (screenWidth > 0 && screenHeight > 0) {
    // Pura X Max 阔折叠的物理转轴在竖屏时沿 x（横折），横屏时沿 y。
    // Mate X 系大折叠的物理转轴在横屏时沿 x，竖屏时沿 y。
    // 这两类直接按当前屏幕方向判断，避免系统 creaseRect 在旋屏后仍返回自然方向坐标导致误判。
    if (group === 'wide-inner' && kind === 'widefold') {
      hingeAxis = screenWidth < screenHeight ? 'x' : 'y';
    } else if (group === 'large-inner') {
      hingeAxis = screenWidth >= screenHeight ? 'x' : 'y';
    }
  }

  return {
    ...raw,
    deviceType,
    marketName,
    productModel,
    productModelAlias,
    deviceKind: kind,
    kind,
    foldable,
    foldStatus,
    foldDisplayMode,
    foldAngles,
    halfFold,
    creaseWidth,
    creaseHeight,
    creaseAxis,
    hingeAxis,
    rotation: num(raw.rotation),
    foldState: foldName,
    displayMode: displayModeName(foldDisplayMode),
    inner,
    group,
    deviceClass,
    screenWidth,
    screenHeight,
    density: num(raw.density),
    aspectRatio: Number(aspect.toFixed(3))
  };
}
