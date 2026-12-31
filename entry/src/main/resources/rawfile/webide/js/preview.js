import { annotateHtml } from './design-core.js';

const CONSOLE_HOOK = `<script>(function(){
  function send(level, args){
    try {
      var out = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (typeof a === 'string') { out.push(a); }
        else { try { out.push(JSON.stringify(a)); } catch (e) { out.push(String(a)); } }
      }
      parent.postMessage({ __wsConsole: 1, level: level, args: out, time: Date.now() }, '*');
    } catch (e) {}
  }
  ['log','info','warn','error','debug'].forEach(function(k){
    var orig = console[k];
    console[k] = function(){ send(k, Array.prototype.slice.call(arguments)); if (orig) { orig.apply(console, arguments); } };
  });
  window.alert = function(msg){ send('alert', [String(msg)]); };
  window.confirm = function(msg){ send('alert', ['confirm: ' + String(msg)]); return false; };
  window.prompt = function(msg, def){ send('alert', ['prompt: ' + String(msg)]); return def === undefined ? '' : def; };
  window.addEventListener('error', function(e){
    send('error', [e.message + '  (' + (e.filename || 'inline') + ':' + (e.lineno || 0) + ')']);
  });
  window.addEventListener('unhandledrejection', function(e){
    var r = e.reason;
    send('error', ['UnhandledPromiseRejection: ' + (r && r.message ? r.message : String(r))]);
  });
  // 双指缩放页面内容（网页内缩放）：转发给父页面（同源）
  var pinchStart = 0, pinchStartZoom = 1;
  function touchDist(t){
    var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }
  document.addEventListener('touchstart', function(e){
    try {
      if (e.touches.length === 2) {
        pinchStart = touchDist(e.touches);
        pinchStartZoom = (parent.__wsZoom && parent.__wsZoom()) || 1;
        if (parent.__wsPreviewGesture) { e.preventDefault(); }
      }
    } catch (err) {}
  }, { passive: false });
  document.addEventListener('touchmove', function(e){
    try {
      if (e.touches.length === 2 && pinchStart > 0) {
        var d = touchDist(e.touches);
        if (parent.__wsPreviewGesture) {
          parent.__wsPreviewGesture({ type: 'pinch', scale: d / pinchStart, startZoom: pinchStartZoom });
          e.preventDefault();
        }
      }
    } catch (err) {}
  }, { passive: false });
  document.addEventListener('touchend', function(e){
    if (e.touches.length < 2) { pinchStart = 0; }
  }, { passive: false });
})();</script>`;

const DESIGN_CSS = `[data-ws-hover]{outline:2px dashed #4c8dff !important;outline-offset:-2px}
[data-ws-selected]{outline:2px solid #ffb020 !important;outline-offset:-2px}
[data-ws-drop]{outline:3px solid #6ee7b7 !important;outline-offset:-3px;background:rgba(110,231,183,.14) !important}
[data-ws-editing]{outline:2px solid #22c55e !important;outline-offset:-2px;background-color:rgba(34,197,94,.08) !important;cursor:text !important;user-select:text !important}`;

let iframeEl = null;
let frameEl = null;
let callbacks = {};
let current = { marks: [], byId: new Map(), html: '' };
let selectedEl = null;
let hoverEl = null;
let designEnabled = true;
let inlineEditingEl = null;
let inlineOriginalText = '';

export function setupPreview(iframe, frame, cb) {
  iframeEl = iframe;
  frameEl = frame;
  callbacks = cb || {};
  iframeEl.addEventListener('load', () => {
    attachDesign();
  });
}

export function renderPreview(rawHtml, baseHref) {
  inlineEditingEl = null;
  inlineOriginalText = '';
  const annotated = annotateHtml(rawHtml);
  current = { marks: annotated.marks, byId: annotated.byId, html: annotated.html };
  iframeEl.srcdoc = inject(annotated.html, baseHref);
  return current;
}

export function getCurrent() {
  return current;
}

