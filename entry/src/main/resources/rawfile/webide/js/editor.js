import { offsetToPos, diffRange } from './design-core.js';
import { commentKindFor } from './comment-core.js';

let cm = null;
let highlight = null;
let handlersRef = null;
let hintTimer = null;
let keyboardSuppressed = false;
let mainHintsSuppressed = false;
let clearHandlesFn = null;
let inputFieldRef = null;

function posBefore(a, b) {
  return a.line < b.line || (a.line === b.line && a.ch <= b.ch);
}

function applyKeyboardSuppression() {
  if (!inputFieldRef) {
    return;
  }
  try {
    if (keyboardSuppressed) {
      inputFieldRef.setAttribute('inputmode', 'none');
    } else {
      inputFieldRef.removeAttribute('inputmode');
    }
  } catch (e) {
    /* ignore */
  }
}

function modeFor(path) {
  const lower = path.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    return 'htmlmixed';
  }
  if (lower.endsWith('.css')) {
    return 'css';
  }
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.json')) {
    return 'javascript';
  }
  if (lower.endsWith('.xml') || lower.endsWith('.svg')) {
    return 'xml';
  }
  return null;
}

function hintFnFor(editor) {
  let name = '';
  try {
    const mode = editor.getModeAt(editor.getCursor());
    name = (mode && mode.name) || '';
  } catch (e) {
    name = '';
  }
  if (name === 'css') {
    return window.CodeMirror.hint.css;
  }
  if (name === 'javascript' || name === 'coffeescript') {
    return window.CodeMirror.hint.javascript;
  }
  if (name === 'xml') {
    let top = '';
    try {
      top = editor.getOption('mode') || '';
    } catch (e) {
      top = '';
    }
    return top === 'htmlmixed' ? window.CodeMirror.hint.html : window.CodeMirror.hint.xml;
  }
  if (name === 'htmlmixed' || name === 'html') {
    return window.CodeMirror.hint.html;
  }
  return window.CodeMirror.hint.anyword || null;
}

function showHintNow(editor) {
  if (!editor || editor.state.completionActive) {
    return;
  }
  if (mainHintsSuppressed && editor === cm) {
    return;
  }
  const fn = hintFnFor(editor);
  if (!fn) {
    return;
  }
  try {
    editor.showHint({
      hint: fn,
      completeSingle: false,
      alignWithWord: true
    });
  } catch (e) {
    /* ignore hint errors */
  }
}

function scheduleAutoHint(editor, change) {
  if (mainHintsSuppressed && editor === cm) {
    return;
  }
  if (!change || change.origin !== '+input') {
    return;
  }
  const text = (change.text || []).join('');
  if (text.length === 0) {
    return;
  }
  const last = text.charAt(text.length - 1);
  if (!/[A-Za-z0-9_\-<.:@\/]$/.test(last)) {
    return;
  }
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => {
    try {
      showHintNow(editor);
    } catch (e) {
      /* ignore hint errors */
    }
  }, 70);
}

