# 垒页台WebPro —— 鸿蒙上的网页工作台


> 更新时间：2027-01-01 · **离线版 1.4.3**（versionCode 1400300）
> 1.4.3：**修复直板机没有「属性」入口**——横屏紧凑布局会隐藏顶部工具按钮，而底部图标栏没有属性入口，属性抽屉只能从窗口菜单打开；现在底部图标栏新增「⚙ 属性」，打开/关闭属性抽屉并高亮当前状态（手机横屏 844×390 布局探针验证可见，抽屉 310px 完整滑入屏幕）；竖屏顶部「属性」按钮改为不收缩，文件名自动让位，360/320 宽度下仍保持 36px 可点击宽度；空白模板小贴士同步写成「属性」面板。测试 78/78；2in1 模拟器安装启动和原有属性面板回归正常；手机尺寸由 Edge 布局探针验证，尚未真机手测。
>
> 1.4.2：**空白模板引导补全（修复空白页无文字、无主题色时卡住）**——没有可编辑文字时，引导标题改为「先加一个标题（h1）」，按钮「✎ 插入 h1 标题并开始改字」会直接在空白页插入带样式的 h1 与示例正文，选中 h1 并自动进入内联编辑（插入动作可撤销）；没有主题色时，颜色步骤仍显示 8 个起始色板，点任意色块会把首个标题设成该颜色并识别为项目主色，之后可继续整页换色/撤销/重做；同步更新空白模板小贴士。测试 78/78；2in1 模拟器用空白模板实测：插入 h1 后日志确认 `inline edit: started id=e7 tag=H1`，点莓果红生成 `#E11D48` 主题色，撤销后主色消失、重做恢复，再点松石绿整页替换为 `#0F766E`。
>
> 1.4.1：**新手引导重做为自适应聚光教练（修复横屏教学遮挡属性面板/纯文字看不懂）**——移除遮挡操作的固定浮层；改为全屏聚光暗场 + 目标高亮呼吸圈 + 跟随实际控件位置自动避让的气泡箭头；横屏/竖屏/宽屏/手机根据目标与视口重新计算位置并每180ms跟随滚动/键盘变化；文字步骤自动选中纯文本并直接进入内联编辑；颜色步骤自动打开属性抽屉并滚动聚光真正的项目主色色板；图片步骤聚光“从设备选择图片替换”按钮（无图片的模板可直接跳过）；预览/导出步骤把按钮和真实入口对应起来；每一步配 CSS 迷你动画（模板卡片漂浮、文字打字光标、色点弹跳渐变笔刷、图片太阳山景翻转、页面扫描线、导出勾选 ZIP 弹出）、步进圆点动画、欢迎弹窗改为 6 张可视化卡片；步骤说明改短；支持 prefers-reduced-motion。测试 77/77；2in1 模拟器实测气泡位于正文右侧不遮目标、自动内联编辑启动。
>
> 1.4.0：**无代码可视化编辑 + 教学层**。①第 4 项无代码编辑：属性面板新增「简易编辑·不用写代码」——项目主色一键更换（自动识别 CSS 设计令牌/强调色，8 套色板整页替换并保留 rgba 透明度）、文字/背景快速色板、内边距/外边距/圆角/gap 滑杆、图片从设备选择并自动复制到项目 assets/、预览双击或按钮内联改字（纯文本元素，Enter 保存/Esc 取消）、跨文件可视化撤销/重做（20步）；导出前自动检查清单：缺图片/缺样式脚本/链接目标/标题/viewport/占位链接/alt/外部资源/项目体积，问题分级并仍可继续导出。②第 3 项教学层：首次欢迎 + 6 步新手引导（选模板→改文字→换主色→换图片可选→预览→导出），按项目保存进度与学习记录，模板专属小贴士，状态栏「新手引导」与帮助菜单入口，关键错误改为用户可读提示。新增 `palette-core.js`、`export-check-core.js`、`guide-core.js`；原生桥接 `image.importStart`；测试 77/77；2in1 模拟器实测欢迎/引导、内联改字启动、主色替换/撤销/重做、导出前检查通过；权限仍仅 FILE_ACCESS_PERSIST 无 INTERNET。
>
> 1.3.1：**低版本系统兼容修复（解决 AGC 安装检测报 old sdk version in device）**——`compatibleSdkVersion` 由 26.0.1 降为 **5.0.0(12)**（minAPIVersion=12），targetSdkVersion 保持 26.0.1；API26 才有的 `uiMaterial` / `ImmersiveMaterial` / `Toggle.systemMaterial` 不再放在字段初始化器里，改为运行时检查 `deviceInfo.sdkApiVersion >= 26` 且 `isImmersiveMaterialSupported()` 后初始化，旧系统代码/拆分/实时视图切换走普通圆角实色胶囊回退，避免启动崩溃；`productModelAlias`（API14+）在低版本返回空串。功能同 1.3.0（原生 ArkTS 模板中心 2.0 + 原生项目版本快照 + 结构化补丁冲突卡片）；测试 73/73；模拟器 API26 安装启动验证通过。旧 1.3.0 产物留档。
>
> 1.3.0：**模板中心 2.0（原生 ArkTS）+ 原生项目版本快照**。① 4 套新原创离线响应式模板（个人作品集 portfolio / 个人简历 resume / 产品定价 pricing / 活动邀请页 event），连同 blank、landing 共 6 套；新增原生 ArkUI `TemplateCenter`（分类筛选、搜索、预览图、教学要点、项目命名并创建），模板正文在 rawfile/webide/templates/，目录/教学元数据在 `ets/templates/TemplateCatalog.ets`，`WebStudioService` 直接读取 rawfile 写入项目；Web 新项目对话框和文件菜单可打开。② 原生 ArkTS `ProjectVault` + `SnapshotCenter`：离线保存项目文本文件版本快照（最多20个/项目，8MB上限），原生行级 LCS diff 对比当前、变更文件与增删行预览，一键恢复（写回/删除快照外文本；二进制/依赖目录保持不动）；删除项目/移除外部项目同步清理快照；文件菜单→项目版本快照（原生 ArkTS）打开。③ 离线 Git 补丁应用结果改为结构化卡片：已写回文件列表、冲突文件+原因、处理提示；另含备份提醒。测试 72/72，模拟器实测模板中心/快照对比/恢复；权限仍仅 FILE_ACCESS_PERSIST 无 INTERNET。
>
>
> 1.2.2：**冷启动加载页焕新**——系统启动图标改为 288px RGBA 圆角深色图标，启动窗口背景统一为深色 `#070B16`；ArkUI 首帧先渲染启动动效：圆角黑色图标卡片弹出，三张彩色玻璃页面依次从不同方向弹入，叠合后交叉淡入真实 05 彩色玻璃图标，品牌文字随后浮现；动效结束后才挂载 WebView，避免首次初始化阻塞主线程吞掉动画。2in1 模拟器（MateBook Pro API 26）逐帧截图确认动画可见；自动化测试 70/70，权限仍仅 `FILE_ACCESS_PERSIST` 无 `INTERNET`。
>
> 1.2.1（版本编号修正）：上一线上版本为 1.1.2；此前把后续版本误续为 1.1.3~1.1.11，命名容易与旧版本混淆，现统一为 **1.2.1 / versionCode 1200100**（高于 1.1.2 的 1100200），功能内容与 1.1.11 相同。包含：修复删除项目/移除外部项目时调用 `removeSyncBaseline` 一并删除 `filesDir/sync-baselines/<projectId>.json`，避免遗留已删除项目的文本副本（与隐私政策一致）；2in1 模拟器实测删除测试项目后验证基线目录为空。另完成 1.1.10 的 UI 回归：语法检查、Prettier 格式化、项目级搜索/替换二次确认、离线同步基线/生成补丁/复制补丁均已实测通过。
>
> 1.1.10：**离线双向同步（Git 兼容补丁）**——文件菜单新增「离线同步（Git 补丁）…」，不申请网络权限：在应用沙箱保存当前项目文本文件的同步基线；修改后可生成标准 unified diff 并复制到剪贴板，桌面仓库用 `git apply` 应用；也可把桌面 `git diff` 的补丁粘贴回来应用（支持修改/新增/删除，逐文件上下文冲突检测，冲突文件不写入；无冲突应用后自动更新基线）。同步基线仅保存在应用沙箱、从不上传；隐私政策补充该本地基线说明。核心为原创 `patch-sync-core.js` + vendored jsdiff 5.2.0（BSD-3-Clause，LICENSE 随包并在开源许可弹窗显示）。仅处理文本类文件（≤512KB/文件、≤500 文件、≤8MB），二进制和大文件仍走 zip 传输；这是离线无网络版本的 Git 兼容双向补丁流程（不是联网克隆/推送）。
>
> 1.1.9：**内置 Prettier 2.8.8 格式化**（工具菜单 →「格式化当前文件（Prettier）」）——支持 HTML/CSS/SCSS/LESS/JS/JSX/TS/TSX/JSON/JSON5/Vue（按 PRETTIER 解析器），默认 tabWidth=2、printWidth=100、单引号关闭、分号开启、保留原换行风格；使用最小 diff 写回编辑器并自动保存（走原子保存），语法错误时提示行列且不改文件。Prettier 采用 **MIT** 许可（含 LICENSE 随包，开源许可弹窗新增 Prettier 声明；格式化的 JS 解析器同时用于增强格式化前语法错误定位）。这是离线版首个第三方格式化依赖，来源 unpkg `prettier@2.8.8`，各文件 SHA-256 记录在工作区交接摘要。
>
> 1.1.8（Lint 第一步）：**当前文件基础语法检查**——工具菜单新增「检查当前文件语法」：HTML 做标签栈匹配/结束标签与注释闭合检查（跳过 script/style 内容与 void 标签）；CSS 检查注释与花括号配对（忽略字符串内符号）；普通 JS 做 `new Function` 严格语法检查。结果以 `路径:行:列 + 说明` 列表展示，发现问题同时写入控制台 warn；仅作开发辅助，不替代完整 Linter，TS/JSX/模块脚本会跳过 JS 语法检查，避免误报。原创纯 JS `syntax-check-core.js`，无第三方依赖。
>
> 1.1.7：**原子保存**——`writeText` 先写同目录 `.ws-save-*` 临时文件并 `fsyncSync`，再用 `renameSync` 覆盖目标；任何阶段失败则清理临时文件并回退到直接写入（再 fsync）；文件树忽略 `.ws-save-*` 残留。覆盖文件编辑保存、项目元数据、设置/授权登记等全部文本写入；这也是项目级批量替换写回的安全基础。
>
> 1.1.6：**项目级查找与替换**——编辑/查找菜单新增「项目中查找/替换…」（`Ctrl+Shift+F`），可对当前项目内明确的文本类文件（HTML/CSS/JS/TS/JSON/MD/SVG 等；每个 ≤512KB，最多 500 个 / 8MB）逐行搜索，支持区分大小写、正则，结果带 `路径:行:列` 与片段并可点击定位。替换全部需要二次确认（按钮变「确认替换」），执行后直接写入原文件并重新载入当前文件/刷新预览；结果达到上限时禁止批量替换，防止不完整替换。核心为原创纯 JS `js/project-search-core.js`，不引入第三方依赖。同时修复：当前打开的项目被删除/移除后先保存并清空状态重载，避免继续写入失效路径。
>
> 1.1.5：**真实项目文件夹**——在支持系统文件夹选择器的设备（2in1/PC 等）上，项目列表/站点菜单新增「打开已有文件夹…」：通过系统文件夹选择器主动授权真实项目目录后**原地读取、编辑、保存与预览**，不复制到沙箱、不向项目写入 project.json。URI 与授权保存在 `filesDir/external-projects.json`，下次启动调用 `fileShare.activatePermission` 重新激活并恢复会话；`fileUri.FileUri(uri).path` 转成路径后调用文件 API。外部项目会跳过 `.git / node_modules / oh_modules / dist / build / .hvigor / .idea` 等目录，避免把依赖树扫进文件树；列表标“外部文件夹”，删除按钮变“移除”，只删应用授权记录、**绝不删除原文件夹**。手机等不支持 `SystemCapability.FileManagement.UserFileService.FolderSelection` 的设备隐藏入口并提示用「导入 zip 项目/从手机文件打开」。隐私政策/用户协议更新为 2026-12-29，说明真实项目文件夹的授权与原地读写，同意版本同步变更。
>
> 1.1.4 / 1.1.3：**应用图标自定义**——默认 `05 彩色玻璃`（默认 foreground/background/startIcon 与 iconMode 均为 05）；设置 →「应用图标」可选五套分层图标固定使用，或「跟随系统深浅色」（浅色用 `03 浅色`、深色用 `05 彩色玻璃`），使用 API 26 `alternateIcons` + `bundleManager.setAlternateIcon`，偏好存 `iconMode` 的 `filesDir/icon-mode.json`。
>
> 1.1.2 基础：已获华为审核通过的 `FILE_ACCESS_PERSIST` ACL 权限和成品文件夹系统选择器；同时延续 1.1.1 的公共功能 —— 会话恢复与未保存草稿、本地历史快照、组件面板（4 组 18 个，可点击/拖放插入）、设置弹窗（外观/应用图标/文件夹/隐私与协议/开源许可/关于）、站点=文件夹管理、导出到成品文件夹、CSS 设计器直接编辑源码、新建重名项目修复、保存「已保存」反馈、横屏显示当前项目名、浅色主题代码对比度修复。
>
> 离线版**只声明一个本地文件权限** `ohos.permission.FILE_ACCESS_PERSIST`（已获 ACL 批准；从 API 12 起为 normal / system_grant，用于保存用户主动选择的成品文件夹/真实项目文件夹的访问授权）；**不申请 `ohos.permission.INTERNET`**，也不申请位置、通讯录、相机、麦克风、公共存储读写等其他权限。没有系统浏览器预览、LocalPreviewServer 回环 HTTP 预览、Vue/React CDN 模板；应用内新建项目保存在应用沙箱，真实项目可通过系统选择器在 2in1/PC 原地编辑，成品目录默认为应用沙箱 output。应用内浏览器保留（仅 `app://` 本地页面）。

