/**
 * 组件面板的组件清单：点按插入到光标处，或拖到预览元素上落位（见 component-insert-core.js）。
 * 每个片段都用内联样式，不依赖项目已有的 CSS，插进去就能看到效果。
 */

export const COMPONENT_GROUPS = [
  {
    id: 'basic',
    label: '基础 Basic',
    items: [
      { id: 'heading', icon: 'H', label: '标题', html: '<h2 style="margin:0 0 8px;font-size:24px;line-height:1.3">标题文字</h2>' },
      { id: 'paragraph', icon: '¶', label: '段落', html: '<p style="margin:0 0 12px;line-height:1.7">这里是一段正文说明文字。</p>' },
      { id: 'button', icon: '◉', label: '按钮', html: '<button type="button" style="padding:10px 18px;border:0;border-radius:8px;background:#2563eb;color:#fff;font-size:14px;cursor:pointer">按钮文字</button>' },
      { id: 'link', icon: '↗', label: '链接', html: '<a href="#" style="color:#2563eb;text-decoration:underline">链接文字</a>' },
      { id: 'image', icon: '▣', label: '图片', html: '<img src="assets/image.png" alt="图片说明" style="max-width:100%;border-radius:8px">' },
      { id: 'list', icon: '≡', label: '列表', html: '<ul style="margin:0 0 12px;padding-left:20px;line-height:1.8">\n  <li>列表项一</li>\n  <li>列表项二</li>\n  <li>列表项三</li>\n</ul>' },
      { id: 'divider', icon: '—', label: '分割线', html: '<hr style="border:0;border-top:1px solid #e5e7eb;margin:16px 0">' }
    ]
  },
  {
    id: 'layout',
    label: '布局 Layout',
    items: [
      { id: 'card', icon: '▢', label: '卡片', html: '<div style="max-width:340px;padding:20px;border:1px solid #e5e7eb;border-radius:12px;box-shadow:0 4px 14px rgba(0,0,0,.08)">\n  <h3 style="margin:0 0 8px;font-size:18px">卡片标题</h3>\n  <p style="margin:0;color:#555;line-height:1.7">卡片内容说明文字。</p>\n</div>' },
      { id: 'columns', icon: '◫', label: '两栏', html: '<section style="display:flex;flex-wrap:wrap;gap:16px">\n  <div style="flex:1 1 240px;padding:16px;border-radius:10px;background:#f5f7fb">左栏内容</div>\n  <div style="flex:1 1 240px;padding:16px;border-radius:10px;background:#f5f7fb">右栏内容</div>\n</section>' },
      { id: 'features', icon: '⊞', label: '三栏特性', html: '<section style="display:flex;flex-wrap:wrap;gap:16px">\n  <div style="flex:1 1 200px;padding:16px;border-radius:10px;background:#f5f7fb">\n    <h3 style="margin:0 0 6px;font-size:16px">功能一</h3>\n    <p style="margin:0;line-height:1.6">功能说明文字。</p>\n  </div>\n  <div style="flex:1 1 200px;padding:16px;border-radius:10px;background:#f5f7fb">\n    <h3 style="margin:0 0 6px;font-size:16px">功能二</h3>\n    <p style="margin:0;line-height:1.6">功能说明文字。</p>\n  </div>\n  <div style="flex:1 1 200px;padding:16px;border-radius:10px;background:#f5f7fb">\n    <h3 style="margin:0 0 6px;font-size:16px">功能三</h3>\n    <p style="margin:0;line-height:1.6">功能说明文字。</p>\n  </div>\n</section>' },
      { id: 'hero', icon: '★', label: 'Hero 区', html: '<section style="padding:48px 20px;text-align:center;background:#f5f7fb">\n  <h1 style="margin:0 0 12px;font-size:32px">主标题</h1>\n  <p style="margin:0 0 20px;color:#555">一句副标题，说明产品价值。</p>\n  <a href="#" style="display:inline-block;padding:10px 22px;border-radius:8px;background:#2563eb;color:#fff;text-decoration:none">立即开始</a>\n</section>' },
      { id: 'notice', icon: '!', label: '提示框', html: '<div style="padding:12px 16px;border-left:4px solid #2563eb;background:#eef4ff;border-radius:6px;line-height:1.6">这是一条提示信息。</div>' },
      { id: 'badge', icon: '●', label: '标签', html: '<span style="display:inline-block;padding:2px 10px;border-radius:999px;background:#e0edff;color:#1d4ed8;font-size:12px">标签</span>' }
    ]
  },
  {
    id: 'nav',
    label: '导航 Navigation',
    items: [
      { id: 'navbar', icon: '▤', label: '导航栏', html: '<nav style="display:flex;align-items:center;justify-content:space-between;padding:12px 20px;border-bottom:1px solid #e5e7eb">\n  <a href="#" style="font-weight:600;color:#111;text-decoration:none">Logo</a>\n  <div style="display:flex;gap:16px">\n    <a href="#" style="color:#333;text-decoration:none">首页</a>\n    <a href="#" style="color:#333;text-decoration:none">产品</a>\n    <a href="#" style="color:#333;text-decoration:none">关于</a>\n  </div>\n</nav>' },
      { id: 'footer', icon: '▁', label: '页脚', html: '<footer style="padding:20px;text-align:center;color:#777;font-size:13px;border-top:1px solid #e5e7eb">\n  <p style="margin:0">© 2026 我的站点</p>\n</footer>' }
    ]
  },
  {
    id: 'form',
    label: '表单 Form',
    items: [
      { id: 'field', icon: '▭', label: '输入组', html: '<div style="margin-bottom:12px">\n  <label style="display:block;margin-bottom:4px;font-size:14px">邮箱</label>\n  <input type="email" placeholder="name@example.com" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:6px;box-sizing:border-box">\n</div>' },
      { id: 'form', icon: '✉', label: '联系表单', html: '<form style="max-width:420px;margin:0 auto">\n  <h2 style="margin:0 0 12px;font-size:20px">联系我们</h2>\n  <label style="display:block;margin-bottom:4px;font-size:14px">姓名</label>\n  <input type="text" name="name" style="width:100%;padding:8px 10px;margin-bottom:12px;border:1px solid #cbd5e1;border-radius:6px;box-sizing:border-box">\n  <label style="display:block;margin-bottom:4px;font-size:14px">邮箱</label>\n  <input type="email" name="email" style="width:100%;padding:8px 10px;margin-bottom:12px;border:1px solid #cbd5e1;border-radius:6px;box-sizing:border-box">\n  <label style="display:block;margin-bottom:4px;font-size:14px">留言</label>\n  <textarea name="message" rows="4" style="width:100%;padding:8px 10px;margin-bottom:12px;border:1px solid #cbd5e1;border-radius:6px;box-sizing:border-box"></textarea>\n  <button type="submit" style="padding:10px 18px;border:0;border-radius:8px;background:#2563eb;color:#fff;font-size:14px;cursor:pointer">发送</button>\n</form>' },
      { id: 'table', icon: '▦', label: '表格', html: '<table style="width:100%;border-collapse:collapse">\n  <thead>\n    <tr>\n      <th style="padding:8px;border-bottom:2px solid #e5e7eb;text-align:left">标题</th>\n      <th style="padding:8px;border-bottom:2px solid #e5e7eb;text-align:left">说明</th>\n    </tr>\n  </thead>\n  <tbody>\n    <tr>\n      <td style="padding:8px;border-bottom:1px solid #e5e7eb">第一行</td>\n      <td style="padding:8px;border-bottom:1px solid #e5e7eb">内容一</td>\n    </tr>\n    <tr>\n      <td style="padding:8px;border-bottom:1px solid #e5e7eb">第二行</td>\n      <td style="padding:8px;border-bottom:1px solid #e5e7eb">内容二</td>\n    </tr>\n  </tbody>\n</table>' }
    ]
  }
];

export function allComponents() {
  const out = [];
  for (const group of COMPONENT_GROUPS) {
    for (const item of group.items) {
      out.push(item);
    }
  }
  return out;
}

export function findComponent(id) {
  return allComponents().find((item) => item.id === id) || null;
}