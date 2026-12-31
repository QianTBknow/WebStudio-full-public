import { getAttr, getStyle, getText, hasChildTags, normalizeClassValue } from './design-core.js';
import { PALETTE_PRESETS } from './palette-core.js';

const STYLE_FIELDS = [
  { key: 'font-size', label: '字号', placeholder: '16px' },
  { key: 'color', label: '文字颜色', color: true },
  { key: 'background-color', label: '背景颜色', color: true },
  { key: 'padding', label: '内边距', placeholder: '8px' },
  { key: 'margin', label: '外边距', placeholder: '8px' },
  { key: 'text-align', label: '文本对齐', select: ['left', 'center', 'right', 'justify'] },
  { key: 'border-radius', label: '圆角', placeholder: '8px' },
  { key: 'width', label: '宽度', placeholder: 'auto' },
  { key: 'height', label: '高度', placeholder: 'auto' }
];

const TEXT_SWATCHES = [
  { name: '深墨', color: '#111827' }, { name: '纯白', color: '#FFFFFF' },
  ...PALETTE_PRESETS.slice(0, 6)
];
const BG_SWATCHES = [
  { name: '浅雾', color: '#F8FAFC' }, { name: '墨黑', color: '#0B1120' },
  ...PALETTE_PRESETS.slice(0, 6)
];
const SPACING_SLIDERS = [
  { key: 'padding', label: '内边距', min: 0, max: 64, fallback: 16 },
  { key: 'margin', label: '外边距', min: 0, max: 64, fallback: 0 },
  { key: 'border-radius', label: '圆角', min: 0, max: 48, fallback: 8 },
  { key: 'gap', label: '元素间距 gap', min: 0, max: 40, fallback: 0 }
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function normColor(value) {
  if (!value) {
    return '';
  }
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) {
    return value;
  }
  const m = /rgba?\(([^)]+)\)/.exec(value);
  if (!m) {
    return '';
  }
  const parts = m[1].split(',').map((s) => parseFloat(s.trim()));
  if (parts.length < 3) {
    return '';
  }
  const hex = parts.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  return '#' + hex;
}

function pxNumber(value, fallback) {
  const m = /(-?\d+(?:\.\d+)?)/.exec(String(value || ''));
  return m ? Math.min(64, Math.max(0, parseFloat(m[1]))) : fallback;
}

function swatchRow(labelText, styleKey, swatches, onEdit, currentValue) {
  const row = el('div', 'prop-row');
  row.appendChild(el('label', null, labelText));
  const wrap = el('div', 'ws-swatches');
  const current = normColor(currentValue);
  for (const sw of swatches) {
    const b = el('button', 'ws-swatch');
    b.type = 'button';
    b.style.backgroundColor = sw.color;
    b.title = sw.name + ' ' + sw.color;
    b.setAttribute('aria-label', labelText + '：' + sw.name);
    if (current && current.toLowerCase() === sw.color.toLowerCase()) {
      b.classList.add('active');
    }
    b.addEventListener('click', () => onEdit({ type: 'style', key: styleKey, value: sw.color }));
    wrap.appendChild(b);
  }
  row.appendChild(wrap);
  return row;
}