export function designEnabled_(value) {
  designEnabled = value;
  if (!value && selectedEl) {
    selectedEl.removeAttribute('data-ws-selected');
    selectedEl = null;
  }
}

export function selectById(id) {
  const doc = iframeEl.contentDocument;
  if (!doc) {
    return null;
  }
  if (selectedEl) {
    selectedEl.removeAttribute('data-ws-selected');
  }
  const el = doc.querySelector('[data-ws-id="' + id + '"]');
  if (el) {
    el.setAttribute('data-ws-selected', '1');
    selectedEl = el;
    return el;
  }
  return null;
}

export function currentSelectedId() {
  return selectedEl ? selectedEl.getAttribute('data-ws-id') : null;
}

function inject(html, baseHref) {
  const headTag = /<head[^>]*>/i.exec(html);
  const injectText = '<base href="' + baseHref + '">' + CONSOLE_HOOK + '<style>' + DESIGN_CSS + '</style>';
  if (headTag) {
    const at = headTag.index + headTag[0].length;
    return html.slice(0, at) + injectText + html.slice(at);
  }
  const htmlTag = /<html[^>]*>/i.exec(html);
  if (htmlTag) {
    const at = htmlTag.index + htmlTag[0].length;
    return html.slice(0, at) + '<head>' + injectText + '</head>' + html.slice(at);
  }
  return injectText + html;
}

function attachDesign() {
  const doc = iframeEl.contentDocument;
  if (!doc) {
    return;
  }
  if (callbacks.onReady) {
    callbacks.onReady(doc);
  }
  doc.addEventListener('mousemove', onHover, true);
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('dblclick', onDoubleClick, true);
  doc.addEventListener('keydown', onInlineKeyDown, true);
  doc.addEventListener('focusout', onInlineFocusOut, true);
  doc.addEventListener('mouseleave', clearHover, true);
  if (callbacks.onLoad) {
    callbacks.onLoad(doc);
  }
}

function onHover(event) {
  if (!designEnabled) {
    return;
  }
  if (inlineEditingEl) {
    return;
  }
  const target = event.target;
  const el = target && target.closest ? target.closest('[data-ws-id]') : null;
  if (hoverEl === el) {
    return;
  }
  clearHover();
  if (el) {
    el.setAttribute('data-ws-hover', '1');
    hoverEl = el;
  }
}

function clearHover() {
  if (hoverEl) {
    hoverEl.removeAttribute('data-ws-hover');
    hoverEl = null;
  }
}

function onClick(event) {
  if (!designEnabled) {
    return;
  }
  const target = event.target;
  if (inlineEditingEl) {
    if (target === inlineEditingEl || (target && target.nodeType && inlineEditingEl.contains(target))) {
      return;
    }
    commitInlineEdit();
  }
  const el = target && target.closest ? target.closest('[data-ws-id]') : null;
  if (!el) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  const id = el.getAttribute('data-ws-id');
  if (selectedEl) {
    selectedEl.removeAttribute('data-ws-selected');
  }
  el.setAttribute('data-ws-selected', '1');
  selectedEl = el;
  if (callbacks.onSelect) {
    callbacks.onSelect(id, el);
  }
}

export function clearSelection() {
  if (selectedEl) {
    selectedEl.removeAttribute('data-ws-selected');
    selectedEl = null;
  }
}

export function frameElement() {
  return frameEl;
}

/** 双击预览文字：进入纯文本内联编辑，不暴露 HTML 源码。 */
function onDoubleClick(event) {
  if (!designEnabled) {
    return;
  }
  const target = event.target;
  const el = target && target.closest ? target.closest('[data-ws-id]') : null;
  if (!el) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  beginInlineEdit(el.getAttribute('data-ws-id'));
}

/**
 * 进入文字编辑：只允许没有子元素的纯文本节点；
 * Enter 或 Ctrl+Enter 保存，Esc 取消，点击别处也会保存。
 */
