/**
 * 项目模板：新建项目时由 Web 侧直接写入文件，
 * 原生侧只负责创建目录与 project.json。
 */

export const TEMPLATES = [
  {
    id: 'blank',
    name: '空白页面',
    desc: '最简 HTML 文档，适合从零开始。',
    files: {
      'index.html': `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>无标题文档</title>
</head>

<body>
</body>
</html>
`
    }
  },

  {
    id: 'landing',
    name: '产品落地页',
    desc: 'Hero + 特性卡片 + 页脚，可直接改成宣传页。',
    files: {
      'index.html': `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>垒页台 - 产品落地页</title>
  <link rel="stylesheet" href="css/style.css">
</head>
<body>
  <nav class="nav">
    <div class="logo">垒页台</div>
    <div class="links"><a href="#features">功能</a><a href="#start">开始</a></div>
  </nav>

  <header class="hero">
    <h1>让想法<br>立刻上线</h1>
    <p>从一张白纸到可访问的网页，只需要几分钟。</p>
    <a class="cta" href="#start">免费开始</a>
  </header>

  <section id="features" class="features">
    <article class="feature">
      <h3>所见即所得</h3>
      <p>点选元素即可修改样式，改动直接落到源码。</p>
    </article>
    <article class="feature">
      <h3>实时预览</h3>
      <p>手机、平板、PC 三种尺寸随时切换。</p>
    </article>
    <article class="feature">
      <h3>离线可用</h3>
      <p>所有项目保存在设备本地，随时随地继续创作。</p>
    </article>
  </section>

  <footer class="footer">
    <p>© 2026 垒页台. 用垒页台WebPro 制作。</p>
  </footer>
</body>
</html>
`,
      'css/style.css': `* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: -apple-system, "HarmonyOS Sans SC", "PingFang SC", sans-serif;
  color: #10141c;
  background: #fff;
}
.nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 24px;
  border-bottom: 1px solid #eef1f5;
}
.logo { font-weight: 800; letter-spacing: 1px; }
.links a { margin-left: 18px; color: #5b6474; text-decoration: none; font-size: 14px; }
.hero {
  padding: 88px 24px 72px;
  text-align: center;
  background: radial-gradient(circle at 50% 0%, #e7efff, #fff 62%);
}
.hero h1 { margin: 0; font-size: 46px; line-height: 1.15; letter-spacing: -1px; }
.hero p { margin: 18px 0 28px; color: #5b6474; font-size: 16px; }
.cta {
  display: inline-block;
  padding: 12px 26px;
  border-radius: 999px;
  background: #2f6bff;
  color: #fff;
  text-decoration: none;
  font-weight: 600;
}
.features {
  display: grid;
  gap: 16px;
  padding: 48px 24px;
  max-width: 960px;
  margin: 0 auto;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
}
.feature {
  border: 1px solid #eef1f5;
  border-radius: 14px;
  padding: 22px;
}
.feature h3 { margin: 0 0 8px; font-size: 17px; }
.feature p { margin: 0; color: #5b6474; font-size: 14px; }
.footer {
  padding: 28px 24px;
  text-align: center;
  color: #8a93a3;
  font-size: 13px;
  border-top: 1px solid #eef1f5;
}
`
    }
  },
  {
    id: 'vue',
    name: 'Vue 3 (CDN)',
    desc: '通过 CDN 引入 Vue 3，直接写组件，无需构建。',
    files: {
      'index.html': `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Vue 3 应用</title>
  <link rel="stylesheet" href="css/style.css">
</head>
<body>
  <div id="app">
    <h1>{{ title }}</h1>
    <p>点击次数：{{ count }}</p>
    <button @click="inc">+1</button>
  </div>
  <script src="https://unpkg.com/vue@3/dist/vue.global.prod.js"></script>
  <script src="js/app.js"></script>
</body>
</html>
`,
      'css/style.css': `body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  font-family: -apple-system, "HarmonyOS Sans SC", sans-serif;
  background: #eef6f0;
  color: #123;
}
h1 { margin-bottom: 6px; }
button {
  border: 0;
  border-radius: 8px;
  padding: 8px 18px;
  background: #42b883;
  color: #fff;
  font-size: 15px;
}
`,
      'js/app.js': `const { createApp, ref } = Vue;
createApp({
  setup() {
    const title = ref('Hello Vue 3');
    const count = ref(0);
    const inc = () => { count.value += 1; };
    return { title, count, inc };
  }
}).mount('#app');
`
    }
  },
  {
    id: 'react',
    name: 'React 18 (CDN)',
    desc: '通过 CDN 引入 React 18，使用 createElement 写法，无需构建。',
    files: {
      'index.html': `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>React 应用</title>
  <link rel="stylesheet" href="css/style.css">
</head>
<body>
  <div id="root"></div>
  <script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
  <script src="js/app.js"></script>
</body>
</html>
`,
      'css/style.css': `body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  font-family: -apple-system, "HarmonyOS Sans SC", sans-serif;
  background: #eaf3fb;
  color: #0f1b2a;
}
button {
  border: 0;
  border-radius: 8px;
  padding: 8px 18px;
  background: #087ea4;
  color: #fff;
  font-size: 15px;
}
`,
      'js/app.js': `const e = React.createElement;
const { useState } = React;

function App() {
  const [count, setCount] = useState(0);
  return e('div', { style: { textAlign: 'center' } },
    e('h1', null, 'Hello React 18'),
    e('p', null, '点击次数：' + count),
    e('button', { onClick: () => setCount(count + 1) }, '+1')
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(e(App));
`
    }
  }
];

export function findTemplate(id) {
  for (const t of TEMPLATES) {
    if (t.id === id) {
      return t;
    }
  }
  return TEMPLATES[0];
}
