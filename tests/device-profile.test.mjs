import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyDeviceProfile, chooseLayoutMode, supportsHalfFold } from '../entry/src/main/resources/rawfile/webide/js/device-profile.js';

function base(overrides) {
  return Object.assign({
    deviceType: 'phone',
    marketName: '',
    productModel: '',
    productModelAlias: '',
    foldable: false,
    foldStatus: 0,
    foldDisplayMode: 0,
    screenWidth: 1280,
    screenHeight: 2832,
    density: 3.5
  }, overrides || {});
}

test('正常手机走手机组', () => {
  const p = classifyDeviceProfile(base({ marketName: 'HUAWEI Mate 90 Pro' }));
  assert.equal(p.deviceKind, 'normal-phone');
  assert.equal(p.group, 'phone');
  assert.equal(p.deviceClass, 'normal-phone');
  assert.equal(p.foldable, false);
  assert.equal(p.inner, false);
});

test('阔折叠内屏走阔折叠内屏组', () => {
  const p = classifyDeviceProfile(base({
    marketName: 'HUAWEI Pura X Max',
    foldable: true,
    foldStatus: 1,
    foldDisplayMode: 1,
    screenWidth: 2120,
    screenHeight: 1320
  }));
  assert.equal(p.deviceKind, 'widefold');
  assert.equal(p.group, 'wide-inner');
  assert.equal(p.deviceClass, 'widefold-inner');
  assert.equal(p.foldable, true);
  assert.equal(p.inner, true);
});

test('阔折叠合上/外屏走手机组', () => {
  const p = classifyDeviceProfile(base({
    marketName: 'HUAWEI Pura X Max',
    foldable: true,
    foldStatus: 2,
    foldDisplayMode: 2,
    screenWidth: 1080,
    screenHeight: 2500
  }));
  assert.equal(p.deviceClass, 'foldable-outer');
  assert.equal(p.group, 'phone');
  assert.equal(p.inner, false);
});

test('阔折叠半折叠状态可被保留，供后续界面使用', () => {
  const p = classifyDeviceProfile(base({
    marketName: 'HUAWEI Pura X',
    foldable: true,
    foldStatus: 3,
    foldDisplayMode: 1
  }));
  assert.equal(p.deviceClass, 'widefold-inner');
  assert.equal(p.group, 'wide-inner');
  assert.equal(p.foldState, 'half');
  assert.equal(p.displayMode, 'full');
});

test('大折叠内屏走大折叠内屏组，外屏走手机组', () => {
  const inner = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate X6',
    foldable: true,
    foldStatus: 1,
    foldDisplayMode: 1,
    screenWidth: 2440,
    screenHeight: 2512
  }));
  assert.equal(inner.deviceKind, 'largefold');
  assert.equal(inner.group, 'large-inner');
  assert.equal(inner.deviceClass, 'largefold-inner');
  assert.equal(inner.inner, true);

  const outer = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate X6',
    foldable: true,
    foldStatus: 2,
    foldDisplayMode: 2
  }));
  assert.equal(outer.group, 'phone');
  assert.equal(outer.deviceClass, 'foldable-outer');
});

test('三折叠按机型归三折叠，展开走阔折叠内屏组', () => {
  const p = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate XT',
    foldable: true,
    foldStatus: 11,
    foldDisplayMode: 1,
    screenWidth: 3184,
    screenHeight: 2232
  }));
  assert.equal(p.deviceKind, 'trifold');
  assert.equal(p.group, 'wide-inner');
  assert.equal(p.deviceClass, 'trifold-inner');
  assert.equal(p.foldState, 'expanded-second-expanded');

  const folded = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate XT',
    foldable: true,
    foldStatus: 2,
    foldDisplayMode: 2
  }));
  assert.equal(folded.group, 'phone');
  assert.equal(folded.deviceClass, 'foldable-outer');
});

test('平板和 2in1 暂按阔折叠内屏组处理', () => {
  const tablet = classifyDeviceProfile(base({
    deviceType: 'tablet',
    marketName: 'HUAWEI MatePad Pro',
    screenWidth: 2560,
    screenHeight: 1600
  }));
  assert.equal(tablet.deviceKind, 'tablet');
  assert.equal(tablet.group, 'wide-inner');
  assert.equal(tablet.deviceClass, 'tablet');

  const pc2in1 = classifyDeviceProfile(base({
    deviceType: '2in1',
    marketName: 'HUAWEI MateBook E',
    screenWidth: 2560,
    screenHeight: 1600
  }));
  assert.equal(pc2in1.deviceKind, '2in1');
  assert.equal(pc2in1.group, 'wide-inner');
  assert.equal(pc2in1.deviceClass, '2in1');
});

