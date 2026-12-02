/**
 * symmetry-markup.js —— 分子对称性页面的结构与样式
 *
 * 直接取自上游 `Symmetry Viewer/H5/index.html`（`<style>` 与 `<body>` 两段），
 * **唯一改动是作用域化**：上游的 `:root` / `html, body, #app` / `body` 收进
 * `.sym-page`——那些选择器在单页应用里没问题，放进多页壳会改掉壳自己的令牌
 * （`--accent` 撞名、body 的 background 与 overflow 被顶掉）。
 *
 * ★ 单独成文件而不是内联进 symmetry.js：这样与上游的 diff 只需看这一个文件，
 *   而 symmetry.js 的正文可以逐字对照上游 main.js。
 */

/** 页面的样式（原 `index.html` 的 `<style>` 块） */
export const SYMMETRY_CSS = `    .sym-page {
      /**
       * ★★ 2026-10-05：面板底色/前景色改为**跟随全局主题**。
       *
       *   原先这里写死深色（rgba(30,34,48,.88) + 浅字）—— 那是上游单页应用的做法，
       *   而它进了统一壳之后，浅色主题下顶栏与信息面板**仍是两块黑的**
       *   （用户报「浅色模式下，点群观鉴中，部分背景仍为黑色」）。
       *   改用壳的令牌：深浅两套自动生效，本文件下面几十处 var(--panel-bg) 一处都不用改。
       *
       * ★ 但**不要**在这里重绑 --accent：--accent 取 var(--accent) 是**自引用**，
       *   整条声明会被判无效（不只是"没生效"，是 CSS 解析层面的循环）。
       *   删掉那一行，让壳的强调色透下来即可 —— 它本来就是随主题取的。
       *
       * ★★ 本文件整段是一个**模板字符串**：注释里**不能出现反引号**，
       *   那会当场把字符串截断、整个页面白屏（本轮又踩了一次，已是第五次）。
       *   判据：改完这里立刻跑 apps/web/tools/test-shell.mjs（它会解析每个前端源文件）。
       */
      --panel-bg: var(--card-2, #1b2237);
      --panel-fg: var(--text, #e8eaf0);
      --border: var(--line, rgba(255, 255, 255, 0.12));
      /**
       * ★★ 深色主题下"浮动 UI 没有浅色下清晰"（用户报）—— **不是对比度问题**
       *   （实测两套主题的文字对比度扫描都是 0 处低于 3.5:1），而是**面板与背景分不开**：
       *   面板底色与三维视口底色都是深色、明度接近，边界糊成一片；浅色主题下白面板
       *   压在浅灰画布上天然有分界，所以看着更清楚。
       *   修法不是把面板调亮（那会破坏主题），而是给它**边界**：深色用重投影 + 略亮一档底色，
       *   浅色用轻投影（见文件末尾的 [data-theme="light"] 覆盖）。
       */
      --panel-shadow: var(--elevation-1, 0 10px 30px rgba(0, 0, 0, 0.55));
      /* 面板内部控件（下拉/输入）的底：深色主题下是"比面板略亮一点"，
         浅色主题下是"比面板略暗一点" —— 两套都由 --bg-2 给出 */
      --panel-item-bg: var(--bg-2, rgba(255, 255, 255, 0.08));
      /* 次级文字：原先写死的 #9aa3b5（浅字配深底），随主题取 text-dim */
      --panel-dim: var(--text-dim, #9aa3b5);
    }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    /* ★ 原本是 html/body/#app —— 收进页面根：壳的 body 不能被某个页面锁死滚动 */
    /**
     * ★★ 2026-12-02（用户："智能体侧边栏打开后，顶部工具条压住左侧卡片"）：
     *
     *   缺陷：顶栏与左侧卡片**都是绝对定位浮层**，两者的相对位置靠写死的像素假设维持 ——
     *     顶栏 top:12px、卡片 top:68px（= 12 + 单行顶栏 55 + 1）。
     *   一旦顶栏**换行**（智能体抽屉占掉右侧一条、窗口变窄、或者壳往顶栏里塞了
     *   「门户」「图片」按钮），它的高度就从 55 涨到 93/100/176，而卡片的 top 还是 68
     *   ⇒ 顶栏下沿压到卡片头上（实测 1265x895 + 抽屉打开：顶栏 12→112，卡片 68，
     *   重叠 44px，卡的标题被吃掉了）。而顶栏 z-index 30 > 卡片 10，所以表现为"标题被裁"
     *   ——把 z-index 调过来只会把顶栏埋到卡片底下，是另一种坏。
     *
     *   ⇒ 改法是**让两者参与同一套流式布局**（这里不再用 z-index 兜）：
     *     页面根变成 flex 列：顶栏（auto 高）→ 内容区（吃掉剩余高度）。
     *     顶栏换几行，卡片就跟着下移几行 —— 不需要"顶栏最多一行"这个前提。
     *   ★ 画布仍是 inset:0 的绝对定位（见 #viewer-container）：绝对定位的包含块是
     *     **内边距盒**，所以下面的 padding 不会把画布挤小，三维视图依旧铺满整屏、
     *     从顶栏底下穿过。
     *   ★ 内边距 + gap 的取值是**照旧布局反推**的，单行顶栏时与原值逐像素一致：
     *     顶栏 top 12、卡片 top 12+55+1=68、卡片底边留 22（原 max-height: calc(100% - 90px)）、
     *     左右各 12。
     */
    .sym-page {
      position: relative; width: 100%; height: 100%; overflow: hidden;
      display: flex; flex-direction: column;
      padding: 12px 12px 22px;
      gap: 1px;
    }
    /* ★ 原本写在 body 上：会覆盖壳的主题底色。改为页面根，并跟随主题令牌 */
    .sym-page {
      background: var(--bg, #eeeeee);
      /**
       * ★★ 2026-10-12（用户问「点群观鉴用的是什么字体」时对账）：
       *   这里原先**自己写了一份字体栈**（-apple-system, Segoe UI, PingFang SC,
       *   Microsoft YaHei, sans-serif），与全局令牌 --font-ui（system-ui 打头）是
       *   **两份表达同一件事的清单** —— 在 Windows 上渲染结果恰好一样（都落到 Segoe UI／
       *   雅黑），所以一直没暴露；但只要谁改了令牌，这一页就会与其它板块分家。
       *   改：走令牌，缺令牌时退回原来那份（渲染不变）。
       */
      font-family: var(--font-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif);
    }
    #viewer-container { position: absolute; inset: 0; }
    #viewer-container canvas { display: block; }

    /* 顶部工具栏 */
    #toolbar {
      /* ★ 不再是 top/left/right 三边钉死的浮层：它是 .sym-page 这一列里的**第一行**，
         高度由内容（含换行）自己决定，下面的卡片由 flex 排在它下面（见 .sym-page）。
         position:relative 仍要留着 —— 下拉列表 .es-list 与被移进来的 #settings-panel
         都以它为包含块，且 z-index:30 让它们压在卡片之上。 */
      position: relative;
      flex: 0 0 auto;
      display: flex; align-items: center; gap: 10px;
      /* ★ 允许换行：中文的「对称元素 / 标签 / 辅助几何 / 原子标签 / 设置」在窄屏能排一行，
       *   英文（Symmetry elements / Labels / Aux geometry / Atom labels / Settings）
       *   会一路挤出右边界 —— 顶栏里没有滚动条，溢出的按钮**没有任何办法能救**
       *   （实测 420px 下 5 个开关全部 right-out）。换行是这里唯一不损失可发现性的做法。
       *   ★ 换行后高度会变（55 → 93/100/176）：正因为它现在**参与流式布局**，
       *     下面的卡片会跟着下移，不会再被压住（见 .sym-page 的说明）。 */
      flex-wrap: wrap;
      padding: 8px 12px;
      background: var(--panel-bg);
      color: var(--panel-fg);
      border-radius: 10px;
      border: 1px solid var(--border);
      backdrop-filter: blur(8px);
      /* ★ 浮起感（见 --panel-shadow 的说明）：深色主题下这条是**能不能看清面板边界**的关键 */
      box-shadow: var(--panel-shadow);
      z-index: 30; /* 需高于 info/settings/transform 面板，使展开的下拉不被遮挡 */
    }
    #toolbar .brand { font-weight: 700; font-size: 1.339rem; letter-spacing: 1px; }
    #toolbar .brand span { color: var(--accent); }
    #toolbar select, #toolbar button {
      background: rgba(255,255,255,0.08);
      color: var(--panel-fg);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 10px;
      font-size: 1.161rem;
      cursor: pointer;
    }
    #toolbar select option { color: #222; }
    #toolbar .spacer { flex: 1; }
    #toolbar label.toggle { display: flex; align-items: center; gap: 6px; font-size: 1.161rem; cursor: pointer; }
    #toolbar input[type="checkbox"] { accent-color: var(--accent); }
    #toolbar label.toggle.disabled { opacity: 0.35; pointer-events: none; }

    /* 自定义示例下拉（两列：点群 | 分子名） */
    .example-select { position: relative; min-width: 230px; }
    .example-select .es-current {
      display: flex; justify-content: space-between; align-items: center;
      background: var(--panel-item-bg); color: var(--panel-fg);
      border: 1px solid var(--border); border-radius: 6px;
      padding: 6px 10px; font-size: 1.161rem; cursor: pointer;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .example-select .es-cur-sym { color: var(--accent); font-weight: 600; font-size: 1.071rem; font-family: "Segoe UI", "PingFang SC", sans-serif; }
    .example-select .es-current::after { content: '▾'; color: var(--panel-dim, #9aa3b5); font-size: 0.982rem; margin-left: 8px; }
    .example-select .es-current.open::after { content: '▴'; }
    .example-select .es-list {
      position: absolute; top: calc(100% + 4px); left: 0; right: 0;
      max-height: 340px; overflow-y: auto;
      background: var(--panel-bg); color: var(--panel-fg);
      border-radius: 8px; border: 1px solid var(--border);
      backdrop-filter: blur(8px); z-index: 30; padding: 4px 0;
    }
    .example-select .es-group-label {
      font-size: 0.982rem; color: var(--panel-dim, #9aa3b5); padding: 8px 10px 4px;
      text-transform: uppercase; letter-spacing: 1px;
    }
    .example-select .es-item {
      display: flex; align-items: center; gap: 8px;
      padding: 5px 10px; font-size: 1.161rem; cursor: pointer;
    }
    .example-select .es-item:hover { background: var(--panel-item-bg); }
    .example-select .es-item.selected { background: rgba(124,156,245,0.18); }
    .example-select .es-sym {
      width: 66px; flex-shrink: 0; text-align: center;
      color: var(--accent); font-weight: 600; font-size: 1.071rem;
      /* ★ 原先这里写了第三套字体栈（少了 -apple-system 与 Microsoft YaHei）——
         同一页三份清单，结果是"哪天改一处、三处不一致"。字体一律继承页面的 --font-ui。 */
    }
    .example-select .es-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    /* 信息面板 */
    /**
     * ★★ 2026-12-02：内容区（顶栏之下、剩下的整块）—— 左侧卡片与右侧设置浮窗都挂在这里。
     *
     *   为什么要有这一层：
     *     · 卡片要排在**顶栏的实际下沿**之后 —— 它自己是这一列的 flex 项，
     *       所以顶栏换行变高时它自动跟着下移，不需要任何写死的 top；
     *     · 设置面板仍是**浮层**（打开时不该把卡片推下去），但要贴着内容区右上角 ——
     *       以这一层为包含块（position:relative）写 top:0; right:0 即可，
     *       "顶栏有多高"这件事就只由布局本身回答。
     *   高度用 flex:1 1 auto + min-height:0：顶栏再高也只会把这一层压小，
     *   不会把卡片挤出页面（卡片 max-height:100% 之后自己滚动）。
     */
    .sym-main {
      position: relative;
      display: flex;
      align-items: flex-start;
      flex: 1 1 auto;
      min-height: 0;
      min-width: 0;
    }
    #info-panel {
      /**
       * ★★ 2026-12-02：不再是 top:68px / left:12px 的绝对定位浮层，而是 .sym-main
       *   这一行里的**第一个格子**（顶上由顶栏的实际高度决定，见 .sym-page）。
       *   - 宽度仍是 330px；高度改为"内容多高就多高，最多到内容区可用高度"，
       *     超了自己滚动（原来是 max-height: calc(100% - 90px)，那个 90 同样是对
       *     "顶栏只有一行"的写死假设）。
       */
      position: relative;
      flex: 0 0 auto;
      max-height: 100%;
      min-height: 0;
      /**
       * ★★ 2026-10-15（用户："点群观鉴左边浮窗宽度增加 10%"）：300 → 330px。
       *   同一轮本页字号整体提到 125%（见各处 font-size 的 rem 值）——
       *   字号变大后行更长，宽度同步 +10% 才不局促。
       *   ★ 面板内各行是 flex（.elem-label 是 flex:1，计数列是 margin-left:auto），
       *     加宽只拉伸中缝，不影响上下对齐。
       *   ★ 本文件是模板串：注释里不能出现反引号（本仓已栽过多次，本轮就在这里栽过一次）。
       */
      width: 330px;
      overflow-y: auto;
      background: var(--panel-bg);
      color: var(--panel-fg);
      border-radius: 10px;
      border: 1px solid var(--border);
      backdrop-filter: blur(8px);
      box-shadow: var(--panel-shadow);
      padding: 14px;
      z-index: 10;
    }
    /**
     * ★★ 2026-10-14（用户："点群观鉴里分子式、对称元素等字体太小"）：
     *   这一栏原先偏小（分子式 12 · 元素行 13 · ×N 计数 12 · 群名 13 · 小标题 12），
     *   在实际屏幕上读着吃力。整体上调一档：分子式 14.5 · 元素行 16 · 计数 14 ·
     *   群名 15 · 小标题 13.5 · 群符号 26→28；行/圆点也相应加大一点，保持视觉比例。
     *   ★ 陷阱：元素行**不在**本段 —— 组内子行被下面那条
     *     （#info-panel .elem-group-body .elem-item）压着（特异性更高），
     *     分组标题也另有其规则，见那两处的注释。
     * ★★ 2026-10-15 再上调一次（用户两条：分子式与标题同号、对称操作符号大一点）：
     *   分子式 14.5 → **18**（与 .struct-title 同号）· 元素行（组头/子行/身份行）16 → **17.5**。
     */
    #info-panel .struct-title { font-size: 1.607rem; font-weight: 700; margin-bottom: 2px; }
    /**
     * ★★ 2026-10-15（用户："分子式字体大小要跟'甲烷'一样大"）：
     *   分子式（CH₄）原先 14.5px，而标题（甲烷）是 18px，两行读起来一大一小。
     *   按用户要求**与标题同号**（18px）。★ 字重不跟：标题 700、这里保持常规 ——
     *   两行同号同粗会互相抢视线，分子式靠颜色（--panel-dim）与标题区分。
     */
    #info-panel .struct-formula { font-size: 1.607rem; color: var(--panel-dim, #9aa3b5); margin-bottom: 10px; }
    #info-panel .group-row { display: flex; align-items: baseline; gap: 8px; margin-bottom: 4px; }
    #info-panel .group-symbol {
      font-size: 2.5rem; font-weight: 800; color: var(--accent); letter-spacing: 0.5px;
    }
    #info-panel .group-name { font-size: 1.339rem; color: var(--panel-fg, #c2c9d8); }
    #info-panel .meta { font-size: 1.205rem; color: var(--panel-dim, #9aa3b5); margin: 4px 0 10px; }
    #info-panel h4 {
      font-size: 1.205rem; color: var(--panel-dim, #9aa3b5); font-weight: 600;
      margin: 12px 0 6px; text-transform: uppercase; letter-spacing: 1px;
    }
    /* ★ 身份行（恒等元素 E、"没有对称元素"这类顶层 .elem-item）与组头/子行同号 ——
       16 → **17.5**（2026-10-15 用户："对称操作的符号字体也大一点"）。
       ★ 与下面那条 .elem-group-body .elem-item 必须**一起改**：只改这条，
         组内子行（特异性更高）不受影响，就会出现"组头 17.5、子行 16"的分叉。 */
    #info-panel .elem-item {
      display: flex; align-items: center; gap: 8px;
      padding: 6px 6px; font-size: 1.563rem;
      border-radius: 5px; cursor: default;
    }
    #info-panel .elem-item:hover { background: var(--panel-item-bg); }
    #info-panel .elem-dot {
      width: 12px; height: 12px; border-radius: 50%; flex-shrink: 0;
    }
    #info-panel .elem-count { margin-left: auto; color: var(--panel-dim, #9aa3b5); font-size: 1.25rem; }

    /* 设置面板 */
    #settings-panel {
      /* ★ 2026-12-02：仍是不占位的浮层，但锚点从"视口 + 写死的 68px"改成
         .sym-main 的右上角 —— 顶栏换行变高时它跟着下移，不会被顶栏压住。
         原来那条 max-height: calc(100% - 90px) 里的 90 也是同一个写死假设，
         现在 100% 已经是"内容区可用高度"，不需要再减。 */
      position: absolute;
      top: 0; right: 0;
      width: 240px;
      max-height: 100%;
      overflow-y: auto;
      background: var(--panel-bg);
      color: var(--panel-fg);
      border-radius: 10px;
      border: 1px solid var(--border);
      backdrop-filter: blur(8px);
      box-shadow: var(--panel-shadow);
      z-index: 20;
      overflow: hidden;
    }
    #settings-panel .settings-header {
      display: flex; justify-content: space-between; align-items: center;
      padding: 10px 14px; font-weight: 600; font-size: 1.161rem;
      border-bottom: 1px solid var(--border);
    }
    #settings-panel .settings-header button {
      background: none; border: none; color: var(--panel-fg); cursor: pointer; font-size: 1.25rem;
    }
    #settings-panel .settings-body { padding: 12px 14px; }
    #settings-panel .setting-row {
      display: flex; align-items: center; justify-content: space-between;
      margin-bottom: 10px; font-size: 1.161rem;
    }
    #settings-panel .setting-row input[type="range"] { width: 110px; }
    #settings-panel input[type="color"] {
      width: 40px; height: 26px; border: 1px solid var(--border); border-radius: 4px; background: none; cursor: pointer;
    }
    #settings-panel h4 {
      font-size: 1.071rem; color: var(--panel-dim, #9aa3b5); margin: 10px 0 6px; text-transform: uppercase; letter-spacing: 1px;
    }
    #settings-panel .color-row {
      display: flex; align-items: center; gap: 8px; margin-bottom: 6px; font-size: 1.161rem;
    }
    #settings-panel .color-row label { flex: 1; }
    #settings-panel .danger {
      width: 100%; margin-top: 12px; padding: 8px;
      background: rgba(239,83,80,0.15); color: var(--danger, #ef5350);
      border: 1px solid rgba(239,83,80,0.4); border-radius: 6px; cursor: pointer; font-size: 1.161rem;
    }

    /* 对称元素列表（可展开分组） */
    /* ★★ 2026-10-14（用户："点群观鉴里分子式、对称元素等字体太小"）：
       实测发现"元素行"根本不是 .elem-item 那条基础规则 —— 子行被下面
       #info-panel .elem-group-body .elem-item（多一层类 ⇒ 特异性更高）压到 12px，
       所以只改基础规则看不到效果。分组标题这一行也是 13px。
       真正生效的三处一起上调：分组标题 13 → 14、子行 12 → 16、入口 12 → 13.5。 */
    #info-panel .elem-group-header {
      display: flex; align-items: center; gap: 8px;
      padding: 4px 6px; font-size: 1.563rem;
      border-radius: 5px; cursor: pointer; user-select: none;
    }
    #info-panel .elem-group-header:hover { background: var(--panel-item-bg); }
    /* ★ 组级「同选」复选框（用户：支持对同类对称元素全选）：与子项的勾选框对齐、
       比子项略小一点，避免和组名抢视线。本文件是模板串：注释里不能出现反引号。 */
    #info-panel .elem-group-cb { flex-shrink: 0; width: 12px; height: 12px; margin: 0; accent-color: var(--accent); }
    /* ★★ 2026-10-12（用户："×1 需要上下对齐吗"）：需要 —— 计数列必须**上下对齐**。
       实测：C₃ / C₂ / S₄ 三行的计数 top 间距都是 25.0px ✓，而 σd 行是 26.3px ✗ ——
       因为它的名字带下标（σ<sub>d</sub>），下标的行盒把这一行撑高了，
       而计数/箭头是"垂直居中"⇒ 跟着往下跳，一列 ×n 就参差不齐 ✗。
       做法：给行内文本定死 line-height，并让 sub 不参与行高计算（line-height:0，标准做法）。
       本文件是模板串：注释里不能出现反引号。 */
    #info-panel .elem-group-header > span, #info-panel .elem-label { line-height: 1.35; }
    #info-panel .elem-group-header sub, #info-panel .elem-item sub { line-height: 0; }
    #info-panel .elem-arrow { margin-left: auto; color: var(--panel-dim, #9aa3b5); font-size: 1.071rem; }
    #info-panel .elem-group-body { padding-left: 14px; margin-bottom: 2px; }
    /* ★★ 这一条是**真正生效**的"元素行"字号（特异性高于上面那条 .elem-item 基础规则）：
       12 → 16 → **17.5**（2026-10-15 用户："对称操作的符号字体也大一点"）。
       身份行（.elem-item 顶层）与组内子行保持**同号**，不再一大一小。
       ★ 只动 font-size，不动行高与 padding —— 面板固定宽度，字号变化不会引起换行；
         实测同屏截图确认 ×N 计数列仍然上下对齐。 */
    #info-panel .elem-group-body .elem-item { display: flex; align-items: center; gap: 8px; padding: 3px 6px; font-size: 1.563rem; }
    #info-panel .elem-group-body input[type="checkbox"] { accent-color: var(--accent); }
    #info-panel .elem-label { flex: 1; min-width: 0; }
    #info-panel .elem-play {
      width: 20px; height: 20px; flex-shrink: 0; margin-left: auto;
      background: rgba(124,156,245,0.18); color: var(--accent);
      border: 1px solid rgba(124,156,245,0.4); border-radius: 50%;
      font-size: 0.982rem; line-height: 1; cursor: pointer; padding: 0;
    }
    #info-panel .elem-play:hover { background: rgba(124,156,245,0.35); }
    #info-panel .orb-row { display: flex; gap: 8px; padding: 3px 6px; font-size: 1.071rem; word-break: break-word; }
    #info-panel .orb-row .orb-label { color: var(--panel-dim, #9aa3b5); flex-shrink: 0; }

    /* 特征标表 */
    /* ★★ 2026-10-20（用户："特征标表会存在文字太宽显示不开的情况，应有左右滚动条"）：
       面板只有 330px，8 列 + 基函数列按 max-content 排会超出 —— 让 **表体自己横向滚动**，
       表格改用 width:max-content（min-width:100% 保证窄表时仍铺满）。表头折行不再被挤扁。 */
    #character-table-wrap { max-width: 100%; }
    #character-table-wrap .ct-header {
      font-size: 1.205rem; color: var(--panel-dim, #9aa3b5); font-weight: 600;
      padding: 8px 6px; cursor: pointer; user-select: none;
      border-top: 1px solid var(--border); margin-top: 12px;
    }
    #character-table-wrap .ct-body {
      overflow-x: scroll; overflow-y: hidden; max-width: 100%;
      /* 让滚动条**固定可见**（Windows 的 overlay 滚动条平时是隐藏的，用户会以为不能滚） */
      scrollbar-width: thin;
      scrollbar-color: rgba(124, 156, 245, 0.6) rgba(124, 156, 245, 0.12);
      -webkit-overflow-scrolling: touch;
      padding-bottom: 3px;
    }
    #character-table-wrap .ct-body::-webkit-scrollbar { height: 10px; }
    #character-table-wrap .ct-body::-webkit-scrollbar-track {
      background: rgba(124, 156, 245, 0.12); border-radius: 999px;
    }
    #character-table-wrap .ct-body::-webkit-scrollbar-thumb {
      background: rgba(124, 156, 245, 0.45); border-radius: 999px;
    }
    #character-table-wrap .ct-body::-webkit-scrollbar-thumb:hover {
      background: rgba(124, 156, 245, 0.7);
    }
    /* ★ 2026-10-20：始终可见的自定义横向滚动条（overlay 系统滚动条会藏起来） */
    #character-table-wrap .ct-scrollbar {
      position: relative; height: 8px; margin-top: 6px;
      border-radius: 999px; background: rgba(124, 156, 245, 0.14);
      cursor: pointer; touch-action: none;
    }
    #character-table-wrap .ct-scrollbar[hidden] { display: none; }
    #character-table-wrap .ct-scrollbar-thumb {
      position: absolute; top: 0; bottom: 0; left: 0; min-width: 28px;
      border-radius: 999px; background: rgba(124, 156, 245, 0.62);
      cursor: grab;
    }
    #character-table-wrap .ct-scrollbar-thumb:active { cursor: grabbing; }
    #character-table-wrap .ct-table {
      border-collapse: collapse; width: max-content; min-width: 100%;
      font-size: 1.071rem; margin-top: 6px;
    }
    #character-table-wrap .ct-table th, #character-table-wrap .ct-table td {
      border: 1px solid var(--border); padding: 3px 4px; text-align: center;
    }
    #character-table-wrap .ct-table th { color: var(--panel-dim, #9aa3b5); font-weight: 600; font-size: 0.982rem; }
    #character-table-wrap .ct-irrep { font-weight: 600; color: var(--accent); }
    /* 行标签（A₁ / T₂ 那列，.ct-irrep 是 td）走表体 12px；
       只有长基函数串留在 11px，否则会折成三四行。 */
    #character-table-wrap .ct-basis { text-align: left; font-size: 0.982rem; color: var(--panel-dim, #9aa3b5); }

    #hint {
      position: absolute; bottom: 14px; left: 50%; transform: translateX(-50%);
      font-size: 1.071rem; color: var(--panel-dim, #7a8090); background: var(--card, rgba(255,255,255,0.7));
      padding: 5px 14px; border-radius: 20px; z-index: 10; pointer-events: none;
    }

    /* 中英文长度差异适配 */
    #info-panel .group-name, #info-panel .group-symbol, #info-panel .struct-title, #info-panel .meta { word-break: break-word; }
    #settings-panel .setting-row { flex-wrap: wrap; gap: 4px 8px; }
    #settings-panel .setting-row label span[data-i18n] { word-break: break-word; }
    #toolbar label.toggle span, #toolbar button span { white-space: nowrap; }

    /* 动画进度条 */
    #anim-progress-wrap {
      position: absolute; bottom: 46px; left: 50%; transform: translateX(-50%);
      display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
      background: var(--panel-bg); color: var(--panel-fg);
      border: 1px solid var(--border); border-radius: 10px;
      padding: 8px 14px; z-index: 15; backdrop-filter: blur(8px);
      width: min(440px, 88vw);
    }
    #anim-progress-wrap[hidden] { display: none; }
    #anim-progress-wrap .anim-label { font-size: 1.071rem; color: var(--panel-dim, #9aa3b5); white-space: nowrap; flex-shrink: 0; }
    #anim-progress-wrap button { flex-shrink: 0; }
    #anim-progress-wrap input[type="range"] { flex: 1 1 120px; min-width: 80px; accent-color: var(--accent); }
    #anim-progress-wrap button {
      background: none; border: none; color: var(--panel-fg); cursor: pointer; font-size: 1.25rem; padding: 0 2px;
    }

    /**
     * 浅色/深色的投影差异由 --elevation-1 令牌自己带（见 tokens.css），
     * 这里不再各写一套 —— 原先那份"浅色覆盖"已经没有存在的必要。
     */

    /* ------------------------------------------------------------------
     * 打开智能体时给抽屉让出右侧一条（用户报：整合体里的板块不缩，
     * 顶栏与设置面板被压住）
     *
     * ★★ 2026-12-02：让位的写法跟着布局一起改了。
     *   改之前：顶栏/设置面板是绝对定位浮层，只能逐个写 right: 抽屉宽 + 12
     *   （写死三处锚点）。改之后：顶栏与内容区都是 .sym-page 里的 flex 项，
     *   给**页面根**加一条 padding-right 就同时推开了它们（一处说话）。
     *   ★ 这条 padding **不会**把三维画布挤小：画布是 inset:0 的绝对定位元素，
     *     包含块是内边距盒 —— 内边距不参与它的尺寸（所以下面单独给
     *     #viewer-container 写 right，那才是画布的让位量）。
     * ------------------------------------------------------------------ */
    body.agent-open #viewer-container { right: var(--agent-w, 440px); }
    body.agent-open .sym-page { padding-right: calc(var(--agent-w, 440px) + 12px); }
    body.agent-open #hint,
    body.agent-open #anim-progress-wrap {
      left: calc((100vw - var(--agent-w, 440px)) / 2);
    }
    /* 窄屏：抽屉从底部弹出，不左右压缩 */
    @media (max-width: 900px) {
      body.agent-open #viewer-container { right: 0; }
      body.agent-open .sym-page { padding-right: 12px; }
      body.agent-open #hint,
      body.agent-open #anim-progress-wrap { left: 50%; }
    }
  `

