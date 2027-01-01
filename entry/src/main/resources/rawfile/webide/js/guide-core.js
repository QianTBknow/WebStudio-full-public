/**
 * 教学层内核：新手引导步骤、模板教学提示、学习记录与友好错误文案。
 * 纯函数，方便后续做原生教学页面或课程时直接复用。
 */
export const GUIDE_STEPS = [
  {
    id: 'template',
    title: '选一个模板开始',
    desc: '挑一套喜欢的版式。点下面的按钮，打开模板中心选一个，它会自动打开。',
    action: '打开模板中心'
  },
  {
    id: 'text',
    title: '改一段文字',
    desc: '发光的地方已经变成可编辑文字，直接输入你的内容；改完按回车，或点一下别处。',
    action: '重新选中文字'
  },
  {
    id: 'color',
    title: '换一种主题色',
    desc: '点发光区域里任意一个色块。整页的标题、按钮和边框会一起换色，不用懂配色。',
    action: '把颜色区域显示出来'
  },
  {
    id: 'image',
    title: '换一张图片（可选）',
    desc: '点发光的按钮，从设备里选一张本地图片，应用会自动替换当前图片。',
    action: '选择一张图片',
    optional: true
  },
  {
    id: 'preview',
    title: '预览你的页面',
    desc: '这里看到的就是最终效果。点下面的按钮刷新一下，确认改完后的样子。',
    action: '刷新预览'
  },
  {
    id: 'export',
    title: '导出成品',
    desc: '先自动检查有没有缺图片、错链接；确认后导出 zip，可以发给别人或上传网站。',
    action: '检查并导出'
  }
];

export const TEMPLATE_GUIDES = {
  blank: {
    name: '空白页面',
    tip: '从一张白纸开始：点引导里的「插入 h1 标题并开始改字」，直接输入标题；再点「属性」面板里的一个色块，把它设成整页主题色。',
    suggestedSelectors: ['h1', 'p', 'body']
  },
  landing: {
    name: '产品落地页',
    tip: '这是产品落地页模板：先改顶部「垒页台」品牌和首屏大标题，再把按钮的蓝色换成你的品牌色，最后把联系方式换成真实地址。',
    suggestedSelectors: ['h1', '.brand', '.cta', 'footer']
  },
  portfolio: {
    name: '个人作品集',
    tip: '这是暖纸色作品集：先改首屏大标题和一个作品名称，再换主色（森林绿会联动多处），最后替换联系邮箱和作品文案。',
    suggestedSelectors: ['h1', '.brand-text', '.work-meta h3', '.contact a']
  },
  resume: {
    name: '个人简历',
    tip: '这是单页简历模板：先改姓名、求职方向和一句简介，再换主题蓝。作品与经历都是示例，请换成你的真实信息。',
    suggestedSelectors: ['h1', '.role', '.summary', '.contact-list a']
  },
  pricing: {
    name: '产品定价',
    tip: '这是三档定价模板：先改方案名称、价格数字和最受欢迎的推荐标签，再换主色。示例产品名和价格记得替换。',
    suggestedSelectors: ['h1', '.plan-head h2', '.amount', '.ribbon']
  },
  event: {
    name: '活动邀请页',
    tip: '这是暗色活动邀请页：先改首屏大标题、活动日期和地点，再换荧光主色；报名表单只是演示，上线前要接入报名方式。',
    suggestedSelectors: ['h1', '.hero-meta', '.date-block', '.submit-btn']
  }
};

export function getTemplateGuide(templateId) {
  return TEMPLATE_GUIDES[templateId] || {
    name: '我的项目',
    tip: '先选一段文字改一改，再换一个主题色；如果页面里有图片，就换成本地图片。',
    suggestedSelectors: ['h1', 'h2', 'p', 'a', 'button', 'img']
  };
}

export function createGuideState(projectId, templateId, now) {
  return {
    v: 1,
    projectId: projectId || '',
    template: templateId || '',
    startsAt: now || Date.now(),
    updatedAt: now || Date.now(),
    done: {},
    skipped: {},
    opened: false
  };
}