垒页台WebPro 是一个运行在 HarmonyOS 上的轻量网页开发环境：**代码编辑 + 实时预览 + 设计视图点选改样式 + 项目/文件管理 + zip 导入导出**，全部离线可用。

> 应用显示名：`垒页台WebPro`
> 包名：`com.leiyetai.webpro`
> 上架准备与待办清单：`D:\WebStudioDev\store-assets\华为应用市场上架教程与待办清单.md`
> 应用图标：黑色底，白色三层叠页/台阶几何图形（原创，不使用字体或第三方素材）

> 构建基线：DevEco Studio 26.0.1.450 · HarmonyOS SDK API 26（`26.0.1`）· ArkTS + ArkUI Stage 模型
> 支持设备形态：手机 / 平板 / 2in1（一套响应式布局）

---

## 1. 功能一览（当前已实现）

| 模块 | 能力 |
| --- | --- |
| 项目管理 | 新建项目（2 套离线模板）、打开、删除、最近项目记忆、zip 导入 |
| 文件管理 | 树形浏览、新建文件/文件夹、递归目录、按扩展名识别 |
| 代码编辑 | CodeMirror 5 内核：HTML/CSS/JS 高亮、行号、括号匹配、自动闭合标签、查找替换、Ctrl+S 保存、700ms 自动保存、**代码提示**（HTML 标签/属性、CSS 属性、JS 关键字，输入时自动弹出，Ctrl+Space 手动触发）、**长按选词/整行（不弹键盘）+ 选区把手拖动 + 复制/剪切/全选/粘贴/撤销/重做/键盘 工具条**（系统剪贴板）；**内置可拖动/缩放的悬浮键盘** |
| 键盘快捷胶囊 | 代码输入浮窗出现时，插入快捷键上移浮为原生沉浸光感胶囊，位于代码输入浮窗上方且不重叠；顶部一行切换 HTML/表单/模板/Bootstrap/jQuery 等分类，下面一行是当前分类的 H1/H2/段落/… 快捷按钮，均可横向滚动；直板机竖屏同样显示；深色主题下胶囊文字用白色；点按分类切换，点按快捷标签直接插入到浮窗光标处，键盘不收起 |
| 弹窗沉浸光感 | 代码输入浮窗、新建项目弹窗使用 Web 毛玻璃（`backdrop-filter` 背景模糊 + 半透明渐变 + 高光边框）；顶部模式按钮与键盘快捷胶囊使用原生官方 `systemMaterial(ImmersiveMaterial)` |
| 实时预览 | `app://` 虚拟站点，支持相对路径、ES Module、图片、字体；**打开或新建 HTML 时预览自动切换到当前 HTML**；CSS/JS 改动自动重载当前预览页；**启动默认“自适应”**；手机/平板/2in1 三种尺寸切换时按对应页面宽度渲染并**铺满整个预览区**（不再缩成整机小窗）；**页面内容缩放（网页内缩放）**：双指捏合或工具栏 − / 百分比 / ＋（25%–500%），只缩放网页内容，不缩放预览区 |
| 应用内浏览器 | 预览工具栏“浏览器”按钮或查看菜单打开全屏浏览器视图：地址条、刷新、返回；`iframe` 用 `app://` 加载当前项目页面，不跳出应用；打开前自动保存 |
| 设计视图 | 点选预览元素 → 编辑器定位到源码行并高亮；属性面板可改文本、id/class、链接、图片、字号/颜色/内边距/对齐/圆角/宽高；改动**精确写回源码**（按属性偏移替换，不重排格式）；class 属性自动去首尾空白并折叠连续空格，避免产生尾空格 |
| 属性检查器 | 预览点选 **或代码光标所在元素** 都会反馈到属性面板：格式（标签切换）、id/class/标题、href/target、内容、加粗/斜体/居中、字号/颜色/间距等内联样式 |
| 控制台 | 预览页 `console.*` 与未捕获异常回流到控制台面板；横屏/桌面点击「控制台」展开；**竖屏不显示控制台**，预览工具栏原位置改为 CSS 设计器 |
| 导出 | 项目打包 zip 保存到系统文件选择器 |
| 主题 | 深色 / 浅色切换并记忆；**系统状态栏、底部手势导航区域背景也随主题切换**（Web 调原生 `theme.set` → `setWindowSystemBarProperties` + `setWindowBackgroundColor`）；底部小白条（navigationIndicator）**已完全隐藏**，返回主页/返回桌面改为从屏幕最底边上滑；同时 App 内容底部保留 28px 安全区（操作按钮不会被上滑手势区覆盖，避免误触） |
| 离线 | 不申请 `ohos.permission.INTERNET`，不接入网络/CDN；预览仅加载项目自身与被应用内嵌的资源，适用于单机工具场景 |
| 首次启动隐私同意 | 首次启动弹窗明确提示阅读《隐私政策》和《用户协议》，可查看本地协议全文；点击“同意并继续”后才加载项目，点击“不同意，退出应用”则退出并保持门禁；同意状态保存在本地，更新协议版本后重新提示。帮助菜单也可再次查看两份协议。 |
| 会话恢复 / 未保存草稿 | 记住上次打开的标签页（openFiles / activePath）和还没保存成功的编辑器草稿（localStorage `ws.session.v1`）；重启应用后自动恢复仍然存在的标签页，并把未落盘的内容恢复出来（超过 512K 字符的超大文件不存草稿）；保存成功即清除草稿。 |
| 视图切换按钮 | 顶部“代码 / 拆分 / 实时视图”由原生 ArkUI Toggle 覆盖层显示，开启 API 26 官方沉浸光感（`module.json5` 的 `ohos.arkui.UIMaterial.state=enable` + 组件 `systemMaterial(ImmersiveMaterial)`）；Web 侧按钮仅保留占位并隐藏，原生按钮与 Web 模式双向同步；三个按钮宽度按 Web 实际按钮宽度比例分配，标签单行居中显示（修正“实时视图”换行） |
| 竖屏布局 | 手机/竖屏：单栏 + 文件树/属性抽屉；**拆分模式下预览区在上、代码区在下**（操作代码时离键盘更近），代码状态栏（文件、行号、字数、保存状态）移到最底部（代码区下方）；预览工具栏只保留设备、缩放、浏览器和 CSS 设计器；CSS 设计器以底部弹窗打开，控制台隐藏 |
| 直板机横屏 | 手机横屏自动旋转（EntryAbility `orientation: auto_rotation`）：复用折叠屏顶部文件/编辑/查看等菜单栏、模式栏和 HTML/表单/模板插入栏；左侧先留一条窄安全列（避开中置挖孔），**图标工具栏移到代码区下方横向排列**；中央左代码右实时视图（代码占 7/12，预览占 5/12）+ 右侧文件/CSS/DOM/代码片段面板（约 188px）；代码的“第 1 行，第 1 列/字数/已保存”状态信息移到**左下安全列底部**；CSS 设计器为从顶到底的右侧浮窗；属性检查器改为“窗口→属性面板”右侧滑出；预览工具栏只保留设备/缩放 |
| 设备形态识别 | 原生 `device.profile` 读取 `deviceInfo.deviceType`、`marketName/productModel`、`display.isFoldable/getFoldStatus/getFoldDisplayMode` 与屏幕尺寸，折叠状态变化推送给 Web；Web 侧按华为折叠机型和屏幕形状归类：**正常手机/折叠外屏/小折叠 → 手机布局；阔折叠内屏、平板、2in1、三折叠、未知 16:9~4:3 折叠屏 → 阔折叠内屏布局；Mate X 系大折叠内屏 → 大折叠组**。平板/阔折叠等宽内屏设备竖屏复用手机竖屏界面；大折叠内屏目前先进入折叠屏内屏 DW 基线（Mate X8 虚拟机 2340×2424 已准备）；2in1 暂按平板；`data-fold` 等半折叠状态字段已预留 |
| 大折叠/阔折叠半折叠（悬停） | 大折叠内屏（`large-inner`）、阔折叠/平板/三折叠等宽内屏（`wide-inner`）在拆分模式、已开始折叠时启用，并用官方折痕数据/实际屏向判断转轴：**只有转轴沿 x（横向折痕）才进入半折叠；阔折叠横屏为竖向折痕，不进入；大折叠横屏进入、竖屏不进入**。通过 `display.on('foldAngleChange')` + `FoldStatus` 触发，有角度时以角度为准，半折叠要求角度在 `(10°, 170°)`（两端各留 10° 框量），避免接近展开时因 178°~179° 读数卡住；`data-half-fold` 切换后，**上半屏左侧为预览框、右侧为属性面板**（预览框左/上贴边，右边缘保持进入前的相对位置），其余整个界面移动到下半屏。阔折叠竖屏为手机竖屏界面，预览保持满宽、属性面板作为右上浮层，避免与竖屏模式冲突；大折叠横屏为预览/属性左右并排。使用 View Transitions 和原生模式栏 ArkUI 动画；进入时收起代码浮窗/悬浮键盘/菜单；半折叠属性面板固定 50vh，右上角 × 可关闭，窗口菜单/顶部属性按钮可重开；代码浮窗上方快捷键胶囊与代码输入浮窗统一底色和高光渐变（深色深灰毛玻璃、浅色浅灰底，浅色主题代码浮窗不再纯白）；半折叠打开代码输入浮窗/键盘时原生“代码/拆分/实时视图”模式栏自动隐藏，关闭后恢复；Mate X8 模拟器已实测，真机 Pura X Max 横屏已确认不触发 |

