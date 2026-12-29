/**
 * Prettier 2.8.8（MIT）适配层：仅对已内置解析器的 Web 文本文件格式化。
 * 浏览器中 Prettier/解析器由 index.html 以普通 script 加载到 globalThis.prettier / prettierPlugins。
 */

const PARSERS = {
  html: 'html', htm: 'html', vue: 'vue',
  css: 'css', scss: 'scss', less: 'less',
  js: 'babel', mjs: 'babel', cjs: 'babel', jsx: 'babel',
  ts: 'babel-ts', tsx: 'babel-ts',
  json: 'json-stringify', json5: 'json5'
};

export function parserForPath(path) {
  const lower = String(path || '').toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot < 0) {
    return null;
  }
  return PARSERS[lower.slice(dot + 1)] || null;
}

export function isFormattablePath(path) {
  return parserForPath(path) !== null;
}

/**
 * 返回 { content, parser }。选项尽量贴近 Prettier 默认值，只调整 printWidth 为 100、保留原换行风格。
 * 传入 options.prettier/options.plugins 方便 Node 单测；Web 运行时默认从 globalThis 读取。
 */
export function formatSource(path, source, options) {
  const opts = options || {};
  const prettier = opts.prettier || globalThis.prettier;
  const plugins = opts.plugins || globalThis.prettierPlugins;
  if (!prettier || typeof prettier.format !== 'function' || !plugins) {
    throw new Error('格式化引擎 Prettier 2.8.8 尚未加载');
  }
  const parser = parserForPath(path);
  if (!parser) {
    throw new Error('当前文件类型暂不支持格式化（支持 HTML/CSS/SCSS/LESS/JS/JSX/TS/TSX/JSON/JSON5/Vue）');
  }
  const pluginList = Array.isArray(plugins)
    ? plugins
    : [plugins.babel, plugins.html, plugins.postcss].filter(Boolean);
  if (pluginList.length === 0) {
    throw new Error('格式化引擎缺少解析器插件');
  }
  const input = String(source === undefined || source === null ? '' : source);
  try {
    const content = prettier.format(input, {
      parser,
      plugins: pluginList,
      printWidth: 100,
      tabWidth: 2,
      useTabs: false,
      semi: true,
      singleQuote: false,
      bracketSpacing: true,
      endOfLine: 'auto'
    });
    return { content, parser };
  } catch (e) {
    const loc = e && e.loc && e.loc.start ? e.loc.start : null;
    const where = loc ? '（第 ' + loc.line + ' 行，第 ' + ((loc.column || 0) + 1) + ' 列）' : '';
    const message = e && e.message ? String(e.message).split('\n')[0] : '语法错误';
    throw new Error('格式化失败' + where + '：' + message);
  }
}