export function normalizeGuideState(raw, projectId) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1 || raw.projectId !== projectId) {
    return null;
  }
  const done = {};
  const skipped = {};
  if (raw.done && typeof raw.done === 'object') {
    for (const step of GUIDE_STEPS) {
      if (raw.done[step.id] === true) {
        done[step.id] = true;
      }
    }
  }
  if (raw.skipped && typeof raw.skipped === 'object') {
    for (const step of GUIDE_STEPS) {
      if (raw.skipped[step.id] === true && !done[step.id]) {
        skipped[step.id] = true;
      }
    }
  }
  return {
    v: 1,
    projectId,
    template: typeof raw.template === 'string' ? raw.template : '',
    startsAt: Number(raw.startsAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Date.now(),
    done,
    skipped,
    opened: raw.opened === true
  };
}

export function guideCompletedCount(state) {
  if (!state || !state.done) {
    return 0;
  }
  return GUIDE_STEPS.reduce((n, step) => n + (state.done[step.id] === true || (state.skipped && state.skipped[step.id] === true) ? 1 : 0), 0);
}

export function guideIsComplete(state) {
  if (!state) {
    return false;
  }
  return GUIDE_STEPS.every((step) => state.done[step.id] === true || (step.optional && state.skipped && state.skipped[step.id] === true));
}

export function nextIncompleteStep(state) {
  for (const step of GUIDE_STEPS) {
    if (!state || !state.done[step.id]) {
      if (step.optional && state && state.skipped && state.skipped[step.id]) {
        continue;
      }
      return step.id;
    }
  }
  return '';
}

/** 标记一步完成（返回新对象，方便本地存储后继续渲染）。 */
export function markGuideStep(state, stepId, now) {
  if (!state) {
    return state;
  }
  const next = {
    ...state,
    done: { ...(state.done || {}) },
    skipped: { ...(state.skipped || {}) },
    updatedAt: now || Date.now()
  };
  if (GUIDE_STEPS.some((s) => s.id === stepId)) {
    next.done[stepId] = true;
    delete next.skipped[stepId];
  }
  return next;
}

export function skipOptionalStep(state, stepId, now) {
  if (!state) {
    return state;
  }
  const step = GUIDE_STEPS.find((s) => s.id === stepId);
  if (!step || !step.optional) {
    return state;
  }
  const next = {
    ...state,
    skipped: { ...(state.skipped || {}), [stepId]: true },
    updatedAt: now || Date.now()
  };
  delete (next.done || {})[stepId];
  return next;
}

/**
 * 把底层错误转成普通用户能看懂的话；保留已面向用户的中文提示。
 */
export function friendlyError(error) {
  const raw = error && error.message ? String(error.message) : String(error || '');
  const text = raw.trim();
  if (!text) {
    return '操作没有成功，请再试一次。';
  }
  if (/path traversal|not allowed/i.test(text)) {
    return '文件名或路径不安全，请换一个简单的名称（不要包含 ..）。';
  }
  if (/permission denied|operation not permitted|EACCES/i.test(text)) {
    return '没有权限访问这个文件。请重新用系统文件选择器授权对应文件夹，或换到应用内项目再试。';
  }
  if (/no such file|not found|does not exist/i.test(text) && !/task/i.test(text)) {
    return '找不到这个文件，它可能已被移动、改名或删除。请刷新左边的项目文件列表后再试。';
  }
  if (/ENOSPC|no space left|storage full/i.test(text)) {
    return '设备存储空间不足，请清理一些空间后再保存或导出。';
  }
  if (/timeout|timed? out/i.test(text)) {
    return '操作等太久没有响应，请稍后重试；如果正在使用系统文件选择器，可以重新打开一次。';
  }
  if (/unknown method|not supported/i.test(text)) {
    return '当前版本不支持这个操作，请把应用更新到最新版本。';
  }
  if (/task not found/i.test(text)) {
    return '操作已结束或超时，请重新点一次。';
  }
  if (/已取消|cancel/i.test(text)) {
    return '已取消选择。';
  }
  return text.length > 120 ? '操作没有成功，请稍后重试。' : text;
}