| 横屏布局（桌面软件风格） | 菜单栏（文件/编辑/查看/插入/工具/查找/站点/窗口/帮助、右侧“标准”工作区）→ 居中视图栏（代码/拆分/实时视图）→ 插入栏（HTML/表单/模板/Bootstrap 组件/jQuery Mobile/jQuery UI/收藏夹 + 图标快捷栏）→ 左侧图标栏 → 中间上预览下代码 → 右侧文件/CSS 设计器/DOM/代码片段面板 → 底部属性检查器 |
| CSS 设计器 | 右侧面板“CSS 设计器”页签：列出当前 HTML 的 `<style>` 内联样式和 `<link rel=stylesheet>` 引用的本地 CSS 文件；**＋ 添加样式源** 可新建内联 `<style>`、创建并链接新 CSS 文件、或链接现有 CSS；选择来源和规则后，以属性表单编辑（颜色/字体/尺寸/边距/边框等，支持添加/删除/改值），修改精确写回内联样式块或 CSS 文件；**属性输入实时同步代码与预览**，长度属性带“单位”下拉（px/%/em/rem/vw/vh），常见属性带示例占位符和枚举候选，代码区改动也会自动刷新设计器；**直板机竖屏**通过预览工具栏“CSS设计器”按钮以底部弹窗打开，弹窗内保留源/选择器/属性三段和添加源流程，关闭后恢复编辑器与原生标题栏 |