/** 项目级主题色区：无论是否选中元素都显示，便于小白一进来就知道从哪里改。 */
function renderQuickHeader(container, themeContext, onEdit) {
  const ctx = themeContext || {};
  container.appendChild(el('div', 'prop-group-title quick-title', '简易编辑 · 不用写代码'));

  const undoRow = el('div', 'prop-row quick-undo');
  undoRow.appendChild(el('label', null, '改错了？'));
  const undo = el('button', 'ws-mini-action', '↶ 撤销');
  undo.type = 'button';
  undo.disabled = !ctx.canUndo;
  undo.title = ctx.canUndo ? ('撤销：' + (ctx.undoLabel || '上一步')) : '没有可撤销的可视化修改';
  undo.addEventListener('click', () => onEdit({ type: 'undoVisual' }));
  const redo = el('button', 'ws-mini-action', '↷ 重做');
  redo.type = 'button';
  redo.disabled = !ctx.canRedo;
  redo.title = ctx.canRedo ? ('重做：' + (ctx.redoLabel || '下一步')) : '没有可重做的修改';
  redo.addEventListener('click', () => onEdit({ type: 'redoVisual' }));
  undoRow.appendChild(undo);
  undoRow.appendChild(redo);
  container.appendChild(undoRow);

  const themeBox = el('div', 'quick-theme');
  const titleRow = el('div', 'quick-theme-head');
  titleRow.appendChild(el('span', null, '项目主色'));
  if (ctx.primary) {
    const chip = el('span', 'ws-current-color');
    const dot = el('i');
    dot.style.backgroundColor = ctx.primary;
    chip.appendChild(dot);
    chip.appendChild(document.createTextNode(ctx.primary));
    titleRow.appendChild(chip);
  } else {
    titleRow.appendChild(el('span', 'ws-muted-small', '未识别到可换的主色'));
  }
  themeBox.appendChild(titleRow);
  if (ctx.primary) {
    const row = el('div', 'ws-swatches');
    for (const p of PALETTE_PRESETS) {
      const b = el('button', 'ws-swatch ws-swatch-lg');
      b.type = 'button';
      b.style.backgroundColor = p.color;
      b.title = '整页换成：' + p.name + ' ' + p.color;
      b.setAttribute('aria-label', '整页换成' + p.name);
      if (p.color.toLowerCase() === ctx.primary.toLowerCase()) {
        b.classList.add('active');
      }
      b.addEventListener('click', () => onEdit({ type: 'themeColor', value: p.color }));
      row.appendChild(b);
    }
    themeBox.appendChild(row);
    themeBox.appendChild(el('div', 'ws-help-small', '点色块，整页用到这个主色的标题、按钮、边框会一起换；黑白灰不受影响。'));
  } else {
    themeBox.appendChild(el('div', 'ws-help-small', '页面没有明显的强调色。选中元素后，在下方「快速换色」里给文字或背景换颜色。'));
  }
  container.appendChild(themeBox);
  const divider = el('div', 'ws-divider');
  container.appendChild(divider);
}