test('小折叠保持手机布局', () => {
  const p = classifyDeviceProfile(base({
    marketName: 'HUAWEI Pocket 2',
    foldable: false,
    foldStatus: 1,
    foldDisplayMode: 2,
    screenWidth: 2690,
    screenHeight: 1136
  }));
  assert.equal(p.deviceKind, 'smallfold');
  assert.equal(p.group, 'phone');
  assert.equal(p.deviceClass, 'smallfold');
  assert.equal(p.foldable, true);
});

test('布局骨架：手机组横屏强制直板机横屏，宽内屏组强制阔折叠 DW', () => {
  const phoneShort = chooseLayoutMode(800, 366, 'phone');
  assert.equal(phoneShort.dw, true);
  assert.equal(phoneShort.land, true);
  assert.equal(phoneShort.phonePortrait, false);

  const phoneTallLandscape = chooseLayoutMode(800, 500, 'phone');
  assert.equal(phoneTallLandscape.dw, true);
  assert.equal(phoneTallLandscape.land, true);
  assert.equal(phoneTallLandscape.regularDw, false);

  const wideShort = chooseLayoutMode(800, 366, 'wide-inner');
  assert.equal(wideShort.dw, true);
  assert.equal(wideShort.land, false);
  assert.equal(wideShort.regularDw, true);

  const wideLandscape = chooseLayoutMode(800, 700, 'wide-inner');
  assert.equal(wideLandscape.regularDw, true);

  const widePortrait = chooseLayoutMode(700, 1000, 'wide-inner');
  assert.equal(widePortrait.dw, false);
  assert.equal(widePortrait.phonePortrait, true);

  const phonePortrait = chooseLayoutMode(430, 900, 'phone');
  assert.equal(phonePortrait.phonePortrait, true);

  const largePortrait = chooseLayoutMode(900, 1000, 'large-inner');
  assert.equal(largePortrait.phonePortrait, false);

  const unknownShort = chooseLayoutMode(800, 366, '');
  assert.equal(unknownShort.land, true);

  const largeSquare = chooseLayoutMode(900, 860, 'large-inner');
  assert.equal(largeSquare.landscape, false);
  assert.equal(largeSquare.dw, true);
  assert.equal(largeSquare.regularDw, true);

  const largeNarrow = chooseLayoutMode(500, 700, 'large-inner');
  assert.equal(largeNarrow.dw, false);
});

test('半折叠两端各留 10° 框量，接近展开的 170°~180° 不再判定', () => {
  const nearOpenByAngle = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate X6',
    foldable: true,
    foldStatus: 1,
    foldDisplayMode: 1,
    foldAngles: [178.8],
    screenWidth: 2440,
    screenHeight: 2512
  }));
  assert.equal(nearOpenByAngle.foldState, 'expanded');
  assert.equal(nearOpenByAngle.halfFold, false);

  const justInsideMargin = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate X6',
    foldable: true,
    foldStatus: 1,
    foldDisplayMode: 1,
    foldAngles: [169.9],
    screenWidth: 2440,
    screenHeight: 2512
  }));
  assert.equal(justInsideMargin.halfFold, true);

  const staleHalfStatusWithAngleOpen = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate X6',
    foldable: true,
    foldStatus: 3,
    foldDisplayMode: 1,
    foldAngles: [178.8],
    screenWidth: 2440,
    screenHeight: 2512
  }));
  assert.equal(staleHalfStatusWithAngleOpen.halfFold, false);

  const half = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate X6',
    foldable: true,
    foldStatus: 1,
    foldDisplayMode: 1,
    foldAngles: [90],
    screenWidth: 2440,
    screenHeight: 2512
  }));
  assert.equal(half.halfFold, true);

  const open = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate X6',
    foldable: true,
    foldStatus: 1,
    foldDisplayMode: 1,
    foldAngles: [180],
    screenWidth: 2440,
    screenHeight: 2512
  }));
  assert.equal(open.halfFold, false);

  const closed = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate X6',
    foldable: true,
    foldStatus: 2,
    foldDisplayMode: 2,
    foldAngles: [0],
    screenWidth: 1080,
    screenHeight: 2500
  }));
  assert.equal(closed.halfFold, false);

  const statusOnly = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate X6',
    foldable: true,
    foldStatus: 3,
    foldDisplayMode: 1,
    screenWidth: 2440,
    screenHeight: 2512
  }));
  assert.equal(statusOnly.halfFold, true);
});