### 内置模板
- 空白页面（最简 HTML 文档）
- 产品落地页（Hero + 特性 + 页脚）

### 桌面软件风格横屏布局（阔折叠 / 平板横屏）

判断条件由 `computeLayout()` 计算：宽度 ≥ 600、记录的最大可用高度 ≥ 420、且宽 > 高。用“记录过的最大高度”避免软键盘弹出压缩视口时布局来回跳变；手机竖屏仍是原来的简洁 UI。

布局与各区域对应关系：

| 区域 | 垒页台WebPro 实现 |
| --- | --- |
| 顶部菜单栏 | 文件(F) / 编辑(E) / 查看(V) / 插入(I) / 工具(T) / 查找(D) / 站点(S) / 窗口(W) / 帮助(H)，右侧“标准”工作区标识 |
| 视图栏 | 居中显示 代码 / 拆分 / 实时视图 |
| 插入栏 | 页签：HTML / 表单 / 模板 / Bootstrap 组件 / jQuery Mobile / jQuery UI / 收藏夹；下方图标行左侧为文档快捷操作（项目、新建、打开、保存、撤销/重做、剪切/复制/粘贴、查找/替换、主题、控制台），右侧为当前页签的插入按钮 |
| 左侧图标栏 | 文件、CSS 设计器、DOM、代码片段、应用注释、删除注释、控制台、悬浮键盘、主题；每个按钮带中英文标签（如 `＋ 应用注释`、`－ 删除注释`） |
| 中间设计/代码区 | 拆分模式下上预览（实时视图）下代码编辑器 |
| 右侧面板 | 文件树、CSS 设计器、DOM 元素树、代码片段 |
| 底部属性检查器 | 代码光标所在元素或预览点选元素的属性；格式下拉可改标签（p/h1..h6/div…），可改 id/class/title/href/target、文本内容、快速样式按钮、字号/颜色/边距/圆角/宽高 |