export function createEditor(host, handlers) {
  handlersRef = handlers || {};
  cm = window.CodeMirror(host, {
    value: '',
    mode: 'htmlmixed',
    lineNumbers: true,
    indentUnit: 2,
    tabSize: 2,
    lineWrapping: true,
    matchBrackets: true,
    autoCloseBrackets: true,
    autoCloseTags: true,
    styleActiveLine: true,
    theme: 'material-darker',
    hintOptions: { completeSingle: false },
    extraKeys: {
      'Ctrl-S': () => handlers.onSave && handlers.onSave(),
      'Cmd-S': () => handlers.onSave && handlers.onSave(),
      'Ctrl-F': 'findPersistent',
      'Cmd-F': 'findPersistent',
      'Ctrl-/': () => toggleCommentSelection(),
      'Cmd-/': () => toggleCommentSelection(),
      'Ctrl-Space': (editor) => showHintNow(editor),
      'Cmd-Space': (editor) => showHintNow(editor)
    }
  });
  cm.on('change', (editor, change) => {
    if (handlers.onChange) {
      handlers.onChange(cm.getValue());
    }
    if (handlers.onEdit) {
      handlers.onEdit(cm.getValue());
    }
    scheduleAutoHint(cm, change);
  });
  cm.on('cursorActivity', () => {
    const cursor = cm.getCursor();
    if (handlers.onCursor) {
      handlers.onCursor(cursor.line + 1, cursor.ch + 1);
    }
  });
  cm.on('focus', () => {
    if (handlers.onFocus) {
      handlers.onFocus();
    }
  });
  cm.on('blur', () => {
    if (handlers.onBlur) {
      handlers.onBlur();
    }
  });

  // 长按选择（触摸）：不聚焦输入框、不弹系统键盘；长按后按住拖动扩展选区。
  // 直接轻点仍然由 CodeMirror 定位光标并呼出键盘。
  const wrapper = cm.getWrapperElement();
  const inputField = cm.getInputField ? cm.getInputField() : null;
  let touchActive = false;
  let pressTimer = null;
  let pressStart = null;
  let pressFired = false;
  let touchMoved = false;
  let savedSelection = null;

  inputFieldRef = inputField;

  const blurInput = () => {
    try {
      if (inputField && inputField.blur) {
        inputField.blur();
      }
      const active = document.activeElement;
      if (active && active !== document.body && active.blur) {
        active.blur();
      }
    } catch (e) {
      /* ignore */
    }
  };

  const selectAtPoint = (x, y) => {
    pressFired = true;
    const pos = cm.coordsChar({ left: x, top: y }, 'window');
    const line = cm.getLine(pos.line) || '';
    const word = cm.findWordAt(pos);
    let anchor = word && word.anchor;
    let head = word && word.head;
    const wordLen = anchor && head && anchor.line === head.line ? Math.abs(head.ch - anchor.ch) : 0;
    if (!anchor || !head || anchor.line !== head.line || wordLen < 2) {
      anchor = { line: pos.line, ch: 0 };
      head = { line: pos.line, ch: line.length };
    }
    cm.setSelection(anchor, head);
    savedSelection = { anchor: anchor, head: head };
    keyboardSuppressed = true;
    blurInput();
    applyKeyboardSuppression();
    if (handlers.onLongPress) {
      handlers.onLongPress({ text: cm.getSelection(), x: x, y: y });
    }
  };

  wrapper.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) {
      clearTimeout(pressTimer);
      return;
    }
    touchActive = true;
    const wasFocused = !!(inputFieldRef && document.activeElement === inputFieldRef);
    keyboardSuppressed = true;
    if (!wasFocused) {
      applyKeyboardSuppression();
    }
    touchMoved = false;
    pressFired = false;
    savedSelection = null;
    const t = e.touches[0];
    pressStart = { x: t.clientX, y: t.clientY };
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      if (pressStart) {
        selectAtPoint(pressStart.x, pressStart.y);
      }
    }, 380);
  }, { passive: true });

  wrapper.addEventListener('touchmove', (e) => {
    if (!pressStart || e.touches.length !== 1) {
      return;
    }
    const t = e.touches[0];
    if (!pressFired) {
      if (Math.abs(t.clientX - pressStart.x) > 8 || Math.abs(t.clientY - pressStart.y) > 8) {
        touchMoved = true;
        clearTimeout(pressTimer);
        pressStart = null;
      }
      return;
    }
    if (savedSelection) {
      const pos = cm.coordsChar({ left: t.clientX, top: t.clientY }, 'window');
      savedSelection.head = pos;
      cm.setSelection(savedSelection.anchor, pos);
      e.preventDefault();
    }
  }, { passive: false });

  const endTouch = () => {
    clearTimeout(pressTimer);
    pressStart = null;
    touchActive = false;
    const wasPress = pressFired;
    const wasMoved = touchMoved;
    pressFired = false;
    touchMoved = false;
    if (wasPress) {
      keyboardSuppressed = true;
      applyKeyboardSuppression();
      if (savedSelection) {
        const sel = savedSelection;
        const text = cm.getSelection();
        setTimeout(() => {
          try {
            if (text && !cm.getSelection()) {
              cm.setSelection(sel.anchor, sel.head);
            }
          } catch (err) {
            /* ignore */
          }
        }, 30);
      }
    } else {
      keyboardSuppressed = false;
      applyKeyboardSuppression();
      if (!wasMoved) {
        cm.focus();
      }
    }
  };
  wrapper.addEventListener('touchend', endTouch, { passive: true });
  wrapper.addEventListener('touchcancel', endTouch, { passive: true });

  wrapper.addEventListener('contextmenu', (e) => {
    if (touchActive) {
      e.preventDefault();
      if (!pressFired) {
        selectAtPoint(e.clientX, e.clientY);
      }
    }
  });

  // 选区拖动把手：长按选中后显示两个圆点，可拖动精确调整选区范围
  let handleEls = null;
  const removeHandles = () => {
    if (handleEls) {
      handleEls.start.remove();
      handleEls.end.remove();
      handleEls = null;
    }
  };
  const dragHandle = (e, which) => {
    const sel = cm.listSelections()[0];
    if (!sel) {
      return;
    }
    const forward = posBefore(sel.anchor, sel.head);
    const startPos = forward ? sel.anchor : sel.head;
    const endPos = forward ? sel.head : sel.anchor;
    const pos = cm.coordsChar({ left: e.clientX, top: e.clientY }, 'window');
    if (which === 'start') {
      cm.setSelection(pos, endPos);
    } else {
      cm.setSelection(startPos, pos);
    }
    positionHandles();
  };
  const positionHandles = () => {
    if (!handleEls) {
      return;
    }
    if (!cm.somethingSelected()) {
      removeHandles();
      return;
    }
    const sel = cm.listSelections()[0];
    const forward = posBefore(sel.anchor, sel.head);
    const startPos = forward ? sel.anchor : sel.head;
    const endPos = forward ? sel.head : sel.anchor;
    const s = cm.charCoords(startPos, 'window');
    const e = cm.charCoords(endPos, 'window');
    handleEls.start.style.left = s.left + 'px';
    handleEls.start.style.top = (s.bottom - 2) + 'px';
    handleEls.end.style.left = e.right + 'px';
    handleEls.end.style.top = (e.bottom - 2) + 'px';
  };
  const showHandles = () => {
    if (!cm.somethingSelected()) {
      removeHandles();
      return;
    }
    if (!handleEls) {
      const start = document.createElement('div');
      start.className = 'sel-handle sel-handle-start';
      const end = document.createElement('div');
      end.className = 'sel-handle sel-handle-end';
      document.body.appendChild(start);
      document.body.appendChild(end);
      handleEls = { start: start, end: end };
      const attach = (el, which) => {
        let dragId = null;
        el.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          dragId = ev.pointerId;
          try {
            el.setPointerCapture(ev.pointerId);
          } catch (err) {
            /* ignore */
          }
          dragHandle(ev, which);
        });
        el.addEventListener('pointermove', (ev) => {
          if (dragId !== ev.pointerId) {
            return;
          }
          dragHandle(ev, which);
          ev.preventDefault();
        });
        const up = (ev) => {
          if (dragId === ev.pointerId) {
            dragId = null;
          }
        };
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      };
      attach(start, 'start');
      attach(end, 'end');
    }
    positionHandles();
  };
  clearHandlesFn = removeHandles;
  cm.on('cursorActivity', () => {
    if (cm.somethingSelected()) {
      showHandles();
    } else {
      removeHandles();
    }
  });
  cm.on('scroll', positionHandles);
  window.addEventListener('resize', positionHandles);

  return cm;
}