test('半折叠悬停适用于大折叠内屏与阔折叠/平板/宽内屏', () => {
  assert.equal(supportsHalfFold('large-inner'), true);
  assert.equal(supportsHalfFold('wide-inner'), true);
  assert.equal(supportsHalfFold('phone'), false);
});

test('折痕方向按官方 creaseRect 的宽高判定（y 竖向 / x 横向）', () => {
  const vertical = classifyDeviceProfile(base({
    marketName: 'HUAWEI Pura X Max',
    foldable: true,
    foldStatus: 3,
    foldDisplayMode: 1,
    creaseWidth: 373,
    creaseHeight: 2424
  }));
  assert.equal(vertical.creaseAxis, 'y');

  const horizontal = classifyDeviceProfile(base({
    marketName: 'HUAWEI Pura X Max',
    foldable: true,
    foldStatus: 3,
    foldDisplayMode: 1,
    creaseWidth: 2424,
    creaseHeight: 373
  }));
  assert.equal(horizontal.creaseAxis, 'x');

  const unknown = classifyDeviceProfile(base({ marketName: 'HUAWEI Pura X Max', foldable: true }));
  assert.equal(unknown.creaseAxis, 'unknown');
});

test('实际转轴方向：阔折叠竖屏为 x，大折叠横屏为 x', () => {
  const wideLandscape = classifyDeviceProfile(base({
    marketName: 'HUAWEI Pura X Max',
    foldable: true,
    foldStatus: 3,
    foldDisplayMode: 1,
    screenWidth: 2584,
    screenHeight: 1828,
    creaseWidth: 1828,
    creaseHeight: 196,
    rotation: 3
  }));
  assert.equal(wideLandscape.group, 'wide-inner');
  assert.equal(wideLandscape.hingeAxis, 'y');

  const widePortrait = classifyDeviceProfile(base({
    marketName: 'HUAWEI Pura X Max',
    foldable: true,
    foldStatus: 3,
    foldDisplayMode: 1,
    screenWidth: 1828,
    screenHeight: 2584,
    creaseWidth: 1828,
    creaseHeight: 196,
    rotation: 0
  }));
  assert.equal(widePortrait.hingeAxis, 'x');

  const largeLandscape = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate X8',
    foldable: true,
    foldStatus: 3,
    foldDisplayMode: 1,
    screenWidth: 2424,
    screenHeight: 2340
  }));
  assert.equal(largeLandscape.group, 'large-inner');
  assert.equal(largeLandscape.hingeAxis, 'x');

  const largePortrait = classifyDeviceProfile(base({
    marketName: 'HUAWEI Mate X8',
    foldable: true,
    foldStatus: 3,
    foldDisplayMode: 1,
    screenWidth: 2340,
    screenHeight: 2424
  }));
  assert.equal(largePortrait.hingeAxis, 'y');
});

test('未知折叠屏按长宽比兜底', () => {
  const nearSquare = classifyDeviceProfile(base({
    marketName: 'Unknown Foldable',
    foldable: true,
    foldStatus: 1,
    foldDisplayMode: 1,
    screenWidth: 2000,
    screenHeight: 2000
  }));
  assert.equal(nearSquare.group, 'large-inner');
  assert.equal(nearSquare.deviceClass, 'unknown-fold-large');

  const wide = classifyDeviceProfile(base({
    marketName: 'Unknown Foldable',
    foldable: true,
    foldStatus: 1,
    foldDisplayMode: 1,
    screenWidth: 2000,
    screenHeight: 1200
  }));
  assert.equal(wide.group, 'wide-inner');
  assert.equal(wide.deviceClass, 'unknown-fold-wide');

  const tall = classifyDeviceProfile(base({
    marketName: 'Unknown Foldable',
    foldable: true,
    foldStatus: 1,
    foldDisplayMode: 1,
    screenWidth: 3000,
    screenHeight: 1280
  }));
  assert.equal(tall.group, 'phone');
  assert.equal(tall.deviceClass, 'foldable-outer');
});