### CSS 设计器

右侧面板切到 `CSS 设计器`（标题为 `源 Sources` / `选择器 Selectors` / `属性 Properties`）：

- **源 Sources**：`当前 HTML` 的内联 `<style>` 块（`内联样式 1/2…`）以及 `<link rel="stylesheet" href="...">` 引用的本地样式表文件；如果当前打开的是 `.css` 文件，则直接以该文件为源。右上角 **＋ 添加样式源** 支持三种方式：在页面内新建 `<style type="text/css">`、创建新的 `.css` 文件并自动插入 `<link>`（可指定项目内路径，默认 `css/style.css`）、从项目里选择尚未链接的现有 CSS 文件加入；添加后自动保存、刷新预览并选中新源。
- **选择器 Selectors**：解析当前源的 CSS 规则并列出（显示选择器与规则数量），`@media` 等嵌套 at-rule 内的规则也会展开并标注（如 `@media (max-width:600px) → .bar`）。顶部有**筛选框**（按选择器/媒体查询过滤）、**＋ 新建规则**（输入 `.card` 之类选择器后追加空规则）和 **－ 删除规则**（删除当前选中规则）。
- **属性 Properties**：选中规则后显示所有声明，逐项可改值、可删除；颜色类属性（color / background-color / border-color 等）右侧带**取色器**（可选色，也可手输 hex/rgb）。属性区顶部有**分类页签**：`全部 All / 布局 Layout / 文本 Text / 背景 BG / 边框 Border / 其它 Other`——选“全部”时现有属性按分类分组显示（带分组标题）；选某个分类时只显示该分类已有属性，底部“添加属性”的下拉也只列出该分类的属性，不用再从上往下翻整个大列表。下拉按 **布局 Layout / 文本 Text / 背景 Background / 边框 Border / 其它 Other** 分组，并以“中文（英文属性名）”双语显示（例如 `字号 (font-size)`）；已存在的声明也显示为“中文名 + 英文属性名”两行，避免手机上没有鼠标悬停时看不懂属性。
- 修改会**按源码偏移精确写回**（内联样式写回当前 HTML 的 `<style>` 块并保存；外部 CSS 写回对应文件），随后自动刷新预览；未打开的文件引用通过 `fs.read` / `fs.write` 处理。支持撤销。
- 限制：选择器/媒体查询改名、按当前选中元素自动高亮匹配规则暂未做。

代码提示：编辑器内输入标签名、属性、CSS 属性或 JS 关键字时自动弹出候选（也可按 `Ctrl+Space` / `Cmd+Space`），方向键选择、回车确认、Esc 取消。

### 应用注释 / 删除注释

左侧图标栏新增两个快捷按钮：

- **＋ 应用注释**：按上下文给选区（没选区时给当前行）加块注释——HTML 标签用 `<!-- -->`，CSS 文件/HTML 内 `<style>` 用 `/* */`，JS 文件/HTML 内 `<script>` 也用 `/* */`；已经是注释时不会重复添加。
- **－ 删除注释**：移除选区/当前行的注释标记；JS 兼容旧的 `//` 行注释；没有注释时给出提示。
- `编辑(E)` 菜单里也有同名菜单项；`Ctrl+/` 使用同一套上下文切换注释。

### 中英文双语

由于手机端没有鼠标悬停，可能看不到 `title` 提示，所以关键界面直接做了中英双语：

- 左侧图标栏：图标 + 中文 + 英文三行（如 `＋ 应用注释 Comment`、`－ 删除注释 Uncomment`）。
- 顶部文档快捷栏：每个按钮为“图标 + 中文 + 英文”三行（如 `保存 Save`、`撤销 Undo`）。
- CSS 设计器：分组标题双语，属性名“中文 + 英文两行”，新增属性的下拉为 `中文 (english-property)`。
- 菜单栏保留 `文件(F)` 等助记符形式。

### 预览缩放与代码长按复制

