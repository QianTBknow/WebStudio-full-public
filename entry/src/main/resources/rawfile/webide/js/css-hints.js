/**
 * CSS 设计器的初学者提示工具：
 * - 常见长度属性提供单位下拉；
 * - 常见属性提供值示例和枚举候选；
 * - 单位切换只处理简单长度值，复杂 calc()/var() 不会被破坏。
 */

const LENGTH_UNITS = ['px', '%', 'em', 'rem', 'vw', 'vh'];
const FONT_UNITS = ['px', 'em', 'rem', '%', 'vw', 'vh'];
const BORDER_UNITS = ['px', 'em', 'rem'];
const RADIUS_UNITS = ['px', '%', 'em', 'rem'];

const LENGTH_PROPS = new Set([
  'width', 'height', 'min-width', 'max-width', 'min-height', 'max-height',
  'top', 'right', 'bottom', 'left',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'gap', 'row-gap', 'column-gap',
  'font-size', 'letter-spacing', 'word-spacing', 'text-indent',
  'border-width', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-radius', 'outline-width', 'outline-offset'
]);

const BORDER_WIDTH_PROPS = new Set([
  'border-width', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width'
]);

const EXAMPLES = {
  display: '如 flex / block / none',
  position: '如 relative / absolute / fixed',
  float: '如 left / right / none',
  clear: '如 both / left / none',
  width: '如 100px / 50% / auto',
  height: '如 100px / 50% / auto',
  'min-width': '如 320px / 50vw',
  'max-width': '如 1200px / 100%',
  'min-height': '如 200px / 50vh',
  'max-height': '如 800px / 80vh',
  margin: '如 8px 或 8px 16px',
  'margin-top': '如 8px / auto',
  'margin-right': '如 8px / auto',
  'margin-bottom': '如 8px / auto',
  'margin-left': '如 8px / auto',
  padding: '如 8px 或 8px 16px',
  'padding-top': '如 8px',
  'padding-right': '如 8px',
  'padding-bottom': '如 8px',
  'padding-left': '如 8px',
  'box-sizing': 'border-box 或 content-box',
  overflow: '如 hidden / auto / scroll',
  'overflow-x': '如 hidden / auto / scroll',
  'overflow-y': '如 hidden / auto / scroll',
  flex: '如 1 或 1 0 auto',
  'flex-direction': '如 row / column',
  'flex-wrap': '如 nowrap / wrap',
  'justify-content': '如 center / space-between',
  'align-items': '如 center / flex-start',
  'align-content': '如 center / space-between',
  'align-self': '如 center / stretch',
  gap: '如 8px 或 8px 16px',
  'row-gap': '如 8px',
  'column-gap': '如 8px',
  'grid-template-columns': '如 1fr 1fr / repeat(3, 1fr)',
  'grid-template-rows': '如 auto 1fr',
  order: '整数，如 1',
  'z-index': '整数，如 10',
  'vertical-align': '如 middle / top / baseline',
  visibility: 'visible 或 hidden',
  color: '如 #4c8dff / red / rgba(0,0,0,.8)',
  'font-family': '如 "HarmonyOS Sans SC", sans-serif',
  'font-size': '如 16px / 1.25rem',
  'font-weight': '如 normal / bold / 600',
  'font-style': 'normal / italic',
  'font-variant': 'normal / small-caps',
  'line-height': '如 1.5 或 24px',
  'text-align': 'left / center / right / justify',
  'text-decoration': 'none / underline / line-through',
  'text-transform': 'none / uppercase / lowercase',
  'text-indent': '如 2em / 24px',
  'letter-spacing': '如 1px / .05em',
  'word-spacing': '如 2px',
  'white-space': 'normal / nowrap / pre-wrap',
  direction: 'ltr 或 rtl',
  background: '如 #fff 或 #fff url(bg.png) no-repeat',
  'background-color': '如 #ffffff / transparent',
  'background-image': '如 url(bg.png)',
  'background-repeat': 'repeat / no-repeat / repeat-x',
  'background-position': '如 center / 50% 50%',
  'background-size': 'cover / contain / 100% auto',
  'background-attachment': 'scroll / fixed',
  border: '如 1px solid #cccccc',
  'border-width': '如 1px / 1px 2px',
  'border-style': 'solid / dashed / dotted / none',
  'border-color': '如 #cccccc / transparent',
  'border-top': '如 1px solid #cccccc',
  'border-right': '如 1px solid #cccccc',
  'border-bottom': '如 1px solid #cccccc',
  'border-left': '如 1px solid #cccccc',
  'border-radius': '如 8px / 50%',
  'border-collapse': 'collapse 或 separate',
  outline: '如 2px solid #4c8dff',
  'box-shadow': '如 0 2px 8px rgba(0,0,0,.25)',
  opacity: '0~1，如 0.8',
  cursor: '如 pointer / text / default',
  'list-style': '如 none / disc inside',
  'list-style-type': 'disc / circle / square / decimal / none',
  content: '如 "文本" 或 none',
  transform: '如 translateX(10px) / rotate(45deg)',
  'transform-origin': '如 center / 50% 50%',
  transition: '如 all .2s ease',
  animation: '如 fadeIn .3s ease',
  filter: '如 blur(2px) / brightness(1.1)',
  resize: 'none 或 both',
  quotes: '如 "「" "」"'
};

