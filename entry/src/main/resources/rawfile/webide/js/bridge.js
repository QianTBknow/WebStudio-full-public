/** 原生桥接封装：window.studio.call 返回 JSON 字符串，这里统一解包成 Promise。 */
export async function call(method, params) {
  if (!window.studio || typeof window.studio.call !== 'function') {
    throw new Error('原生桥接未就绪');
  }
  const raw = window.studio.call(method, JSON.stringify(params || {}));
  console.log('[ws] bridge ' + method + ' ok=' + (raw ? String(raw).length : -1));
  let res;
  try {
    res = JSON.parse(raw);
  } catch (e) {
    throw new Error('桥接返回无法解析: ' + raw);
  }
  if (!res || res.ok !== true) {
    throw new Error((res && res.error) || ('调用失败: ' + method));
  }
  return res.data;
}

export function bridgeReady() {
  return !!(window.studio && typeof window.studio.call === 'function');
}