- **预览缩放**：缩放的是**预览页面内容**（相当于浏览器页面缩放），预览窗口/设备框大小不变。在预览区（iframe 内或舞台空白处）双指捏合，或点工具栏 `−` / 百分比 / `＋`，范围 25%–500%，点百分比重置为 100%。页面会按缩放比例重新排版：缩小能看到更大的布局范围，放大可看文字细节；滚动使用页面原生滚动。
- **自适应**：`自适应` 设备模式下预览窗口填满整个预览区（不缩成小窗口）。页面内容溢出时，用双指缩小或点 `−` 即可看到更多/全部内容。
- **代码长按**：在编辑器里长按约 0.4 秒，选中手指下的单词（选中不足 2 个字符时选整行），**不会呼出系统键盘**；选中后显示两个蓝色选区把手，拖动把手可精确调整选区范围，长按后不松手拖动也能扩展选区。工具条：复制、剪切、全选、粘贴、撤销、重做、键盘（系统键盘）。复制/剪切通过原生 `clipboard.write` 写入系统剪贴板；读取系统剪贴板受 HarmonyOS 权限限制，读取不到时使用本应用最近一次复制/剪切的内容兜底。`编辑` 菜单里也有全选/复制/剪切/粘贴。
- **直接轻点编辑器**仍会正常定位光标并呼出系统键盘；长按只进入选择模式。
- **系统键盘 + 虚拟代码输入窗**：轻点代码区呼出系统键盘时，页面布局保持原样（不压缩、不移动代码/预览区），在键盘上方弹出“代码输入”浮窗；浮窗内是当前代码区内容的第二个 CodeMirror，支持行号、语法高亮、代码提示、自动闭合、长按选词/整行、选区把手、复制/剪切/全选/粘贴/撤销/重做工具条；内容与主编辑器实时同步并自动保存。浮窗打开时会暂停主编辑器的代码提示和选区工具，避免上下两套提示同时出现。原生监听 `keyboardHeightChange`，只把键盘高度传给 Web 用于定位浮窗；仍保留 `WebKeyboardAvoidMode.OVERLAYS_CONTENT` 和 `KeyboardAvoidMode.NONE`。键盘收起时浮窗自动关闭。提示：HarmonyOS 对自定义粘贴读取系统剪贴板有权限限制，读取不到时会退回本应用最近一次复制/剪切的内容；应用内复制粘贴可用，复制写入系统剪贴板不受影响。浮窗打开时，插入面板右半部分的 H1/H2 等快捷按钮会自动上移一行浮为原生沉浸光感胶囊（位于浮窗上方、不重叠），点按直接插入到浮窗光标处（键盘不收起）；代码输入浮窗和新建项目弹窗本身使用 Web 毛玻璃（背景模糊 + 半透明渐变）呈现沉浸光感。
- **内置悬浮键盘**：状态栏 `⌨ 悬浮` 按钮或 `窗口 → 悬浮键盘` 打开。键盘是页面内浮层，不触发系统键盘；按住标题栏可拖动，拖右下角可调整大小（宽高和位置记忆到 localStorage）；`123` / `符号` 切换数字与代码符号页，`⇧` 切大小写，含 Tab、Enter、退格、方向键、空格、`< > / = " ' : ; ( ) { } [ ] | \ + ? ! @ # $ % ^ & * - _ ~` 等。打开时编辑器光标可见（`fkb-open`），打字直接插入到光标处，不呼出系统键盘。

### 应用内浏览器

- **打开前自动保存**：点击浏览器入口时会先清掉自动保存计时器、等待正在进行的保存并调用一次保存；保存失败不会打开浏览器，避免预览到旧文件。
- **应用内浏览器**：预览工具栏“浏览器”按钮或“查看 → 在应用内浏览器打开”会隐藏 IDE，全屏打开带地址条、刷新、返回的浏览器视图（`iframe` 加载 `app://site/<projectId>/<页面>`）。不跳出应用；关闭后恢复原生标题栏与编辑器。
- **离线边界**：应用不申请 `ohos.permission.INTERNET`，系统浏览器打开、回环 HTTP 预览服务和 Vue/React CDN 模板已移除。Vue、React、CDN 资源以及其他外部网址都不会在预览中加载；如需使用请自行改为项目内本地文件。

---

## 2. 技术架构

```
┌──────────────────────── ArkUI 原生壳（entry/src/main/ets） ────────────────────────┐
│  pages/Index.ets      Web 组件 + 自定义协议注册 + JS 桥接注册 + 启动遮罩            │
│  service/WebStudioService.ets   项目/文件/压缩包 + JSON 化 dispatch（同步入口）     │
│  service/PreviewScheme.ets      app:// 虚拟站点：沙箱文件 + rawfile 内核资源        │
└───────────────────────────────────┬───────────────────────────────────────────────┘
                                    │  registerJavaScriptProxy('studio') → call()
┌───────────────────────────────────┴───────────────────────────────────────────────┐
│                     单个 ArkWeb 承载的 IDE 内核（resources/rawfile/webide）          │
│  index.html         三栏布局骨架 + CodeMirror 资源                                   │
│  js/app.js          启动、项目弹窗、文件树、标签、保存、设备预览、布局切换            │
│  js/bridge.js       window.studio.call 的 Promise 封装                              │
│  js/editor.js       CodeMirror 初始化、按扩展名切模式、差异替换、行定位               │
│  js/preview.js      srcdoc 渲染、console 注入、设计模式点选/悬停高亮                 │
│  js/design-core.js  纯函数：HTML 打标（data-ws-id）、元素↔源码偏移、属性/样式/文本编辑 │
│  js/props.js        属性面板（读取内联/计算样式，回写源码）                          │
│  js/css-core.js     CSS 规则解析、声明读写（CSS 设计器用）                           │
│  js/templates.js    项目模板                                                        │
│  js/session-core.js  纯函数：会话快照（openFiles/activePath）与未保存草稿校验        │
└──────────────────────────────────────────────────────────────────────────────────┘
```

### 三个关键设计

1. **单 WebView 一体化**：整个 IDE（编辑器/预览/面板）都在一个 ArkWeb 里，预览用同源 `<iframe srcdoc>`；原生只做文件与系统能力，避免三套 UI。
2. **`app://` 虚拟站点**：`customizeSchemes` + `onInterceptRequest` 把 `app://site/<projectId>/<path>` 映射到 `filesDir/projects/<id>/site/<path>`，把 `app://site/ide/<path>` 映射到 rawfile。这样 HTML 里的 `css/style.css`、`js/app.js`、ES Module、图片都能正常解析。
3. **设计视图源码保真**：渲染前用 `annotateHtml()` 给每个元素注入 `data-ws-id` 并记录标签起止偏移；点选时按 id 找回偏移；改样式只替换该标签的 `style` 片段，改文本只替换该元素的文本区间，**不会重排用户代码**。改动通过 `diffRange()` 以最小差异写回 CodeMirror，保留撤销历史。

### 桥接限定的处理

实测 ArkWeb 的**异步桥接方法**（`asyncMethodList`）返回 `Promise<string>` 时，JS 侧收到的是数字 `0` 而不是字符串。因此主入口改为**同步方法** `call(method, paramsJson)`，文件 I/O 直接走 `@ohos.file.fs` 同步 API；压缩包这类必须异步的操作改为「启动任务 + 轮询」：