export function openInEditor(path, content) {
  if (!cm) {
    return;
  }
  cm.setOption('mode', modeFor(path));
  cm.setValue(content);
  cm.clearHistory();
  cm.setCursor(0, 0);
  cm.scrollTo(0, 0);
}

export function getValue() {
  return cm ? cm.getValue() : '';
}

export function getSelectedText() {
  return cm ? cm.getSelection() : '';
}

function commentKind(target) {
  const text = cm.getValue();
  return commentKindFor(
    cm.getOption('mode'),
    text,
    cm.indexFromPos(target.from),
    cm.indexFromPos(target.to)
  );
}

function commentTarget() {
  const sel = cm.listSelections()[0];
  if (!sel) {
    return null;
  }
  let from = sel.from();
  let to = sel.to();
  if (from.line === to.line && from.ch === to.ch) {
    from = { line: from.line, ch: 0 };
    to = { line: to.line, ch: (cm.getLine(to.line) || '').length };
  }
  return { from: from, to: to };
}

/** 左侧“应用注释”：根据当前文件类型添加 HTML/CSS/JS 注释。不聚焦编辑器。 */
export function applyCommentSelection() {
  if (!cm) {
    return false;
  }
  const target = commentTarget();
  if (!target) {
    return false;
  }
  const kind = commentKind(target);
  const text = cm.getRange(target.from, target.to);
  const trimmed = text.trim();
  const blockStart = kind === 'html' ? '<!--' : '/*';
  const blockEnd = kind === 'html' ? '-->' : '*/';
  if (trimmed.startsWith(blockStart) && trimmed.endsWith(blockEnd)) {
    return false;
  }
  const before = cm.getValue();
  cm.operation(() => {
    cm.blockComment(target.from, target.to, {
      blockCommentStart: blockStart,
      blockCommentEnd: blockEnd,
      padding: ' ',
      fullLines: false
    });
  });
  return cm.getValue() !== before;
}

/** 左侧“删除注释”：移除当前选区/当前行的注释标记。 */
export function removeCommentSelection() {
  if (!cm) {
    return false;
  }
  const target = commentTarget();
  if (!target) {
    return false;
  }
  const kind = commentKind(target);
  const before = cm.getValue();
  cm.operation(() => {
    if (kind === 'html') {
      cm.uncomment(target.from, target.to, { blockCommentStart: '<!--', blockCommentEnd: '-->' });
    } else {
      cm.uncomment(target.from, target.to, { blockCommentStart: '/*', blockCommentEnd: '*/' });
    }
  });
  if (cm.getValue() !== before) {
    return true;
  }
  if (kind === 'js') {
    // 旧文件可能仍是 // 行注释，删除注释时也兼容。
    cm.operation(() => {
      cm.uncomment(target.from, target.to, { lineComment: '//' });
    });
  }
  return cm.getValue() !== before;
}

