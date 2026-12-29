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
[data-ws-drop]{outline:3px solid #6ee7b7 !important;outline-offset:-3px;background:rgba(110,231,183,.14) !important}`;

let iframeEl = null;
let frameEl = null;
let callbacks = {};
let current = { marks: [], byId: new Map(), html: '' };
let selectedEl = null;
let hoverEl = null;
let designEnabled = true;

export function setupPreview(iframe, frame, cb) {
  iframeEl = iframe;
  frameEl = frame;
  callbacks = cb || {};
  iframeEl.addEventListener('load', () => {
    attachDesign();
  });
}

export function renderPreview(rawHtml, baseHref) {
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
  doc.addEventListener('mouseleave', clearHover, true);
  if (callbacks.onLoad) {
    callbacks.onLoad(doc);
  }
}

function onHover(event) {
  if (!designEnabled) {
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