```
zip.exportStart / zip.importStart  → 返回 taskId（同步）
zip.poll { projectId: taskId }     → { state: pending|done|error, message, data }
```

---

## 3. 目录结构

```
WebStudio/
├── build-profile.json5            # compatibleSdkVersion "26.0.1"
├── hvigorfile.ts / oh-package.json5 / hvigor/
├── AppScope/app.json5             # bundleName: com.leiyetai.webpro
├── entry/
│   └── src/main/
│       ├── module.json5           # deviceTypes: phone / tablet / 2in1
│       ├── ets/
│       │   ├── entryability/EntryAbility.ets
│       │   ├── pages/Index.ets
│       │   ├── service/{WebStudioService,PreviewScheme}.ets
│       │   └── common/Protocol.ets
│       └── resources/rawfile/webide/     # IDE 内核（离线打包）
│           ├── index.html
│           ├── css/app.css
│           ├── js/*.js
│           └── vendor/codemirror/*       # CodeMirror 5.65.18
├── tests/design-core.test.mjs      # Node 原生测试
├── tests/device-profile.test.mjs   # 设备形态/半折叠/转轴
├── tests/ui-core.test.mjs          # 注释上下文/CSS 单位提示/class 归一化
└── README.md
```

---

## 3.1 开源许可与品牌说明

- **CodeMirror 5.65.18**：MIT License，完整许可证文本已随包放在 `entry/src/main/resources/rawfile/webide/vendor/codemirror/LICENSE`，并可在 App 的 `帮助 → 开源许可` 中查看。
- **图标**：原创几何图形（黑色底 + 白色三层叠页/台阶），不使用字体或第三方图形素材；PNG 由 `D:\WebStudioDev\tools\make-leiyetai-icon.py` 生成。
- **名称**：应用显示名 `垒页台WebPro`，不再保留英文别名；应用内不使用 Adobe 或其他软件厂商的商标作为产品名称或宣传语。
- 本应用与 Adobe、Vue、React、Bootstrap、jQuery 等品牌没有关联或授权关系；相关名称仅用于描述功能或模板兼容性。
- 正式上架/商用前，仍建议对 `垒页台WebPro` 在第 9 类、第 42 类做商标检索，并准备软件著作权证书。

---

## 4. 构建

### 4.1 环境
- DevEco Studio 26.0.1（自带 hvigor 6.26 / node / ohpm）
- `DEVECO_SDK_HOME` 指向 SDK（默认 `D:\DevEcoStudio\sdk`）

### 4.0 本机目录约定（已迁到 D 盘）

C 盘空间紧张，工程、缓存、签名材料和模拟器数据都放在 D 盘：

| 内容 | 路径 |
| --- | --- |
| 应用工程 | `D:\WebStudioDev\WebStudio` |
| 构建/部署脚本 | `D:\WebStudioDev\tools` |
| 签名材料 | `D:\WebStudioDev\.sign` |
| hvigor / npm 缓存 | `D:\WebStudioDev\.hvigor-home`、`D:\WebStudioDev\.npm-cache` |
| 模拟器系统镜像 | `D:\HuaweiEmulator\system-image` |
| 模拟器实例（userdata 等） | `D:\HuaweiEmulator\instances` |

### 4.2 命令行构建

```powershell
$env:DEVECO_SDK_HOME='D:\DevEcoStudio\sdk'
$env:HVIGOR_USER_HOME='D:\WebStudioDev\.hvigor-home'
$env:npm_config_cache='D:\WebStudioDev\.npm-cache'

cd D:\WebStudioDev\WebStudio
node D:\DevEcoStudio\tools\hvigor\bin\hvigorw.js --mode module `
  -p product=default -p pageType=page assembleHap --no-daemon
```

产物：`entry/build/default/outputs/default/entry-default-signed.hap`（已内置签名配置，构建即签名）

> 说明：hvigor 会把自身依赖以软链接方式放进 `HVIGOR_USER_HOME`，因此需要可写目录；放在 D 盘可避免占用 C 盘。

也可以直接运行 `tools/build.ps1`（见下）。

---

## 5. 签名与安装

### 5.1 新包名后的签名状态（重要）

工程 bundleName 已改为 `com.leiyetai.webpro`。旧包名的 DevEco 自动签名 Profile（绑定 `com.webstudio.app`）已失效并备份为 `.sign/sign-config.json5.oldbundle.bak`；**新包名的调试自动签名已经生成**（`.sign/sign-config.json5`，2026-12-18 真机安装验证通过）。`build-profile.json5` 的 product `signingConfig` 指向 `default`，`tools/build.ps1` 会直接产出已签名 HAP。

- **真机调试**：当前可直接构建安装。若更换设备，请重新打开 DevEco Studio 26.0.1 → **文件 > 项目结构 > 签名配置** → 登录华为账号并重新自动生成签名文件（Profile 绑定设备 UDID）。
- **上架**：必须使用 Release 证书/Profile；按上架教程在顶部菜单 **构建 > 上传产品** 上传，用 AGC 云管理证书重签，或选择 Custom 使用自己的发布证书。**不要用调试签名直接提交正式版本。**
- `tools/build.ps1` 在没有新签名配置时只构建未签名 HAP，不会再回退到旧 Profile。
- 需要在旧包名下继续调试时，可手动恢复备份；但旧 Profile 不能用于 `com.leiyetai.webpro`。

### 5.2 旧调试签名材料

旧的 SDK OpenHarmony 调试证书、旧华为自动签名证书/Profile 仍保存在 `.sign` 和 `C:\Users\12634\.ohos\config` 下，仅对旧包名 `com.webstudio.app` 有效；旧包名的签名配置已备份为 `.sign/sign-config.json5.oldbundle.bak`。

```powershell
# 构建（调试自动签名已配好，产出已签名 HAP）
powershell -ExecutionPolicy Bypass -File D:\WebStudioDev\tools\build.ps1