export function beginInlineEdit(id) {
  const doc = iframeEl ? iframeEl.contentDocument : null;
  if (!doc || !id) {
    console.log('[ws] inline edit: no document/id');
    return false;
  }
  if (inlineEditingEl) {
    commitInlineEdit();
  }
  const el = doc.querySelector('[data-ws-id="' + id + '"]');
  if (!el || el === doc.body || el === doc.documentElement || el.children.length > 0 ||
      /^(img|input|textarea|select|option|br|hr|meta|link|script|style|svg|canvas|video|audio|iframe)$/i.test(el.tagName)) {
    console.log('[ws] inline edit: unsupported element id=' + id + ' found=' + !!el);
    return false;
  }
  const text = (el.textContent || '').trim();
  if (!text) {
    console.log('[ws] inline edit: empty text id=' + id);
    return false;
  }
  if (selectedEl && selectedEl !== el) {
    selectedEl.removeAttribute('data-ws-selected');
  }
  selectedEl = el;
  el.setAttribute('data-ws-selected', '1');
  inlineOriginalText = el.textContent || '';
  inlineEditingEl = el;
  el.setAttribute('contenteditable', 'true');
  el.setAttribute('spellcheck', 'false');
  el.setAttribute('data-ws-editing', '1');
  clearHover();
  try {
    if (doc.defaultView) {
      doc.defaultView.focus();
    }
    el.focus({ preventScroll: true });
    const win = doc.defaultView || window;
    const range = doc.createRange();
    range.selectNodeContents(el);
    const sel = win.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  } catch (e) {
    /* 无法预选时仍可直接点击输入 */
  }
  if (callbacks.onInlineEditing) {
    callbacks.onInlineEditing(id, true);
  }
  console.log('[ws] inline edit: started id=' + id + ' tag=' + el.tagName);
  return true;
}

function onInlineKeyDown(event) {
  if (!inlineEditingEl) {
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    cancelInlineEdit();
  } else if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    event.stopPropagation();
    commitInlineEdit();
  }
}

function onInlineFocusOut() {
  if (!inlineEditingEl) {
    return;
  }
  setTimeout(() => {
    if (!inlineEditingEl) {
      return;
    }
    try {
      const ownerDoc = inlineEditingEl.ownerDocument;
      const active = ownerDoc.activeElement;
      if (active !== inlineEditingEl && active !== ownerDoc.body && active !== ownerDoc.documentElement && active) {
        commitInlineEdit();
      }
    } catch (e) {
      /* focus 暂未落到 iframe 时保留编辑状态，Enter 或点击别处仍会保存 */
    }
  }, 30);
}

function cancelInlineEdit() {
  const el = inlineEditingEl;
  if (!el) {
    return;
  }
  inlineEditingEl = null;
  el.textContent = inlineOriginalText;
  el.removeAttribute('contenteditable');
  el.removeAttribute('data-ws-editing');
  el.removeAttribute('spellcheck');
  const id = el.getAttribute('data-ws-id');
  inlineOriginalText = '';
  if (callbacks.onInlineEditing) {
    callbacks.onInlineEditing(id, false);
  }
  console.log('[ws] inline edit: cancelled');
}

function commitInlineEdit() {
  const el = inlineEditingEl;
  if (!el) {
    return;
  }
  const id = el.getAttribute('data-ws-id');
  const text = String(el.innerText || el.textContent || '').replace(/\u00a0/g, ' ').replace(/\r/g, '').replace(/^\n+|\n+$/g, '');
  inlineEditingEl = null;
  el.removeAttribute('contenteditable');
  el.removeAttribute('data-ws-editing');
  el.removeAttribute('spellcheck');
  const changed = text !== inlineOriginalText;
  inlineOriginalText = '';
  if (callbacks.onInlineEditing) {
    callbacks.onInlineEditing(id, false);
  }
  console.log('[ws] inline edit: committed id=' + id + ' changed=' + changed + ' len=' + text.length);
  if (changed && callbacks.onInlineEdit) {
    callbacks.onInlineEdit(id, text);
  }
}