export function renderPropsPanel(container, mark, source, element, onEdit, themeContext) {
  container.innerHTML = '';
  renderQuickHeader(container, themeContext, onEdit);
  if (!mark) {
    container.appendChild(el('div', 'empty-hint', '在设计模式下点选预览中的元素，这里会显示它的属性。双击预览里的文字也可以直接改字。'));
    return;
  }
  const inlineStyle = getStyle(source, mark);
  const computed = element ? window.getComputedStyle(element) : null;
  const canInlineText = !hasChildTags(source, mark) &&
    !/^(img|br|hr|input|textarea|select|option|meta|link|script|style|svg|canvas|video|audio|iframe)$/i.test(mark.tag);

  if (canInlineText) {
    const inlineBtn = el('button', 'prop-inline-btn', '✎ 直接在预览里改字');
    inlineBtn.type = 'button';
    inlineBtn.title = '进入预览里的文字编辑，改完按 Enter 或点别处保存';
    inlineBtn.addEventListener('click', () => onEdit({ type: 'inlineEdit' }));
    container.appendChild(inlineBtn);
  }

  container.appendChild(el('div', 'prop-group-title', '元素'));

  const FORMAT_TAGS = ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'span', 'section',
    'header', 'footer', 'main', 'nav', 'article', 'aside', 'ul', 'ol', 'li', 'a', 'button', 'form', 'label'];

  const formatRow = el('div', 'prop-row');
  formatRow.appendChild(el('label', null, '格式'));
  const formatSelect = el('select');
  formatSelect.style.flex = '1';
  const tags = FORMAT_TAGS.slice();
  if (tags.indexOf(mark.tag) < 0) {
    tags.unshift(mark.tag);
  }
  for (const t of tags) {
    const o = el('option', null, t);
    o.value = t;
    formatSelect.appendChild(o);
  }
  formatSelect.value = mark.tag;
  formatSelect.addEventListener('change', () => {
    if (formatSelect.value && formatSelect.value !== mark.tag) {
      onEdit({ type: 'tag', value: formatSelect.value });
    }
  });
  formatRow.appendChild(formatSelect);
  container.appendChild(formatRow);

  const tagRow = el('div', 'prop-row');
  tagRow.appendChild(el('label', null, '标签'));
  tagRow.appendChild(el('input', null, ''));
  const tagInput = tagRow.querySelector('input');
  tagInput.value = '<' + mark.tag + '>';
  tagInput.disabled = true;
  container.appendChild(tagRow);

  const idRow = el('div', 'prop-row');
  idRow.appendChild(el('label', null, 'id'));
  const idInput = el('input');
  idInput.type = 'text';
  idInput.value = getAttr(source, mark, 'id') || '';
  idInput.placeholder = '元素 id';
  idInput.addEventListener('change', () => onEdit({ type: 'attr', key: 'id', value: idInput.value }));
  idRow.appendChild(idInput);
  container.appendChild(idRow);

  const classRow = el('div', 'prop-row');
  classRow.appendChild(el('label', null, 'class'));
  const classInput = el('input');
  classInput.type = 'text';
  classInput.value = normalizeClassValue(getAttr(source, mark, 'class') || '');
  classInput.placeholder = 'class 列表';
  classInput.addEventListener('change', () => {
    const value = normalizeClassValue(classInput.value);
    classInput.value = value;
    onEdit({ type: 'attr', key: 'class', value });
  });
  classRow.appendChild(classInput);
  container.appendChild(classRow);

  const titleRow = el('div', 'prop-row');
  titleRow.appendChild(el('label', null, '标题 title'));
  const titleInput = el('input');
  titleInput.type = 'text';
  titleInput.value = getAttr(source, mark, 'title') || '';
  titleInput.placeholder = '提示文字';
  titleInput.addEventListener('change', () => onEdit({ type: 'attr', key: 'title', value: titleInput.value }));
  titleRow.appendChild(titleInput);
  container.appendChild(titleRow);

  if (mark.tag === 'a') {
    const row = el('div', 'prop-row');
    row.appendChild(el('label', null, '链接 href'));
    const input = el('input');
    input.type = 'text';
    input.value = getAttr(source, mark, 'href') || '';
    input.placeholder = 'https:// 或 page.html';
    input.addEventListener('change', () => onEdit({ type: 'attr', key: 'href', value: input.value }));
    row.appendChild(input);
    container.appendChild(row);

    const targetRow = el('div', 'prop-row');
    targetRow.appendChild(el('label', null, '目标 target'));
    const targetInput = el('input');
    targetInput.type = 'text';
    targetInput.value = getAttr(source, mark, 'target') || '';
    targetInput.placeholder = '_blank / _self';
    targetInput.addEventListener('change', () => onEdit({ type: 'attr', key: 'target', value: targetInput.value }));
    targetRow.appendChild(targetInput);
    container.appendChild(targetRow);
  }

  if (mark.tag === 'img') {
    const src = getAttr(source, mark, 'src') || '';
    if (src) {
      const preview = el('img', 'prop-img-thumb');
      preview.alt = '';
      preview.src = element && element.currentSrc ? element.currentSrc : src;
      container.appendChild(preview);
    }
    const pickRow = el('div', 'prop-pick-image');
    const pickBtn = el('button', 'prop-pick-btn', '📷 从设备选择图片替换');
    pickBtn.type = 'button';
    pickBtn.title = '选一张本地图片，自动复制到项目 assets 文件夹并替换当前图片';
    pickBtn.addEventListener('click', () => onEdit({ type: 'pickImage' }));
    pickRow.appendChild(pickBtn);
    container.appendChild(pickRow);

    const row = el('div', 'prop-row');
    row.appendChild(el('label', null, '图片 src'));
    const input = el('input');
    input.type = 'text';
    input.value = src;
    input.placeholder = 'assets/a.png';
    input.addEventListener('change', () => onEdit({ type: 'attr', key: 'src', value: input.value }));
    row.appendChild(input);
    container.appendChild(row);

    const altRow = el('div', 'prop-row');
    altRow.appendChild(el('label', null, '图片说明 alt'));
    const altInput = el('input');
    altInput.type = 'text';
    altInput.value = getAttr(source, mark, 'alt') || '';
    altInput.placeholder = '例如：团队合影';
    altInput.addEventListener('change', () => onEdit({ type: 'attr', key: 'alt', value: altInput.value }));
    altRow.appendChild(altInput);
    container.appendChild(altRow);
  }

  container.appendChild(el('div', 'prop-group-title', '文字'));
  const textRow = el('div', 'prop-row');
  textRow.appendChild(el('label', null, '内容'));
  const textInput = el('textarea');
  textInput.rows = 3;
  textInput.style.flex = '1';
  textInput.style.resize = 'vertical';
  if (hasChildTags(source, mark)) {
    textInput.value = '';
    textInput.placeholder = '这个容器里还有别的元素：请选中里面的文字或图片修改';
    textInput.disabled = true;
  } else {
    textInput.value = getText(source, mark);
    textInput.addEventListener('change', () => {
      onEdit({ type: 'text', key: 'text', value: textInput.value });
    });
  }
  textRow.appendChild(textInput);
  container.appendChild(textRow);

  const quickRow = el('div', 'prop-row');
  quickRow.appendChild(el('label', null, '快速'));
  const quickWrap = el('div');
  quickWrap.style.cssText = 'flex:1;display:flex;gap:4px;flex-wrap:wrap';
  const boldBtn = el('button', null, 'B');
  boldBtn.type = 'button';
  boldBtn.title = '加粗';
  boldBtn.style.fontWeight = '700';
  boldBtn.addEventListener('click', () => {
    const cur = (inlineStyle['font-weight'] || '').toLowerCase();
    onEdit({ type: 'style', key: 'font-weight', value: cur === 'bold' || cur === '700' ? 'normal' : 'bold' });
  });
  const italicBtn = el('button', null, 'I');
  italicBtn.type = 'button';
  italicBtn.title = '斜体';
  italicBtn.style.fontStyle = 'italic';
  italicBtn.addEventListener('click', () => {
    const cur = (inlineStyle['font-style'] || '').toLowerCase();
    onEdit({ type: 'style', key: 'font-style', value: cur === 'italic' ? 'normal' : 'italic' });
  });
  const alignBtn = el('button', null, '居中');
  alignBtn.type = 'button';
  alignBtn.title = '文本居中';
  alignBtn.addEventListener('click', () => {
    const cur = (inlineStyle['text-align'] || '').toLowerCase();
    onEdit({ type: 'style', key: 'text-align', value: cur === 'center' ? 'left' : 'center' });
  });
  quickWrap.appendChild(boldBtn);
  quickWrap.appendChild(italicBtn);
  quickWrap.appendChild(alignBtn);
  quickRow.appendChild(quickWrap);
  container.appendChild(quickRow);

  container.appendChild(el('div', 'prop-group-title', '换色'));
  container.appendChild(swatchRow('文字色', 'color', TEXT_SWATCHES, onEdit,
    inlineStyle['color'] || (computed ? computed.getPropertyValue('color') : '')));
  container.appendChild(swatchRow('背景色', 'background-color', BG_SWATCHES, onEdit,
    inlineStyle['background-color'] || (computed ? computed.getPropertyValue('background-color') : '')));

  container.appendChild(el('div', 'prop-group-title', '布局与间距'));
  const spacingWrap = el('div', 'ws-sliders');
  for (const sp of SPACING_SLIDERS) {
    const currentValue = inlineStyle[sp.key] || (computed ? computed.getPropertyValue(sp.key) : '') || '';
    const row = el('div', 'ws-slider-row');
    const label = el('label', null, sp.label);
    const range = el('input', 'ws-range');
    range.type = 'range';
    range.min = String(sp.min);
    range.max = String(sp.max);
    range.step = '1';
    range.value = String(pxNumber(currentValue, sp.fallback));
    const output = el('output', 'ws-slider-value', range.value + 'px');
    range.addEventListener('input', () => {
      output.textContent = range.value + 'px';
    });
    range.addEventListener('change', () => {
      onEdit({ type: 'style', key: sp.key, value: range.value + 'px' });
    });
    row.appendChild(label);
    row.appendChild(range);
    row.appendChild(output);
    spacingWrap.appendChild(row);
  }
  container.appendChild(spacingWrap);

  container.appendChild(el('div', 'prop-group-title', '样式'));
  for (const field of STYLE_FIELDS) {
    const row = el('div', 'prop-row');
    row.appendChild(el('label', null, field.label));
    const currentValue = inlineStyle[field.key] || (computed ? computed.getPropertyValue(field.key) : '') || '';

    if (field.select) {
      const select = el('select');
      select.style.flex = '1';
      const empty = el('option', null, '默认');
      empty.value = '';
      select.appendChild(empty);
      for (const opt of field.select) {
        const o = el('option', null, opt);
        o.value = opt;
        select.appendChild(o);
      }
      select.value = field.select.indexOf(currentValue) >= 0 ? currentValue : '';
      select.addEventListener('change', () => {
        onEdit({ type: 'style', key: field.key, value: select.value });
      });
      row.appendChild(select);
      container.appendChild(row);
      continue;
    }

    const input = el('input');
    input.type = 'text';
    input.value = currentValue;
    input.placeholder = field.placeholder || '';
    input.addEventListener('change', () => {
      onEdit({ type: 'style', key: field.key, value: input.value });
    });
    row.appendChild(input);

    if (field.color) {
      const picker = el('input');
      picker.type = 'color';
      picker.value = normColor(currentValue) || '#4c8dff';
      picker.addEventListener('change', () => {
        input.value = picker.value;
        onEdit({ type: 'style', key: field.key, value: picker.value });
      });
      row.appendChild(picker);
    }
    container.appendChild(row);
  }

  const actions = el('div', 'prop-actions');
  const delStyle = el('button', null, '清除内联样式');
  delStyle.type = 'button';
  delStyle.addEventListener('click', () => onEdit({ type: 'clearStyle' }));
  actions.appendChild(delStyle);
  container.appendChild(actions);
}
