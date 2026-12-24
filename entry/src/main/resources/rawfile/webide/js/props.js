import { getAttr, getStyle, getText, hasChildTags, normalizeClassValue } from './design-core.js';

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

export function renderPropsPanel(container, mark, source, element, onEdit) {
  container.innerHTML = '';
  if (!mark) {
    container.appendChild(el('div', 'empty-hint', '在设计模式下点选预览中的元素，这里会显示它的属性。'));
    return;
  }
  const inlineStyle = getStyle(source, mark);
  const computed = element ? window.getComputedStyle(element) : null;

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
    const row = el('div', 'prop-row');
    row.appendChild(el('label', null, '图片 src'));
    const input = el('input');
    input.type = 'text';
    input.value = getAttr(source, mark, 'src') || '';
    input.placeholder = 'assets/a.png';
    input.addEventListener('change', () => onEdit({ type: 'attr', key: 'src', value: input.value }));
    row.appendChild(input);
    container.appendChild(row);
  }

  container.appendChild(el('div', 'prop-group-title', '文字'));
  const textRow = el('div', 'prop-row');
  textRow.appendChild(el('label', null, '内容'));
  const textInput = el('textarea');
  textInput.rows = 2;
  textInput.style.flex = '1';
  textInput.style.resize = 'vertical';
  if (hasChildTags(source, mark)) {
    textInput.value = '';
    textInput.placeholder = '包含子元素，请直接在源码中编辑';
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
  boldBtn.title = '加粗';
  boldBtn.style.fontWeight = '700';
  boldBtn.addEventListener('click', () => {
    const cur = (inlineStyle['font-weight'] || '').toLowerCase();
    onEdit({ type: 'style', key: 'font-weight', value: cur === 'bold' || cur === '700' ? 'normal' : 'bold' });
  });
  const italicBtn = el('button', null, 'I');
  italicBtn.title = '斜体';
  italicBtn.style.fontStyle = 'italic';
  italicBtn.addEventListener('click', () => {
    const cur = (inlineStyle['font-style'] || '').toLowerCase();
    onEdit({ type: 'style', key: 'font-style', value: cur === 'italic' ? 'normal' : 'italic' });
  });
  const alignBtn = el('button', null, '居中');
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
  delStyle.addEventListener('click', () => onEdit({ type: 'clearStyle' }));
  actions.appendChild(delStyle);
  container.appendChild(actions);
}