const ENUMS = {
  display: ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'none'],
  position: ['static', 'relative', 'absolute', 'fixed', 'sticky'],
  float: ['none', 'left', 'right'],
  clear: ['none', 'left', 'right', 'both'],
  'box-sizing': ['content-box', 'border-box'],
  overflow: ['visible', 'hidden', 'scroll', 'auto'],
  'overflow-x': ['visible', 'hidden', 'scroll', 'auto'],
  'overflow-y': ['visible', 'hidden', 'scroll', 'auto'],
  'flex-direction': ['row', 'row-reverse', 'column', 'column-reverse'],
  'flex-wrap': ['nowrap', 'wrap', 'wrap-reverse'],
  'justify-content': ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'],
  'align-items': ['stretch', 'flex-start', 'center', 'flex-end', 'baseline'],
  'align-content': ['stretch', 'flex-start', 'center', 'flex-end', 'space-between', 'space-around'],
  'align-self': ['auto', 'stretch', 'flex-start', 'center', 'flex-end', 'baseline'],
  'vertical-align': ['baseline', 'top', 'middle', 'bottom', 'text-top', 'text-bottom'],
  visibility: ['visible', 'hidden', 'collapse'],
  'font-weight': ['normal', 'bold', 'lighter', 'bolder', '400', '500', '600', '700'],
  'font-style': ['normal', 'italic', 'oblique'],
  'text-align': ['left', 'center', 'right', 'justify'],
  'text-decoration': ['none', 'underline', 'overline', 'line-through'],
  'text-transform': ['none', 'uppercase', 'lowercase', 'capitalize'],
  'white-space': ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line'],
  direction: ['ltr', 'rtl'],
  'background-repeat': ['repeat', 'no-repeat', 'repeat-x', 'repeat-y'],
  'background-size': ['auto', 'cover', 'contain'],
  'background-attachment': ['scroll', 'fixed'],
  'border-style': ['none', 'hidden', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge'],
  'border-top-style': ['none', 'solid', 'dashed', 'dotted', 'double'],
  'border-right-style': ['none', 'solid', 'dashed', 'dotted', 'double'],
  'border-bottom-style': ['none', 'solid', 'dashed', 'dotted', 'double'],
  'border-left-style': ['none', 'solid', 'dashed', 'dotted', 'double'],
  'border-collapse': ['collapse', 'separate'],
  cursor: ['default', 'pointer', 'text', 'move', 'not-allowed', 'grab', 'wait'],
  'list-style-type': ['disc', 'circle', 'square', 'decimal', 'lower-alpha', 'upper-alpha', 'none'],
  resize: ['none', 'both', 'horizontal', 'vertical']
};

function parseSimpleLengthTokens(value) {
  const raw = String(value === undefined || value === null ? '' : value).trim();
  if (!raw) {
    return null;
  }
  const tokens = raw.split(/\s+/);
  if (tokens.length === 0 || tokens.length > 4) {
    return null;
  }
  const parsed = [];
  for (const token of tokens) {
    const m = /^(-?(?:\d+\.?\d*|\.\d+))([a-z%]*)$/i.exec(token);
    if (!m) {
      return null;
    }
    parsed.push({ num: m[1], unit: m[2].toLowerCase() });
  }
  return parsed;
}

/** 该 CSS 属性适合显示哪些单位；无单位属性返回空数组。 */
export function cssUnitsFor(prop) {
  const key = String(prop || '').toLowerCase();
  if (!LENGTH_PROPS.has(key)) {
    return [];
  }
  if (BORDER_WIDTH_PROPS.has(key)) {
    return BORDER_UNITS.slice();
  }
  if (key === 'border-radius') {
    return RADIUS_UNITS.slice();
  }
  if (key === 'font-size') {
    return FONT_UNITS.slice();
  }
  return LENGTH_UNITS.slice();
}

/** 当前值能明确读出单位时返回单位，否则返回空字符串。 */
export function cssUnitOfValue(value) {
  const tokens = parseSimpleLengthTokens(value);
  if (!tokens) {
    return '';
  }
  const units = new Set(tokens.map((t) => t.unit));
  return units.size === 1 ? Array.from(units)[0] : '';
}

/** 把简单长度值的单位统一换成 unit；遇到 auto / calc() / 变量等复杂值原样保留。 */
export function applyCssUnit(value, unit) {
  const cleanUnit = String(unit || '').toLowerCase();
  const raw = String(value === undefined || value === null ? '' : value).trim();
  if (!cleanUnit) {
    return raw;
  }
  if (!raw) {
    return '0' + cleanUnit;
  }
  const tokens = parseSimpleLengthTokens(raw);
  if (!tokens) {
    return raw;
  }
  return tokens.map((t) => t.num + cleanUnit).join(' ');
}

export function cssExampleFor(prop) {
  return EXAMPLES[String(prop || '').toLowerCase()] || '';
}

export function cssValueSuggestions(prop) {
  const list = ENUMS[String(prop || '').toLowerCase()];
  return Array.isArray(list) ? list.slice() : [];
}