/** 页面的结构（原 `index.html` 的 `<body>`，去掉 <script> 一行） */
export const SYMMETRY_HTML = `  <div class="sym-page">
    <div id="viewer-container"></div>

    <!-- 顶部工具栏 -->
    <div data-page-topbar id="toolbar">
      <div class="brand" data-i18n="brand">点群观鉴</div>
      <div class="example-select" id="example-select">
        <div class="es-current" id="example-current">选择示例</div>
        <div class="es-list" id="example-list" hidden></div>
      </div>
      <!-- 导入结构文件功能已注释（高校教学应用，以内置示例库为核心）
      <button id="import-btn" title="导入 XYZ / GJF / XSD / CIF / POSCAR 文件">📂 导入文件</button>
      <input type="file" id="file-input" accept=".xyz,.gjf,.com,.xsd,.cif,.vasp,.poscar" hidden />
      -->
      <div class="spacer"></div>
      <label class="toggle"><input type="checkbox" id="symmetry-toggle" checked /><span data-i18n="tool.symmetry">对称元素</span></label>
      <label class="toggle"><input type="checkbox" id="labels-toggle" /><span data-i18n="tool.labels">标签</span></label>
      <label class="toggle" data-i18n-title="tool.auxTitle" title="显示当前结构的辅助几何参考（立方体/二面角矩形），部分结构支持">
        <input type="checkbox" id="aux-toggle" /><span data-i18n="tool.aux">辅助几何</span>
      </label>
      <label class="toggle" title="在原子球心显示元素符号标签"><input type="checkbox" id="atom-label-toggle" /><span data-i18n="tool.atomLabel">原子标签</span></label>
      <button id="settings-btn" data-i18n-title="tool.settingsTitle" title="自定义外观与颜色"><span data-i18n="tool.settings">设置</span></button>
    </div>

    <!-- 内容区（顶栏之下）：左侧信息面板 + 右上设置浮层。
         ★ 2026-12-02：这一层是为布局加的（见 .sym-main 的说明）——
           卡片靠它排在顶栏的实际下沿之后，设置浮层靠它贴住内容区右上角。 -->
    <div class="sym-main">
    <!-- 信息面板 -->
    <div id="info-panel">
      <div class="struct-title" id="struct-title">—</div>
      <div class="struct-formula" id="struct-formula"></div>
      <div class="group-row">
        <div class="group-symbol" id="group-symbol">—</div>
        <div class="group-name" id="group-name"></div>
      </div>
      <div class="meta" id="group-meta"></div>
      <h4 data-i18n="info.symSection">对称元素</h4>
      <div id="elements-list"></div>
      <div id="orbit-wrap" hidden>
        <h4 data-i18n="orb.title">原子轨道 / 稳定化子</h4>
        <div id="orbit-body"></div>
      </div>
      <div id="character-table-wrap"></div>
    </div>

    <!-- 设置面板 -->
    <div id="settings-panel" hidden>
      <div class="settings-header"><span data-i18n="set.title">外观设置</span><button id="settings-close">✕</button></div>
      <div class="settings-body">
        <!-- ★ 2026-10-05 删掉了这里的「语言」下拉（用户要求）：
             全站 i18n 已经接管界面文案，语言入口在**设置弹层的「界面」组**
             （每一页都能打开），页面自己再来一个只会让人不知道该信哪个。
             ⚠ 只删这一行的 markup 不够，逻辑侧的两处（openSettings 里的回填、
             set-lang 的 change 监听）也一并删了 —— 留着会在 boot 期因为
             getElementById 拿到 null 而抛 TypeError，整页起不来。
             ⚠ 本文件整份是一个模板字符串：注释里写反引号会把模板截断成语法错误。 -->
        <div class="setting-row"><label><span data-i18n="set.bg">背景色</span></label><input type="color" id="set-bg" /></div>
        <div class="setting-row"><label><span data-i18n="set.atomScale">原子缩放</span> <span id="set-scale-val">1.0</span></label><input type="range" id="set-atom-scale" min="0.5" max="2" step="0.1" value="1" /></div>
        <div class="setting-row"><label><span data-i18n="set.stick">键粗细</span> <span id="set-stick-val">0.1</span></label><input type="range" id="set-stick-radius" min="0.03" max="0.3" step="0.01" value="0.1" /></div>
        <div class="setting-row"><label><span data-i18n="set.symScale">对称元素大小</span> <span id="set-sym-scale-val">1.0</span></label><input type="range" id="set-symmetry-scale" min="0.5" max="2" step="0.1" value="1" /></div>
        <div class="setting-row"><label><span data-i18n="set.labelFont">标签字号</span> <span id="set-label-font-val">40</span></label><input type="range" id="set-label-font-size" min="20" max="72" step="2" value="40" /></div>
        <div class="setting-row"><label><span data-i18n="anim.speed">旋转角速度（°/s）</span> <span id="set-anim-speed-val">60</span></label><input type="range" id="set-anim-speed" min="10" max="240" step="10" value="60" /></div>
        <div class="setting-row"><label><span data-i18n="anim.dur">反映/反演时长（ms）</span> <span id="set-anim-dur-val">3000</span></label><input type="range" id="set-anim-duration" min="500" max="10000" step="500" value="3000" /></div>
        <h4 data-i18n="set.elemColorSec">元素颜色</h4>
        <div id="set-element-colors"></div>
        <h4 data-i18n="set.symColorSec">对称元素颜色</h4>
        <div id="set-symmetry-colors"></div>
        <button id="set-reset" class="danger"><span data-i18n="set.reset">恢复默认设置</span></button>
      </div>
    </div>
    </div><!-- /.sym-main -->

    <div id="hint" data-i18n="hint">左键拖动旋转 · 右键拖动平移 · 滚轮缩放 · 双击复位</div>
    <div id="anim-progress-wrap" hidden>
      <div class="anim-label" data-i18n="anim.progress">动画进度</div>
      <button id="anim-toggle" data-i18n-title="anim.toggle" title="播放/暂停">▶</button>
      <button id="anim-inverse" data-i18n-title="anim.inverse" title="逆变换">⏮</button>
      <button id="anim-again" data-i18n-title="anim.again" title="再次操作">⏭</button>
      <input type="range" id="anim-progress" min="0" max="100" step="0.1" value="0" />
      <button id="anim-reset" data-i18n-title="anim.reset" title="重置变换">⟲</button>
      <button id="anim-close" data-i18n-title="anim.close" title="关闭动画">✕</button>
    </div>
  </div>`

export default { SYMMETRY_CSS, SYMMETRY_HTML }