/** 选中内容：已经是注释则移除，否则按上下文加 /* *\/ 或 <!-- --> 注释。 */
export function toggleCommentSelection() {
  return removeCommentSelection() || applyCommentSelection();
}

export function clearSelectionHandles() {
  if (clearHandlesFn) {
    clearHandlesFn();
  }
}

/** 关闭选区菜单时恢复键盘抑制状态：移除 inputmode=none 并让输入框失焦，避免键盘突然弹出。 */
export function releaseSelectionKeyboard() {
  keyboardSuppressed = false;
  applyKeyboardSuppression();
  try {
    if (inputFieldRef && document.activeElement === inputFieldRef) {
      inputFieldRef.blur();
    }
  } catch (e) {
    /* ignore */
  }
}

export function focus() {
  keyboardSuppressed = false;
  applyKeyboardSuppression();
  if (cm) {
    cm.focus();
  }
}

export function cursorOffset() {
  if (!cm) {
    return 0;
  }
  return cm.indexFromPos(cm.getCursor());
}

export function insertText(text) {
  if (!cm) {
    return;
  }
  cm.replaceSelection(text);
  cm.focus();
}

/** 悬浮键盘用：插入文本但不聚焦编辑器，避免呼出系统键盘。 */
export function insertTextNoFocus(text) {
  if (!cm) {
    return;
  }
  cm.replaceSelection(text);
}

/** 悬浮键盘用：执行命令但不聚焦编辑器。 */
export function execNoFocus(name) {
  if (!cm) {
    return;
  }
  cm.execCommand(name);
}

/** 悬浮键盘用：退格（有选区时删除选区）。 */
export function backspaceNoFocus() {
  if (!cm) {
    return;
  }
  if (cm.somethingSelected()) {
    cm.replaceSelection('');
  } else {
    cm.execCommand('delCharBefore');
  }
}

export function execCommand(name) {
  if (!cm) {
    return;
  }
  cm.focus();
  cm.execCommand(name);
}

export function showHint() {
  showHintNow(cm);
}

/** 用最小差异替换文本，保留 CodeMirror 的撤销历史。 */
export function applyDiffEdit(oldText, newText) {
  if (!cm) {
    return;
  }
  const diff = diffRange(oldText, newText);
  const from = offsetToPos(oldText, diff.start);
  const to = offsetToPos(oldText, diff.endOld);
  cm.replaceRange(diff.insert, from, to);
}

export function revealOffset(src, offset, endOffset) {
  if (!cm) {
    return;
  }
  if (highlight) {
    highlight.clear();
    highlight = null;
  }
  const from = offsetToPos(src, offset);
  const to = offsetToPos(src, Math.max(offset, endOffset || offset));
  highlight = cm.markText(from, to, { className: 'cm-design-highlight' });
  cm.setCursor(from);
  cm.scrollIntoView({ line: from.line, ch: 0 }, 120);
}

export function editorLineCount() {
  return cm ? cm.lineCount() : 0;
}

export function refreshLayout() {
  if (cm) {
    cm.refresh();
  }
}

/** 虚拟代码窗打开时暂停主编辑器提示，避免上下两个提示框同时出现。 */
export function setMainHintsSuppressed(suppressed) {
  mainHintsSuppressed = !!suppressed;
  if (mainHintsSuppressed) {
    try {
      if (cm && cm.state && cm.state.completionActive) {
        cm.closeHint();
      }
    } catch (e) {
      /* ignore */
    }
  }
}

/** 给第二个编辑器（虚拟代码窗）挂上与主编辑器一致的代码提示。 */
export function attachHintsToEditor(editor) {
  if (!editor) {
    return;
  }
  editor.on('change', (ed, change) => scheduleAutoHint(ed, change));
  const extra = editor.getOption('extraKeys') || {};
  editor.setOption('extraKeys', Object.assign({}, extra, {
    'Ctrl-Space': (ed) => showHintNow(ed),
    'Cmd-Space': (ed) => showHintNow(ed)
  }));
}

export function modeForPath(path) {
  return modeFor(path);
}

export function getEditorCursor() {
  if (!cm) {
    return { line: 0, ch: 0 };
  }
  const cursor = cm.getCursor();
  return { line: cursor.line, ch: cursor.ch };
}