# 安装 + 启动（真机需在线；地址以 hdc list targets -v 为准）
powershell -ExecutionPolicy Bypass -File D:\WebStudioDev\tools\deploy.ps1
powershell -ExecutionPolicy Bypass -File D:\WebStudioDev\tools\deploy.ps1 -Device 192.168.43.107:36995
```

> 自动签名的 Profile 绑定设备 UDID，换设备要在 DevEco 里重新生成 Profile（重新勾选自动签名并确定即可）。
> 正式上架请改用华为开发者账号的 Release 证书与 Profile。

### 模拟器
```powershell
& D:\DevEcoStudio\tools\emulator\Emulator.exe -license accept
& D:\DevEcoStudio\tools\emulator\Emulator.exe -imageList          # 查看镜像
& D:\DevEcoStudio\tools\emulator\Emulator.exe -install -deviceType Phone -osVersion "HarmonyOS 7.0.0(26.0.1)"
& D:\DevEcoStudio\tools\emulator\Emulator.exe -start "Mate 90 Pro" -noWindow
hdc list targets
```

---

## 6. 使用说明

1. 首次启动 → 项目弹窗：填名称、选模板 → 「新建并打开」。
2. 顶部三视图：**代码**（只编辑）/ **拆分**（上代码下预览，手机默认）/ **设计**（只预览）。
3. 左侧文件面板：📂 从手机文件打开 HTML（可多选）、HTML＋ 新建页面、＋ 新建文件、⊞ 新建文件夹。
4. 预览里点元素 → 用黄框选中 → 右侧属性面板改样式/文本，改动精确写回源码并自动保存。
5. 预览页里的 `alert/confirm/prompt` 被接管到控制台，不再弹关不掉的系统框。
6. 「导出 zip」生成 zip；项目弹窗里「导入 zip 项目」可还原。
7. 平板/2in1 自动多栏；`Ctrl+S` 保存；◐ 切换深浅色。

---

## 7. 测试

```powershell
node --test tests/design-core.test.mjs tests/device-profile.test.mjs tests/ui-core.test.mjs
# 44 项全部通过：打标与偏移、CSS 样式块/规则解析、设备形态/半折叠/转轴、
# 注释上下文、CSS 单位/示例、class 归一化、无网络权限离线合规、首次启动隐私同意门禁、
# 会话恢复（快照校验 / 过滤已删文件）与未保存草稿。
```

模拟器实测（Mate 90 Pro，HarmonyOS 7.0.0 / API 26）关键日志：

```
[ws] bridge app.info ok=155
[ws] bridge project.create ok=138
[ws] bridge fs.write ok=155
[ws] preview ready title=我的页面 | h1=我的页面 | main.maxWidth=720px | marks=16
[ws] select id=e9 tag=h1 line=11
[ws] design edit {"type":"style","key":"font-size","value":"..."}
```

其中 `main.maxWidth=720px` 证明预览 iframe 通过 `app://` 成功加载了项目 CSS；`select`/`design edit` 证明「点选 → 定位 → 改属性 → 写回源码」链路可用。

### 三形态布局验证

- **设备实测（Mate 90 Pro，竖屏 366vp）**：单栏 + 底部 Tab，`data-view=code` 时只显示编辑器。
- **设备实测（同一设备强制 landscape，810vp）**：文件树 / 编辑器 / 预览三栏同时可见，Tab 隐藏，属性面板收起 —— 平板断点生效。
- **无头 Edge 量测（`tests/layout-check.html`）**：

  | 视口 | `#main` display | grid 列 | Tab | 可见面板 |
  | --- | --- | --- | --- | --- |
  | 496px | block | （忽略） | flex | 仅编辑器 |
  | 784px | grid | `200px 292px 292px` | none | 文件树/编辑器/预览 |
  | 1414px | grid | `220px 495px 431px 268px` | none | 四栏全开 |

  复现：`msedge --headless=new --dump-dom --window-size=1414,900 tests/layout-check.html`。

### zip 链路验证

项目弹窗里有「zip 完整性自检」，走 `compressFile → decompressFile → 统计文件数`，实测结果：

```
[ws] zip selftest {"files":3,"ok":true}
```

导出按钮会拉起系统文件选择器（日志出现 `picker save invoked`、设备进程 `filePicker` 与 `PathPicker onAppear`），最后一步「保存到哪个目录」属于系统弹窗交互，需人工点一次。

### 离线合规
- `module.json5` 只声明 `ohos.permission.FILE_ACCESS_PERSIST`（成品文件夹的系统选择器授权，已获 ACL 批准；1.1.1 零权限版已上传 AGC 并达标），不申请 `ohos.permission.INTERNET`，无其他权限；
- Vue/React CDN 模板、系统浏览器预览、回环 HTTP 预览服务已移除，预览仅使用 `app://` 本地资源；
- `tests/ui-core.test.mjs` 会检查权限白名单只有 `FILE_ACCESS_PERSIST`、无网络权限、联网模板和系统浏览器入口不会重新进入发布包。

### 解析性能

`annotateHtml` 对 230KB / 6005 个元素的 HTML：约 **9.6ms**（Node 22，同进程）。

---

## 8. 已知限制

- 设计视图只作用于**入口 HTML**（`project.json.entry`）；改 CSS/JS 请在编辑器里改。
- 文本编辑仅支持无子元素的元素；含子元素的文本需直接改源码（属性面板会提示）。
- 设备尺寸切换为等比缩放展示；真实响应式判断以 iframe 宽度为准。
- 应用无网络权限，不加载 CDN 或外部网址；Vue/React 等运行库如需使用，请自行放入项目本地。
- 单文件超大（>500KB）时编辑器与预览会变慢，后续可加 Worker 解析与局部刷新。
- 异步 JS 桥接存在上述 `0` 问题，因此所有文件操作都是同步调用；zip 走任务轮询。
- zip 导出/导入的系统文件选择器需人工确认，尚未做自动化端到端测试。
- 平板与 2in1 目前只做了布局量测（设备 + 无头浏览器），未在对应设备镜像上跑完整业务流。
- 尚未实现：组件面板拖放、代码补全/Emmet、多光标、本地历史快照、FTP/云发布。

---

## 9. 下一步（V1）

1. 组件面板拖放插入（基于现有 offset 映射做 AST 插入 + 局部格式化）。
2. 属性面板扩展（布局/间距可视化、颜色选择器历史、字体）。
3. 代码补全 + Emmet + Prettier（Web 端 WASM）。
4. 本地历史快照（按保存次数存 `.history/`，可回滚）。
5. 2in1 键鼠增强：右键菜单、拖拽文件到文件树、窗口分栏记忆。

> 已完成（2026-12-25）：会话恢复与未保存草稿（`js/session-core.js` + `app.js` 启动恢复、`ws.session.v1`）。
