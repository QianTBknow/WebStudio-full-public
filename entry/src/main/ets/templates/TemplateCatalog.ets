/**
 * 原生模板中心 · 模板目录与教学元数据（纯 ArkTS 数据，不依赖 Web 内核）。
 *
 * 模板的 HTML/CSS/JS 正文位于 rawfile/webide/templates/<id>/，
 * 由 WebStudioService 的 template.list / template.create 读取并写入项目沙箱。
 * 新增模板时：添加 rawfile 目录 → 在此登记 files / 展示信息 → 更新测试与合规台账。
 */
export interface TemplateInfo {
  id: string;
  name: string;
  category: string;
  level: string;
  accent: string;
  summary: string;
  tags: string[];
  points: string[];
  files: string[];
  /** 卡片预览图 key；空字符串表示使用代码风占位图。 */
  preview: string;
  /** 详情中的一句话教学定位。 */
  lesson: string;
}

function makeTemplate(id: string, name: string, category: string, level: string, accent: string,
  summary: string, tags: string[], points: string[], files: string[], preview: string,
  lesson: string): TemplateInfo {
  const item: TemplateInfo = {
    id: id, name: name, category: category, level: level, accent: accent,
    summary: summary, tags: tags, points: points, files: files, preview: preview, lesson: lesson
  };
  return item;
}

/** 模板中心展示顺序：先基础与完整首页，再到细分场景。 */
export const STUDIO_TEMPLATES: TemplateInfo[] = [
  makeTemplate('blank', '空白页面', '基础', '入门', '#64748B',
    '最简 HTML 文档，适合从零开始。',
    ['HTML5 骨架', '零依赖', '最快开始'],
    ['理解 <!doctype html>、lang 与字符集声明', '自己从 body 开始搭建页面结构'],
    ['index.html'], '', '从第一行 HTML 写起'),
  makeTemplate('landing', '产品落地页', '营销转化', '入门', '#2F6BFF',
    'Hero + 特性卡片 + 页脚，可直接改成宣传页。',
    ['Hero 首屏', '三列特性', '纯 CSS'],
    ['header / main / section / footer 语义结构', 'CSS 类名组织与卡片布局', '从文案到成品的完整单页'],
    ['index.html', 'css/style.css'], 'landing', '一个完整产品页的最小骨架'),
  makeTemplate('portfolio', '个人作品集', '个人展示', '进阶', '#C96632',
    '暖纸色编辑风，用 CSS 绘制主视觉，带滚动显现与移动端菜单。',
    ['响应式', 'CSS 艺术', '滚动动效'],
    ['Grid 两栏到单栏的响应式重构', '不用图片，用渐变、圆角与层叠画主视觉', 'IntersectionObserver 渐进增强与 prefers-reduced-motion'],
    ['index.html', 'css/style.css', 'js/main.js'], 'portfolio', '把版式、色彩与动效放在同一个小项目里'),
  makeTemplate('resume', '个人简历', '个人展示', '入门', '#1F5FD0',
    '单页双栏简历，含时间线、技能标签与 A4 打印样式。',
    ['A4 打印', '语义化', '时间线'],
    ['语义标签与可访问性属性', 'CSS 变量、Grid 与打印媒体查询', '桌面双栏到手机单栏的适配'],
    ['index.html', 'css/style.css', 'js/main.js'], 'resume', '用内容层次和版式讲清楚“我是谁”'),
  makeTemplate('pricing', '产品定价', '营销转化', '进阶', '#4B43EA',
    '三档订阅卡片 + 月付/年付切换 + 功能对比表 + FAQ。',
    ['月付 / 年付', '对比表', 'FAQ 折叠'],
    ['三列卡片到单列布局', 'data-* 属性驱动原生 JS 状态切换', 'details / summary 零 JS 折叠与表格滚动容器'],
    ['index.html', 'css/style.css', 'js/main.js'], 'pricing', '信息密集页也能保持清晰：层级、对比与交互'),
  makeTemplate('event', '活动邀请页', '活动', '进阶', '#9BCB48',
    '暗色霓虹活动站，含实时倒计时、日程、嘉宾与报名表单前端校验。',
    ['倒计时', '暗色霓虹', '表单校验'],
    ['CSS 渐变、描边文字与跑马灯动画', 'setInterval 倒计时与 visibilitychange 节流', '表单前端校验；演示不发送任何数据，接入后端后才可收集'],
    ['index.html', 'css/style.css', 'js/main.js'], 'event', '氛围感视觉 + JavaScript 交互的完整活动页'),
];

export function templateCategories(): string[] {
  return ['全部', '基础', '营销转化', '个人展示', '活动'];
}

export function findStudioTemplate(id: string): TemplateInfo | null {
  for (const item of STUDIO_TEMPLATES) {
    if (item.id === id) {
      return item;
    }
  }
  return null;
}
