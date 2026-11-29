/**
 * main.js — 统一壳的入口：路由 + 模块页面 + 智能体面板
 *
 * ★ 与上一版（B6 阶段那个单页壳）的区别：
 *   上一版把界面**手搓**在 index.html + 本文件里（顶栏 + 侧栏 + 一堆手写的
 *   segButton），于是晶体模块看起来与它自己的独立应用**完全不同**——
 *   而那个独立应用（crystal 项目）的界面是为教学仔细设计过的：
 *   库页有分类筛选与缩略图卡片，查看器有常驻的晶体信息面板（化学式/空间群/
 *   配位/晶胞参数）。手搓一遍只会得到一份更差的仿制品。
 *
 *   本版改为：**壳只负责路由与装配，页面来自各模块**。
 *   晶体模块的页面直接复用 `projects/crystal/H5/src/pages/`（复制到 src/pages/，
 *   仅改 import 路径），组件与工具库通过 `@crystal` 别名共享——所以视觉与交互
 *   与那个独立应用一致，不需要维护第二套。
 *
 * ★ 一条贯穿的约定（沿用）：**用户的操作与智能体的操作走同一条通路**。
 *   页面的 `applyIntent()` 是那条通路；智能体经适配器调 `setProps` 时也走它，
 *   于是感知层能"看见"用户自己点了什么（主动介入的前提）。
 *
 * ★ 装配的职责边界（本版明确下来）：
 *   壳负责**提供零件**（出题引擎、学情模型、对话存储、公式渲染器），
 *   模块负责**用零件实现能力**（teach 类工具、练习守卫）。
 *   所以"注入清单"在本文件里一目了然，而模块那边看不到任何宿主细节。
 */
import '@ui-kit/tokens.css'
import '@ui-kit/components.css'
import '@ui-kit/settings-popup.css'
import '@core/ui/panel.css'
import '@crystal/styles/global.css'
// ★ 必须排在 global.css **之后**：它的职责就是把 crystal 的令牌（--color-*）
//   映射到 ui-kit 的令牌（--bg/--text…），从而让主题切换对两边都生效。
//   顺序反了会被 global.css 的 :root 覆盖掉。
import './shell/theme-bridge.css'
import { createDocScroll } from './shell/doc-scroll.js'

import { createAgentApp } from '@core/app.js'
import { createCatalog } from '@core/core/catalog.js'
import * as LLMClient from '@core/core/llm-client.js'
import { createPanel, describeNavigateTo } from '@core/ui/panel.js'
import { createSettingsStore } from '@ui-kit/settings-store.js'
import { createSettingsPopup, DEFAULT_SCHEMA, DEFAULT_GROUPS } from '@ui-kit/settings-popup.js'
import { initTheme, setTheme, getTheme, resolvedTheme, onThemeChange } from '@ui-kit/theme.js'
import { registerInto as regOrbitKnowledge } from '@knowledge/orbit/index.js'
import { registerInto as regCrystalKnowledge } from '@knowledge/crystal/index.js'
import { registerInto as regSymmetryKnowledge } from '@knowledge/symmetry/index.js'
import { registerInto as regCommonSkills } from '@skills/common/index.js'
import { createModule as createCrystalModule } from '@modules/crystal/index.js'
import { createModule as createSymmetryModule } from '@modules/symmetry/index.js'
import { createModule as createOrbitModule } from '@modules/orbit/index.js'
import { QuestionEngine as OrbitQuiz } from '@modules/orbit/core/question-engine.js'
import { MasteryModel as OrbitMastery } from '@modules/orbit/store/mastery.js'
import { ErrorDiagnosis as OrbitDiagnosis } from '@modules/orbit/core/error-diagnosis.js'
// ★ 点群观鉴的**练习闭环**（用户第 7 条）：题库 + 学情，接口与轨道那套一致
import { QuestionEngine as SymQuiz } from '@modules/symmetry/core/question-engine.js'
import { MasteryModel as SymMastery } from '@modules/symmetry/store/mastery.js'
import * as crystalTools from '@modules/crystal/tools.js'
import { createQuizEngine } from '@modules/crystal/quiz/index.js'
import { createQuizUI } from '@modules/crystal/quiz/ui.js'
import { createMasteryModel } from '@modules/crystal/store/mastery.js'
import { KNOWLEDGE_POINTS } from '@modules/crystal/quiz/data/kp-crystal-matrix.js'
import { createConversationStore } from '@core/store/conversation-store.js'
import { createDemoFavorites } from '@core/store/demo-favorites.js'
import { createProactive } from '@core/proactive.js'
import { preloadKatexIdle } from '@core/ui/katex-loader.js'
import { parseFormula } from '@knowledge/shared/formula.js'
import { setVisualColor, getVisualColor } from '@crystal/data/settings.js'
import { getCrystalData } from '@crystal/lib/crystal-loader.js'
// 模块清单的来源：**registry 的 descriptor**（"将要有什么"），不是 app.listModules()（"现在能跑什么"）
import { registerAll, listModules as listDeclaredModules, collectProactiveRules, routeByText } from '@core/registry/index.js'

import { router } from './shell/router.js'
import { createAnalytics } from './shell/analytics.js'
import { installHomeButton } from './shell/home-affordance.js'
import './shell/home-affordance.css'
// ★ 「保存图片」：同一个理由装在壳里（对每条带画布的路由都给一个出口）
import { installSaveImage } from './shell/save-image.js'
import './shell/save-image.css'
// i18n：先 import 字典（模块顶层自注册），再拿运行时。
// ★ 字典文件必须是**纯数据 + 相对路径**（守卫在 Node 里 import 它，`@i18n` 别名 Node 不认）。
import './i18n/shell.js'
// 宿主侧各区的字典。**在这里统一 import**（而不是让各区自己找地方）：
//   一个入口能一眼看全"全站的译文来自哪几本字典"，漏 import 一本的表现是
//   "那一区的界面照旧中文"且**不报错**（字典没注册 = sweep 查不到）。
//   ★ 模块自己的字典（orbit/crystal/symmetry）由**模块入口** import —— 它们要能独立跑。
import './i18n/pages.js'
import '@ui-kit/i18n.js'
// ★ 面板字典要被**真的加载**：守卫只看"登记过"，看不见"字典没被 import" ——
//   而 `t()` 查不到键会**把键名当文案原样返回**，界面照旧是中文且不报错。
import '@core/ui/i18n.js'
import { i18n, t, tsrc, startAutoSweep, STORAGE_KEY as UI_LANG_KEY } from '@i18n/index.js'
// ★ orbit 的样式整体被作用域化到 `.orbit-page`（见该文件头部）：它的 47 个顶层类
//   选择器里有 24 个与 ui-kit 撞名、1 个与晶体页撞名，全局引入会改掉**别的页面**。
import './pages/orbit-page.css'
import { globalData } from './shell/app-state.js'
import { getCrystalAdapter } from './shell/agent-bridge.js'
import { CATALOG, crystalIndex } from './crystal-view.js'
import { HomePage } from './shell/pages/home.js'
import { IndexPage } from './pages/index.js'
import { ViewerPage } from './pages/viewer.js'
import { ComparePage } from './pages/compare.js'
import { SymmetryPage } from './pages/symmetry.js'
import { OrbitPage } from './pages/orbit.js'

const $ = (sel) => document.querySelector(sel)

// ---------------------------------------------------------------------------
// 0. 主题：**最先**初始化（早于任何渲染）
// ---------------------------------------------------------------------------
// ★ 为什么必须最先：它要把 `data-theme` 写到 <html> 上。晚于首屏渲染的话，
//   用户会看到一帧默认色再跳到目标色（闪烁）。放在这里，第一个像素就是对的。
initTheme()

// ---------------------------------------------------------------------------
// 0b. 注册全部模块描述（descriptor）
// ---------------------------------------------------------------------------
// ★ 为什么提到这么前：registry 里的内容**不止给首页用**——主动介入规则
//   （`collectProactiveRules()`）、计划中的工具清单、按文本路由的候选模块
//   全都从这里读。放在路由那一段注册，后面用到它的地方就都成了"时序凑巧"。
// ★ 它也是"注册了不等于生效"那一课的落点：在此之前 `registerAll` 零调用方，
//   descriptor 里的 capabilities/knowledge/tools/proactiveRules 一个都没被读过。
registerAll()

// ---------------------------------------------------------------------------
// 1. 惰性视图代理 —— 智能体与"当前可驱动视图"之间的稳定接口
// ---------------------------------------------------------------------------
/**
 * ★ 为什么需要代理：视图实例随路由生灭（进查看器才有），而智能体是**全局单例**
 *   （面板跨路由存活、对话历史跨页保留）。若让智能体直接持有视图实例，
 *   每次进出查看器都要重建智能体——那会**清空对话历史**，而"看到晶体时问一句、
 *   回库页想想、再进来接着问"是很自然的用法。
 *
 * ★ 拿不到适配器时**抛错**，而不是静默 no-op：错误会被 facade 的 applyActions
 *   捕获并变成 `{ok:false, failed:[{error}]}`，模型看得见它、会据此回应
 *   （"你现在不在晶体页面，先打开一个晶体"）。**静默无效**是这类集成里最难发现的
 *   失败模式——模型以为动作生效了，画面上什么都没动。
 */
function createLazyView() {
  const requireAdapter = () => {
    const a = getCrystalAdapter()
    if (!a) throw new Error('当前没有可驱动的三维视图——请先在库页打开一个晶体')
    return a
  }
  return {
    getProps: () => {
      const a = getCrystalAdapter()
      return a ? a.getProps() : EMPTY_PROPS
    },
    /**
     * ★★ 2026-11-29：**第二个参数必须透传**。
     *   对比模式下 `opts.side`（left/right）决定"只改哪一侧"，而这里是所有晶体动作的
     *   必经代理 —— 只把 patch 传给适配器，side 就丢在这里了，表现是"想改右侧却两侧都变"。
     */
    setProps: (p, opts) => requireAdapter().setProps(p, opts),
    setView: (d) => requireAdapter().setView(d),
    resetView: () => requireAdapter().resetView(),
    /**
     * ★ 任意角度 / 自动旋转（2026-12）：同样必须加进代理接口面。
     *   漏一个不会报错，只会让对应动作永远"不被支持"——本轮实测正是
     *   「当前视图不支持自动旋转（缺 setAutoRotate）」。side 透传给对比页。
     */
    setRotation: (angles, opts) => requireAdapter().setRotation(angles, opts),
    setAutoRotate: (on, speed, opts) => requireAdapter().setAutoRotate(on, speed, opts),
    getViewState: () => {
      const a = getCrystalAdapter()
      return a ? a.getViewState() : null
    },
    setViewState: (s) => {
      const a = getCrystalAdapter()
      return a && typeof a.setViewState === 'function' ? a.setViewState(s) : false
    },
    /**
     * ★ 对比页的**逐侧相机状态**回设（2026-12-05，「上一步」把两侧视角一起退回去）。
     *   与 applySideProps 同理：代理的接口面必须跟上适配器，漏一个只会静默不生效。
     */
    setSideViewState: (side, s) => {
      const a = getCrystalAdapter()
      return !!(a && typeof a.setSideViewState === 'function' && a.setSideViewState(side, s))
    },
    getContainer: () => {
      const a = getCrystalAdapter()
      return a ? a.getContainer() : null
    },
    get canvas() {
      const a = getCrystalAdapter()
      return a ? a.canvas : null
    },
    /**
     * ★ 代理的接口面必须**跟上适配器**——facade 只认 view 上有哪些方法，
     *   漏一个不会报错，只会让对应动作永远"不被支持"（晶体线就是这么发现
     *   openCompareView 缺失的）。加适配器能力时，这里必须同步加。
     */
    openCompareWith(b) { return requireAdapter().openCompareWith(b) },
    /**
     * ★ 对比页的**逐侧回设**（「回到演示前」在对比页上用它）。
     *   与上面同一条纪律：代理的接口面必须跟上适配器 —— 漏一个方法不会报错，
     *   只会让对比页的"回到演示前"永远走不通（正是本轮用户报的那条）。
     *   取不到适配器时返回 false（不抛错）：调用方据此判断"没有可回设的那一侧"。
     */
    applySideProps(side, patch) {
      const a = getCrystalAdapter()
      return !!(a && typeof a.applySideProps === 'function' && a.applySideProps(side, patch))
    },
    /**
     * 强制重建三维场景（改了视觉颜色之后要调它）。
     * ★ 同样遵循"代理的接口面必须跟上适配器"：漏一个方法不会报错，
     *   只会让对应能力永远"不被支持"。取不到适配器时返回 false，不抛错——
     *   "改完颜色画面没刷新"不该把保存这件事本身弄失败。
     */
    refreshScene() {
      const a = getCrystalAdapter()
      return !!(a && typeof a.refreshScene === 'function' && a.refreshScene())
    },
  }
}

/** 无视图时的空快照（门面据此生成"当前没在看什么"的状态） */
const EMPTY_PROPS = {
  crystalId: '',
  showAtoms: false, showBonds: false, showWireframe: false, showInterstices: false,
  showOctahedral: false, showTetrahedral: false, showSymmetry: false, showAxes: false,
  showAuxiliaryBody: false, showAuxiliaryFace: false, showAtomLabels: false,
  showHydrogenBonds: false, showLatticePoints: false,
  atomVisibility: {}, atomScale: 1, stickRadius: 0.08,
  cellDisplayMode: 'conventional', opacity: 0,
}

// ---------------------------------------------------------------------------
// 2. 三维配色：**尊重用户覆盖**，不做强制写入
// ---------------------------------------------------------------------------
/**
 * ★ 这里刻意**不**做 `for (...) setVisualColor(默认值)`。
 *   上一版那样做了，后果是每个用户每次打开页面，自己调过的配色都被覆盖回默认值
 *   ——而 `@crystal/data/settings.js` 的 `getVisualColor()` 取值顺序本就是
 *   「用户覆盖 > 默认」，根本不需要外部强推。晶体线的组装代码也明确拒绝了这个做法
 *   （"那是从零新建的壳才该做的事，不该替已有用户做迁移"）。
 *   只在这里**确保默认值就位**：用户没调过时用模块默认色。
 */
void setVisualColor   // 保留引用：默认值由 @crystal/data/settings.js 自带，无需外部写入

// ---------------------------------------------------------------------------
// 3. 内容库（知识 / 技能目录）
// ---------------------------------------------------------------------------
// ★ 为什么排在模块之前：晶体模块的 teach 类工具要用**技能目录**（费曼复述评估与
//   "下一题推荐"会读它），而目录要在模块**构造时**就传进去。晚建就要靠"构造后再补"
//   这种时序依赖，那类隐式约定一旦被打乱就是静默失效。
//
// ★ 渐进式披露的分界：`heavy` 字段**不进系统提示**，只留 id/kp/标题/关键词。
//   判据是"这个字段是用来**选择哪一条**的，还是**加载后才用**的？"
//   5 条时看不出差别，44 条时会变成 130+ 条误解文本压在系统提示里。
// ★ 知识条目**不进 DOM**（清单进系统提示、正文进对话上下文），所以 `sweep()` 一个字
//   也换不到 —— 必须**在取条目的那一刻**按语言映射。包一层而不是改 `catalog.js`：
//   那是技能库也用的通用内核，不该知道"知识条目怎么翻"。`register` 原样透传，
//   注册内容与时机完全不变。
import '@knowledge/i18n.js'   // 副作用：把知识库译文表注册进 @i18n
import { wrapCatalogForLang, setKnowledgeLang } from '@knowledge/i18n.js'
const knowledge = wrapCatalogForLang(createCatalog({ key: 'id', heavy: ['body', 'misconceptions'] }))
const skills = createCatalog({ key: 'name', heavy: ['steps', 'phrases', 'cautions'] })
regOrbitKnowledge(knowledge)     // 42 条（id 形如 orbit:K3-1；kp 是**裸值** K3）
regCrystalKnowledge(knowledge)   // 44 条（id 形如 crystal:C1-1）
/**
 * ★ 对称性的 40 条以前**根本没在这里注册**（2026-10-01 补）。
 *   症状极其隐蔽：条目文件早就写好了、守卫也全绿，
 *   但壳里 `knowledge.load('symmetry:P3-5')` 取不到——**agent 一条都读不到**。
 *   不报错、不崩、守卫也不会红，因为守卫测的是"条目本身对不对"，
 *   而"有没有接线"是另一回事（接线由 test-app 的装配断言守）。
 */
regSymmetryKnowledge(knowledge)  // 40 条（id 形如 symmetry:P1-1）
regCommonSkills(skills)          // 6 个通用教学法

// ---------------------------------------------------------------------------
// 4. 宿主提供的零件：出题引擎 · 学情 · 对话存储 · 收藏夹
// ---------------------------------------------------------------------------
/**
 * ★ 这一节是**用户可见功能**的实际来源，缺一项就少一片能力（且多半不报错）：
 *   · 没有 `compute` → compareCrystals 不存在（双晶体数值对比没了）
 *   · 没有 `quiz`    → 8 个 teach 工具全都不存在（出题/判分/错因/费曼/推荐）
 *   · 没有 `mastery` → 模型不知道学生哪些已掌握；推荐工具会如实回"未接入"
 *   · 没有 `convStore` → 刷新后对话全丢
 *
 * ★ 确定性计算的唯一来源：**`modules/crystal/tools.js` 那一批**。
 *   出题引擎与对比工具都用它，不另写一份——密度计算里有 Z 陷阱
 *   （Z 是化学式单位数，不是晶胞原子数：NaCl 取 8 会算出 4.37 而真值 2.19，
 *   数值不荒谬所以极难发现）。另写一份就必然丢掉那个守卫。
 */
const compute = {
  cellVolume: crystalTools.cellVolume,
  atomCount: crystalTools.atomCount,
  computeDensity: crystalTools.computeDensity,
  nearestSameAtomDistance: crystalTools.nearestSameAtomDistance,
  parseFormula,
}

const quiz = createQuizEngine({ loadData: getCrystalData, compute, catalog: CATALOG })

/**
 * 掌握度模型：答对 +1 / 答错 −1 / 复述通过 +2；连续两次答对即标记已掌握。
 * ★ 只存本机（localStorage），不上传——与 BYOK 的隐私姿态一致。
 * ★ 存储键由**宿主**给出：模块的缺省值是 `crystal.mastery`（模块独立部署时的名字），
 *   而本壳的命名空间是 `chem-agent.*`。不显式传就会写成两套键，
 *   表现为"在独立版里练过的学情，在统一壳里看不到"。
 */
const mastery = createMasteryModel({ storageKey: 'chem-agent.mastery' })

/**
 * 学情按**当前模块**分派。
 * ★ 中枢的 `mastery` 是单槽位（`opts.mastery.summary()` 进感知快照），而两个模块
 *   各有自己的学情。直接传某一个，在另一个模块里就会把**别人的**学情告诉模型 ——
 *   这种错很隐蔽：模型会照着「学生已掌握晶体配位」去讲原子轨道。
 *   这里按当前激活模块选；没有对应学情就不带（返回空对象）。
 * ★ 用闭包延迟取 `app`：它在下面才创建，而 summary() 只会在装配完成之后被调用。
 */
const masteryRouter = {
  summary() {
    const id = app && app.activeModule
    /**
     * ★★ 2026-10-14：这里原先只认 crystal 与 orbit —— **点群模块的学情没接进来** ✗，
     *   于是学生在点群板块练了半天，模型每轮的感知快照里还是"没有学情"（P1–P5 白练）。
     *   三份学情各有其主，按当前模块选；没有对应学情就不带（返回空对象）。
     */
    const m = (id === 'crystal') ? mastery
      : (id === 'orbit' ? orbitMastery : (id === 'symmetry' ? symMastery : null))
    try { return m ? m.summary() : {} } catch (e) { return {} }
  },
}

/**
 * 对话持久化：解决的问题是**刷新后对话就没了**。
 * 学生在晶体视图里问了一半、切页或手机锁屏后浏览器回收页面，回来时上下文全丢
 * ——这在移动端是常态。
 */
const convStore = createConversationStore({ prefix: 'chem-agent.conv' })
/** 演示收藏夹：存本机、跨会话、随时重播（见 store/demo-favorites.js） */
const demoFavorites = createDemoFavorites({ storageKey: 'chem-agent.demoFavorites' })

// ---------------------------------------------------------------------------
// 4. 模块（纯逻辑，可在 Node 测）
// ---------------------------------------------------------------------------
const crystal = createCrystalModule({
  view: createLazyView(),
  catalog: CATALOG,
  loadData: getCrystalData,
  // ★ 四个注入项：quiz/compute 决定 teach 与 compare 工具**存不存在**；
  //   mastery/skills 供费曼复述评估与"下一题推荐"用。
  //   未注入时模块会**如实返回空工具集**，而不是塞一批"尚未实现"的占位工具
  //   （把没实现的工具交给模型，它只会反复调用然后拿到错误）。
  quiz,
  compute,
  mastery,
  skills,
  /**
   * ★ 练习守卫：作答前拒绝"揭示答案"的动作（打开对称元素/空隙/点阵点等图层）。
   *   提示词只能劝，挡不住模型在 explain 节点自行下发——这道闸是结构性的：
   *   facade.applyActions 会把它们挡下来并说明原因（见 quiz/index.js 的 revealLayerSet）。
   *   学生自己在面板上开图层**不受限**（那走 applyIntent，不经这里）。
   */
  practiceGuard: () => quiz.revealLayerSet(),
})

/**
 * 分子对称性模块。
 * ★ 注意它**不接收 view** —— 与晶体模块最本质的差别。
 *   晶体的动作全落在三维视图上（所以要有 view 与惰性代理）；
 *   对称模块的动作是"换哪个分子"，那是它自己的状态。
 *   页面（SymmetryPage）在 mount 时自己构造三维视图，并订阅 facade 的变化。
 *
 * ★ 唯一注入的是**空间群分析器**（晶体示例用，2026-10-01 补）。
 *   此前它只有页面那条路：页面对 NaCl/CsCl 走 `analyzeSpaceGroup`（WASM），
 *   而门面的 `identify()` 走的是分子识别，对晶体返回 `{symbol:'ERR'}`——
 *   于是**智能体答不出"NaCl 是什么空间群"**（P5 的核心问题），
 *   而学生自己在页面上看得见答案。同一件事两条路、agent 那条没接，是本仓库
 *   反复踩过的那类缺口。现在两条路都从这一个注入点走。
 *
 * ★ 为什么**惰性**动态导入：space-group.js 依赖 @spglib/moyo-wasm 与
 *   `…moyo_wasm_bg.wasm?url`（Vite 专有后缀）。静态 import 会把 WASM 拖进首屏包，
 *   而绝大多数会话根本不会分析晶体。缓存模块对象，避免重复 import。
 */
let _spaceGroupMod = null
const loadSpaceGroup = async () => {
  if (!_spaceGroupMod) _spaceGroupMod = await import('@modules/symmetry/space-group.js')
  return _spaceGroupMod
}
/**
 * 点群观鉴：**练习闭环**（用户第 7 条：套用轨道那套流程）。
 * ★ 与轨道同一个写法：题库与学情都是**模块自带**的自包含引擎，宿主只做两件事 ——
 *   `configure`（把面板/运行时/知识库注入）与 `createModule({quiz, mastery})`（注册教学工具）。
 * ★ `gotoExample` 是"去看这个分子 →"的落点：模块内不 import 自己的 facade（会成环），
 *   所以由宿主把它接到动作通路上 —— 与"用户点按钮"和"模型下发"是同一条路。
 */
const SymQuestionEngine = SymQuiz
SymQuestionEngine.configure({
  /**
   * ★ 点群的"运行时"就是**模块自己的状态**（与轨道不同：轨道把状态放在页面闭包里）。
   *   所以这里把门面快照包成一个最小的 `getState()` —— 学情推荐要用它读当前点群
   *   （快照字段名是 `pointGroup`，不是 `symbol`）。
   */
  getApp: () => ({ getState: () => ({ symbol: symmetry.facade.getSnapshot().pointGroup }) }),
  getPanel: () => panel,
  getKnowledge: () => knowledge,
  gotoExample: (id) => symmetry.facade.applyActions([
    { action: 'loadExample', params: { id: id } },
  ]),
})
const symMastery = SymMastery
symMastery.configure({
  storageKey: 'chem-agent.symmetry.mastery',
  getApp: () => ({ getState: () => ({ symbol: symmetry.facade.getSnapshot().pointGroup }) }),
})

const symmetry = createSymmetryModule({
  /**
   * ★★ 2026-10-12（用户要求）：进入点群观鉴的默认分子改成**甲烷**。
   *
   * 原先写的是 `'water'`。改的理由（也是"为什么甲烷是好默认"）：
   *   · 甲烷是 **Td**，对称元素 **5 个**（4 个 C₃ + 3 个 C₂ + 6 个 σd，群阶 24）——
   *     进页面就能看到"对称性不只是几个镜面"，而水只有 3 个元素、阶 4，太单薄；
   *   · 它还是**正四面体**的教科书例子，学生一眼能对上实物（与轨道那页的 sp³ 一脉相承）；
   *   · 顺带把两处默认值**统一**：`createSymmetryFacade` 在没给 id 时取示例表**第一个**，
   *     而示例表第一个正是 methane —— 原先 main.js 用 'water' 覆盖了它，两处各说一套。
   */
  initialId: 'methane',
  /** 出题引擎 + 学情：注入了才有 generateQuestion / explainConcept / recommendNext / updateMastery */
  quiz: SymQuestionEngine,
  mastery: symMastery,
  /** (structure) => Promise<空间群分析结果>；第一次调用时才加载 WASM */
  spaceGroup: async (structure) => (await loadSpaceGroup()).analyzeSpaceGroup(structure),
  /** 同步包装：只在 spaceGroup 已解析之后被调用（那时模块必然已加载） */
  operationsToElements: (ops) => (_spaceGroupMod
    ? _spaceGroupMod.operationsToSymmetryElements(ops) : []),
})

/**
 * 原子轨道模块。
 * ★ 与前两个模块的结构性差别：**它的运行时由页面创建**（状态住在页面的闭包里，
 *   上游的架构就是 DOM 当值的中介——见重构计划 P7）。
 *   所以这里不传 view，而是由页面在 mount 时通过 `module.attach(runtime)` 交进来。
 *   `canApplyActions()` 据此返回"运行时在不在"，见 modules/orbit/facade.js。
 *
 * ★ 出题引擎 / 学情 / 错因诊断**暂未注入**——所以 teach 类工具是**如实为空**的
 *   （descriptor 里也相应地把那 8 个放在 plannedTools，见那里的说明）。
 *   接入它们的下一步：把上游 `js/agent/question-engine.js`（719 行）与
 *   `mastery-model.js`（121 行）搬进 modules/orbit/，在这里注入。
 */
/**
 * ★ 注入清单：
 *   · quiz / diagnosis —— 决定那 8 个 teach 类工具**存不存在**（未注入则如实为空）
 *   · mastery          —— 学情（推荐与费曼评估要用）
 *   · getApp / getPanel / getSceneBridge —— 出题引擎要读当前轨道、发提示、驱动分镜
 *     （上游靠 `window.OrbitApp` 互抓；这里改成注入。用闭包延迟取，
 *      因为 `panel` / `app` / `knowledge` 都在本行之后才创建。）
 */
const orbitMastery = OrbitMastery
OrbitMastery.configure({
  // ★ 存储键由宿主给：模块的缺省值不得指向具体命名空间
  storageKey: 'chem-agent.orbit.mastery',
  getApp: () => orbit.facade.getRuntime(),
})
OrbitQuiz.configure({
  getApp: () => orbit.facade.getRuntime(),
  getPanel: () => panel,
  getSceneBridge: () => app.storyboard,
  getKnowledge: () => knowledge,
})

const orbit = createOrbitModule({
  quiz: OrbitQuiz,
  diagnosis: OrbitDiagnosis,
  mastery: orbitMastery,
  // 费曼复述的入口要用技能目录（取 feynman 技能的评分要点）
  skills,
})

/**
 * 模块 id → 模块对象。
 * ★ 为什么需要这张表：面板的空态、设置项这些**宿主层**的东西要按当前模块取内容，
 *   而 `app.listModules()` 只给 id。手写三处 `if (id === 'crystal')` 会在加第四个
 *   模块时静默漏掉一个分支——那种漏洞表现为"新模块下显示的还是别人的话"。
 */
const MODULES_BY_ID = { crystal, symmetry, orbit }

/**
 * 界面语言（宿主级偏好）。
 *
 * ★ 现在有**两个**消费者，缺一不可：
 *   ① `@i18n` 运行时本身 —— 全站的键式取值（`t()`）与 DOM 扫描替换（`sweep`）。
 *   ② 点群观鉴模块 —— 它有自己的 i18n（移植自上游，带 `symmetry_viewer_lang`）。
 *      下发走的是**模块的门面动作** `setLanguage`，而不是宿主伸手去改它的内部状态，
 *      这样人改与模型改是同一条通路：模块自己持有状态，页面 `renderFromState`
 *      再把它落到 i18n 上，感知快照与痕迹也跟着有。
 *   ★ 只做 ① 的表现是"顶栏变了、点群观鉴页没变"；只做 ③ 则是反过来；
 *     少了 ② 则"界面全英文、模型读到的知识条目还是中文"。
 *     三者写在同一处，才不会有人只改一半。
 * ★ 存储键共用运行时导出的 `STORAGE_KEY`（`chem-agent.ui-lang`）——
 *   宿主另写一个字面量就会出现两处键名，改一个忘一个。
 * ★ 语言是**宿主级偏好**：模块页换语言不该重建几何（orbit 的等值面要十几秒），
 *   各页面自己订阅 `langchange` 决定"重渲染什么"。
 */
function getUiLang() {
  try { return localStorage.getItem(UI_LANG_KEY) === 'en' ? 'en' : 'zh' } catch (e) { return 'zh' }
}
function setUiLang(lang) {
  const v = (lang === 'en') ? 'en' : 'zh'
  // ① 运行时（它自己会落盘、会派发 langchange，也会同步 <html lang>）
  try { i18n.setLang(v, { force: true }) } catch (e) { /* 运行时不可用时不影响下面的模块下发 */ }
  // ② 知识库：条目在**读取那一刻**按语言映射（它不进 DOM，扫描替换够不着）
  try { setKnowledgeLang(v) } catch (e) { /* 译文表未加载时忽略 */ }
  // ③ 点群观鉴模块
  try {
    symmetry.facade.applyActions([{ action: 'setLanguage', params: { lang: v } }])
  } catch (e) { /* 模块未就绪（装配早期）——下一次换页会重来 */ }
}
// 启动时把存下来的偏好**推进模块**：否则点群观鉴页一挂载就按它自己的默认 'zh'
// 把用户先前的选择冲掉（页面的 renderFromState 以模块状态为准）。
setUiLang(getUiLang())

// ---------------------------------------------------------------------------
// 4b. 三维背景色：**跟随界面主题**，但尊重用户的显式选择
// ---------------------------------------------------------------------------
/**
 * ★ 这一节兑现的是「两套都留，随主题切」的后半句。
 *   晶体模块的 `bgColor` 是一个**模块设置**（`getVisualColor('bgColor')`），
 *   它的默认值是白色（教材插图与投屏的惯例）——它**不知道**宿主此刻是深色还是浅色。
 *   于是只做"两套都留"的话，深色主题下会得到"深色页面里嵌一块白画布"。
 *
 * ★ 语义（凭什么决定跟不跟）：**用户没表达过偏好就跟随主题，表达过就一直接尊重**。
 *   难点在于"用户是否表达过"这件事在模块存储里看不出来——我们自己写的值
 *   和用户选的值长得一样。故把"用户改过背景色"这个**事实**记在宿主自己的
 *   settings 里（`bgColorOverridden`），而不是去猜。
 *   （这个信号由设置弹层提供：`settingsPopup.touchedExternal()` 告诉宿主
 *     本次保存里用户手改过哪些外挂字段。）
 */
/**
 * 「没被用户自定义过就跟随主题」的视觉颜色。
 *
 * ★ 品红色源：`projects/crystal/H5/src/lib/scene-builder.js:1267-1273` 的晶胞线框用
 *   `getVisualColor('wireframeColor')`，而默认值是 **#000000** —— 浅色主题下没问题
 *   （黑线叠白底，对比度 5.74:1），**深色主题下等于看不见**（黑线叠 #0b1020 = 1.07:1，
 *   远低于非文本的 3:1 底线）。所以它必须与画布底色一样"按主题自动取白/黑"。
 * ★ 深色线框色取 `#e8ecf7`（就是 tokens.css 深色的 `--text`）：@0.6 透明度叠 #0b1020
 *   的实测对比度是 **6.25:1**（换成 #8fa3c8 只有 3.39:1，太弱）。
 */
const THEME_VISUAL_COLORS = {
  light: { bgColor: '#ffffff', wireframeColor: '#000000' },
  dark: { bgColor: '#0b1020', wireframeColor: '#e8ecf7' },
}

/**
 * 按当前主题写回"用户没表达过"的视觉颜色。
 *
 * ★ 判据是 `settings.get()[key + 'Overridden']` —— 那是"用户在设置里**真的改过**
 *   这个颜色"的标记（由弹层的 `touchedExternal()` 提供）。用户表达过就一尊重重，
 *   我们不再替他改（这正是 main.js 里那句"没自定义过就跟随主题，表达过就尊重"）。
 */
function applyThemeVisualColors(resolved) {
  const want = THEME_VISUAL_COLORS[resolved] || THEME_VISUAL_COLORS.light
  let changed = false
  for (const key of Object.keys(want)) {
    if (settings.get()[key + 'Overridden']) continue   // 用户选过 → 不碰
    if (getVisualColor(key) === want[key]) continue
    setVisualColor(key, want[key])
    changed = true
  }
  if (changed) crystal.facade.refreshScene && crystal.facade.refreshScene()
}

// ---------------------------------------------------------------------------
// 5. 设置（BYOK）+ 声明式设置弹层
// ---------------------------------------------------------------------------
const settings = createSettingsStore({
  storageKey: 'chem-agent.settings',
  /**
   * ★ 模块参数必须有默认值（用户报「晶体模块参数里显示 undefined」的根因）。
   *
   *   `modules/crystal/facade.js` 声明的这四项**没有走 get/set 外挂通道**，
   *   所以弹层是从本 store 里读的；而本 store 原先没有这四个键 ⇒ 读出来是 undefined
   *   ⇒ 滑块写出字面量 `undefined`、读数显示 `×undefined`、下拉显示空白。
   *   更糟的是"静默数据损坏"：不动任何滑块按「保存」，滑块的中点会被当成用户的选择写进存储，
   *   再经 onSaved 下发到三维视图 —— 用户只是打开看了一眼设置，外观就被改了。
   *
   *   取值与视图默认值同源：`modules/crystal/view-props.js` 的 DEFAULTS
   *   与下面 EMPTY_PROPS 一致（改一处要一起改）。
   */
  defaults: {
    atomScale: 1, stickRadius: 0.08, opacity: 0, cellDisplayMode: 'conventional',
    // 匿名使用统计：默认开启；设置里可关，DNT/GPC 也会强制关闭（见 shell/analytics.js）。
    analytics: true,
  },
  // ★ 「清除本机数据」必须真的清干净。学情、悬浮球位置、演示收藏是**静态键**，
  //   列出来即可；对话是**动态键**（索引 + 每个会话一个），静态列表表达不了，
  //   交给 onClearAll —— convStore 在上面已经建好，所以这里可以闭包直接用。
  //   漏了这些的表现是"点了清除，学情与对话其实还在"，且不报错。
  //
  // ★ 2026-10-15 补齐：原先这里只有三个键，**漏了 7 个** ——
  //   主题、全局界面语言、点群页遗留的语言键、自定义量子态预设、点群外观设置、晶体视觉颜色。
  //   它们的症状不是"清不掉"，而是**用户以为清了、偏好其实原样还在**：
  //   清完 `location.reload()`，主题与语言照旧，看着就像"清除没生效"。
  clearKeys: [
    'chem-agent.mastery', 'chem-agent.panel.fabPos', 'chem-agent.demoFavorites',
    'chem-agent.theme',              // 界面主题
    'chem-agent.ui-lang',            // 全局界面语言
    'symmetry_viewer_lang',          // 点群页的语言键（页面上的入口已撤，键还在，一并清）
    'orbit.statePresets',            // 轨道：用户命名的量子态预设
    'symmetry_viewer_settings',      // 点群：外观与配色
    'crystal_settings',              // 晶体：视觉颜色（含 103 项逐元素配色）
    'chem-agent.analytics.id',       // 匿名访客 ID（统计用；清掉即断开与历史记录的关联）
  ],
  /**
   * ★★ 2026-10-14（用户："之前数据清理了，为什么也显示已掌握"）：
   *
   *   真因：三份学情用了**三个不同的键** —— 只有晶体那份由宿主注入了 `chem-agent.mastery`
   *   （见上面 `createMasteryModel({storageKey})` 的说明），而 `orbit.mastery` 与
   *   `symmetry.mastery` 是**模块自己的缺省键** ✗ ⇒ 上面那份静态 `clearKeys` 只清得掉晶体，
   *   轨道与点群的学情**原地不动** ⇒ 清完数据再打开「练习」，P1 依然标着"已掌握"。
   *
   *   改：**让模块自己重置**（键归它所有，宿主不枚举键名 —— 枚举法漏一个就静默失效）。
   *   静态 `clearKeys` 留着当兜底。
   */
  onClearAll: () => {
    try { convStore.clearAll() } catch (e) { /* 忽略 */ }
    try { analytics.resetIdentity() } catch (e) { /* 统计未初始化时忽略 */ }
    for (const m of [mastery, orbitMastery, symMastery]) {
      try { if (m && typeof m.reset === 'function') m.reset() } catch (e) { /* 忽略 */ }
    }
    // ★ IndexedDB 里那个"保存图片的目录句柄"也要清 —— 它指向用户授权过的**一个真实磁盘
    //   目录**，而静态键列表碰不到它（它不在 localStorage 里）。
    //   ★ 故意**不 await**：被别的标签页占着连接时 `deleteDatabase` 会一直 blocked，
    //     等它就把"清除 → 刷新"这条链路卡住了；宁可这次删不掉也不让按钮看着没反应。
    try {
      if (typeof indexedDB !== 'undefined') {
        const req = indexedDB.deleteDatabase('chem-agent-fs')
        req.onerror = req.onblocked = () => { /* 忽略：下次点清除还会再删一次 */ }
      }
    } catch (e) { /* 忽略 */ }
  },
})

/**
 * 匿名使用统计。
 * ★ init 是异步健康检查：纯静态部署（没有统计服务）时它会**静默保持关闭**，
 *   不产生每页 404，也不影响任何主功能。
 */
const analytics = createAnalytics({
  isEnabled: () => settings.get().analytics !== false,
})
analytics.init()
// 三个练习引擎的本地判定不经过模型；它们派发 DOM 事件，由壳统一上报。
window.addEventListener('chem-agent:quiz-submit', (e) => {
  try { analytics.quizSubmit(e.detail || {}) } catch (err) { /* 统计失败不影响答题 */ }
})

const settingsPopup = createSettingsPopup({
  store: settings,
  // 智能体自身的设置 + **界面**（语言/主题）+ **模块自己的小参数**，用同一套声明式 schema
  schema: DEFAULT_SCHEMA.concat([
    {
      /**
       * 界面语言。
       *
       * ★ 走 `get`/`set` **外挂通道**（与配色那批同一机制）：语言的真源是 i18n 运行时
       *   自己的持久化（`chem-agent.ui-lang`），设置弹层只是它的一个**视图** ——
       *   塞进宿主 settings store 就等于同一份数据两个真源（改一处另一处不变）。
       * ★ 为什么要有这一项：此前**只有首页**那一行能换语言，用户报"除了首页，
       *   似乎无切换语言处"。设置弹层在每一页都能打开（面板 ⚙ / 首页入口），
       *   所以它是第二个、也是与模块无关的入口。
       * ★ `onChange` 是**立即生效**（不等按保存）：语言是"所见即所得"的偏好，
       *   改完要马上看到效果；`set` 里再判一次"值没变就不动"，
       *   免得按「保存」时白白重挂一次页面。
       */
      key: 'uiLang',
      label: '界面语言',
      type: 'select',
      options: [['zh', '中文'], ['en', 'English']],
      get: () => getUiLang(),
      set: (v) => { if (v !== getUiLang()) setUiLang(v) },
      onChange: (v) => { if (v !== getUiLang()) setUiLang(v) },
    },
    {
      key: 'theme',
      label: '界面主题',
      type: 'select',
      options: [['system', '跟随系统'], ['dark', '深色'], ['light', '浅色']],
      hint: '晶体三维视图的背景会一并切换（白底更接近教材插图与课堂投屏）',
    },
    {
      key: 'analytics',
      label: '匿名使用统计',
      type: 'checkbox',
      hint: '只上报页面与功能使用次数；不上传对话内容、API Key 或个人身份信息。关闭后立即停止。',
    },
  ], crystal.settings),
  groups: [
    /**
     * ★ 「界面」排在第一组：它是**用户第一次打开设置最可能想调的东西**，
     *   而且与模块无关（英语用户第一件事就是把界面切成英文）。
     * ★ 顺序即优先级；每组可折叠，第一组默认展开（见 settings-popup 的 makeSection）。
     */
    { title: '界面', keys: ['uiLang', 'theme'], open: true },
  ].concat(DEFAULT_GROUPS, [
    {
      // ★ 标题不带括号（用户明确要求）：括号里那句是写给开发者的使用场景。
      id: 'crystalParams',
      title: '晶体模块参数',
      keys: ['atomScale', 'stickRadius', 'opacity', 'cellDisplayMode'],
    },
    {
      // ★ 配色项由**模块**声明（见 modules/crystal/settings-visual.js），
      //   但它们的值存在模块自己的 localStorage 里，不经本 store——
      //   弹层只是那份数据的**视图**（schema 里的 get/set 外挂通道）。
      title: '三维配色',
      keys: crystal.settings.filter((x) => x.type === 'color').map((x) => x.key),
    },
    {
      id: 'elementColors',
      title: '逐元素配色',
      keys: ['elementColors'],
    },
  ]),
  // 「匿名使用统计」并入原有的「数据与隐私」分区（见 settings-popup 的 privacyKeys）。
  privacyKeys: ['analytics'],
  privacyNote: '· 学情、对话与设置只存本机浏览器，不上传。\n'
    + '· 匿名使用统计只上报页面与功能次数（可在下方关闭），不上传对话内容、API Key 或身份信息。\n'
    + '· 密钥只发往你填写的接入点，不经过任何第三方中转。\n'
    // ★ 2026-12-02（用户问"key 有没有加密"）：这句必须说实情 —— localStorage 是**明文**
    //   落盘的。写了"加密"才是骗人；写清"不加密 + 有个不落盘的开关"才有用。
    + '· 密钥按明文存在本机（未加密，任何能打开本机浏览器数据的人都读得到）；勾选「仅在本次保存」可让它不写磁盘、关掉浏览器即失效。',
  testConnection: LLMClient.testConnection,
  about: '<b>结构化学教学智能体</b><br>纯前端 · 计算层确定性求值（防幻觉）<br>'
    + '模型由使用者自备（BYOK），本工具不提供额度',
  onSaved: (s) => {
    // 主题：落到 theme.js（它管理 data-theme 与持久化）
    // ★ 两条路径共用同一个真源：theme.js 的 localStorage 键是 'chem-agent.theme'，
    //   设置面板只是它的一个入口，不另存一份（否则"改了一处、另一处没变"）。
    if (s.theme) setTheme(s.theme)
    // 隐私开关：关掉立即清空待发队列并停止健康检查/定时上报；重新打开则重新探测服务。
    try { analytics.setEnabled(s.analytics !== false) } catch (e) { /* 统计失败不影响保存 */ }
    // 模块参数要落回视图，且走动作通路（这样感知层能记进痕迹）
    try {
      crystal.facade.applyActions([
        { action: 'setAppearance', params: { atomScale: s.atomScale, stickRadius: s.stickRadius, opacity: s.opacity } },
        { action: 'setCellDisplayMode', params: { mode: s.cellDisplayMode } },
      ])
    } catch (e) { /* 不在晶体页时无视图可落，忽略——不是错误 */ }

    /**
     * ★★ 2026-10-12（用户第 2 条）：配好 Key、连接成功之后，那句红字**必须消失**。
     *   它是留在消息区里的**消息**（不是状态灯），不主动撤就永远挂着 ——
     *   学生会以为"还没配好"，然后在设置里反复填。
     *   这里一次撤掉全部"未配置"提示（消息 + 提示条），并给一句明确的成功回执。
     */
    try {
      if (settings.hasKey() && panel) {
        const n = typeof panel.clearNoKeyNotices === 'function' ? panel.clearNoKeyNotices() : 0
        if (n > 0) panel.addChip(t('shell.panel.keyReady'), 'info')
      }
    } catch (e) { /* 撤提示失败不该影响保存本身 */ }

    /**
     * ★ 用户**亲手**改过背景色 ⇒ 从此不再替他按主题覆盖。
     *   这个判断不能靠"模块存储里有没有 bgColor"——我们按主题写进去的值
     *   和用户选的值在存储里长得一模一样，分不出来。
     *   弹层的 `touchedExternal()` 给的是"本次保存里用户动过哪些外挂字段"，
     *   那才是可靠信号。
     */
    try {
      const touched = typeof settingsPopup.touchedExternal === 'function' ? settingsPopup.touchedExternal() : []
      // ★ 通用化：**任何一个** `vc_*` 视觉色被用户亲手改过，就为它立一个
      //   `<key>Overridden` 标记（原来只处理 bgColor）。线框色也要靠这个标记
      //   才能既"跟随主题"又"尊重用户"。
      const flags = {}
      for (const k of touched) {
        if (k && k.indexOf('vc_') === 0) flags[k.slice(3) + 'Overridden'] = true
      }
      if (Object.keys(flags).length) settings.set(flags)
    } catch (e) { /* 拿不到改动清单时保守起见不动——保持现状不会出错 */ }

    /**
     * ★ 视觉颜色（背景/线框/空隙/点阵点/元素颜色…）**改完必须重建三维场景**：
     *   配色是在建场景时读进材质的，不是每帧读。不重建的表现是
     *   "用户改完颜色以为什么也没发生"——本仓库最典型的一类静默失效。
     */
    try { crystal.facade.refreshScene && crystal.facade.refreshScene() } catch (e) { /* 不在晶体页时无场景可重建 */ }
  },
})

// 把当前主题同步进设置面板（它的初值要反映实际状态，否则面板显示与实际不符）
settings.set({ theme: getTheme() })

// 让三维画布底色**跟随**当前主题（用户没自定义过背景色时）。
// ★ 订阅而不是只调一次：切主题时画布不重绘就会留下"页面变了、画布没变"的错位。
//   ★ 这里只处理**画布底色**；页面其余部分的颜色由 CSS 变量自己随 data-theme 变，
//     不需要 JS 参与（能交给 CSS 的就不要用 JS 转发，否则又是一个双真源）。
applyThemeVisualColors(resolvedTheme())
onThemeChange((_theme, resolved) => applyThemeVisualColors(resolved))

// ---------------------------------------------------------------------------
// 7. 智能体（中枢 + 模块）
// ---------------------------------------------------------------------------
/**
 * 模块 → 它在统一壳里的主页路由。
 *
 * ★ 导航是**宿主**的事：中枢只负责"该用哪个模块"，不该知道 URL 长什么样。
 *   所以中枢 via `onActiveChange(id)` 通知，由这里决定跳去哪。
 */
const MODULE_HOME_ROUTE = { crystal: '#/crystal', orbit: '#/orbit', symmetry: '#/symmetry' }

/**
 * 板块的**子页**路由前缀（这些页面也属于同一个板块）。
 *
 * ★★ 2026-10-12（用户报："在晶典在线里点练习，应显示晶典在线对应的选项"）：
 *   `currentBoardId()` 原先只做**精确匹配**首页路由 —— 而晶典在线除了库页 `#/crystal`，
 *   还有**查看页** `#/viewer/<id>` 与**对比页** `#/compare/<id>`；
 *   学生站在查看页上点「练习」，被判成"不在任何板块" ⇒ 弹出"先选板块"的清单 ✗
 *   （他明明就在晶典在线里）。这里把子页前缀登记上，判定改成"首页精确匹配 + 子页前缀匹配"。
 * ★ 只登记"确实属于该板块"的页面：例如 `#/settings` 不属于任何板块，不要往里塞。
 */
const MODULE_SUB_ROUTES = {
  crystal: ['/viewer/', '/compare/'],
  orbit: [],
  symmetry: [],
}

/**
 * ★★ 2026-10-08：**最近一个场景模块**（"用户刚刚在哪个板块"）。
 *
 * 为什么要有它：用户在轨道页让智能体改轨道、思考期间点了「回门户」，
 * 此时中枢的 activeId 已经是 null（首页刻意不带模块归属）——只按"此刻的模块"办，
 * 那一轮的动作会以"没有活跃模块"收场（用户报的「思考中返回主界面会导致动作请求失败」）。
 * 而"他刚在哪儿"宿主一直知道：模块**变成活跃**时记一笔，回门户时**不清**。
 */
let lastSceneModuleId = null

/**
 * ★★ 2026-11-27（用户："在晶体库问 NaCl 和 CsCl 的对比，没有跳转"）：
 *   **最近看过的晶体**。库页本身没有三维视图，而模型下发的动作（openCompareView、
 *   setLayer、setView…）全都落在视图上。学生说"打开 NaCl 看看"，动作里通常会带
 *   `loadCrystal`，宿主据此跳到查看页；但"把这两个对比一下"这类动作可能只带
 *   `b`（第二个晶体），此时宿主至少要知道**左边那一侧是谁**。
 *   记在宿主而不是模块里：这是"学生最近在哪个页面"，与模块的知识无关。
 */
let lastCrystalId = ''
function rememberCrystal(id) {
  if (typeof id === 'string' && id) lastCrystalId = id
}

/**
 * 这条路由是不是"可驱动的三维视图页"（查看页 / 对比页）。
 * ★ 供分镜的 `canNavigate()` 同步判断「上一步」能不能跨页回退：
 *   不支持的页面（库页、门户）如实禁用，而不是点了再失败。
 */
function isSnapshotRoute(route) {
  const p = String(route || '').replace(/^#/, '').split('?')[0]
  return p.startsWith('/viewer/') || p.startsWith('/compare/')
}

/**
 * 按快照里的 `route` 把页面换回去，并**等到目标页真正挂上**。
 *
 * ★★ 2026-12-05（用户："演示打开对比模式后，点「上一步」回不到非对比模式"）：
 *   分镜的「上一步」一直只还原视图状态，不换页 —— 跨页演示退到"跨页之前"那一步时，
 *   页面还停在对比页，而还原的是查看页快照。模块只能把单视图状态按对比页的两侧套，
 *   对照关系当场丢失（实测：hash 仍是 `#/compare/naCl?b=fcc`，两侧都变成查看页状态）。
 *
 * 就绪判据与 `ensureModuleReady` 同一套，不能只看"有晶体适配器"：
 *   ① 完整 hash（含 `?b=`）等于目标；② 已挂载适配器的种类与目标路由一致；
 *   ③ 适配器存在。
 * ★ 用 router.replace 而不是压栈：演示会反复换页，压栈会让浏览器「返回」退很多步。
 *
 * @param {string} route 快照里的路由（`#/viewer/naCl` / `#/compare/naCl?b=fcc`）
 * @returns {Promise<boolean>} 目标页是否真的就绪
 */
async function ensureSnapshotRoute(route) {
  const raw = String(route || '')
  if (!raw) return false
  const hash = raw.startsWith('#') ? raw : '#' + raw
  const path = hash.slice(1).split('?')[0]
  const want = path.startsWith('/compare/') ? 'compare'
    : path.startsWith('/viewer/') ? 'viewer' : ''
  if (!want) return false

  const mountedKind = () => {
    const ad = getCrystalAdapter()
    const pr = ad && typeof ad.getProps === 'function' ? ad.getProps() : null
    if (!pr) return ''
    if (pr.mode === 'compare') return 'compare'
    return pr.crystalId ? 'viewer' : ''
  }
  const ready = () => {
    const cur = (typeof location !== 'undefined' && location.hash) || ''
    if (cur !== hash) return false
    return !!getCrystalAdapter() && mountedKind() === want
  }
  if (ready()) return true
  if (((typeof location !== 'undefined' && location.hash) || '') !== hash) {
    router.replace(hash.slice(1))
  }
  const t0 = Date.now()
  while (Date.now() - t0 < 8000) {
    await new Promise((r) => { setTimeout(r, 120) })
    if (ready()) return true
  }
  return false
}

/**
 * 把某个模块的页面**叫回来**（切路由 + 等它的运行时挂上），返回是否就绪。
 *
 * ★ 动作属于模块 X 而 X 的页面已卸载时，`facade.canApplyActions()` 为假，
 *   `applyActions` 只会回一句"不在页面上"。中枢因此在这一步前先调用本函数：
 *   学生看到的画面才会与智能体正在讲的东西对上。
 */
async function ensureModuleReady(id, hint) {
  /**
   * ★★ 这里必须用 **MODULES_BY_ID**（main.js 里 createXxxModule 造出来的**活模块**），
   *   而不是 `listDeclaredModules()` —— 后者给的是**描述符**（id/title/工具清单），
   *   它**没有 facade**。用描述符会让"就绪"判据恒真（`!(undefined && …)` === true），
   *   于是直接返回"已就绪"、一次都不导航 —— 表现与没修一模一样，
   *   而且不报错（本轮实测就是这么撞上的：ok:true、hash 还是 #/）。
   *
   * ★ hint 是当前要执行的动作（由分镜/演示透传）。当它是 `loadCrystal` 时，
   *   目标不是模块首页，而是**该晶体的查看页**：学生在库页说"打开 NaCl"，
   *   必须直接进 `/viewer/<id>`；只回 `/crystal` 仍然没有三维视图，
   *   loadCrystal 会以"当前没有可驱动的三维视图"失败。
   */
  const mod = MODULES_BY_ID[id]
  if (!mod) return false

  // 分镜队列里的步骤字段叫 `name`，工具动作对象里叫 `action`；两者都认。
  // 一步多动作时，真正决定"去哪一页"的是组里的 loadCrystal / openCompareView。
  const acts = hint
    ? (Array.isArray(hint.actions) && hint.actions.length ? hint.actions : [hint])
    : []
  const findAct = (n) => acts.find((a) => a && (a.action === n || a.name === n))
  const load = findAct('loadCrystal')
  const cmp = findAct('openCompareView')
  /**
   * ★★ 2026-12-06（用户截图：演示第 8 步「回到 NaCl 查看页 + 重置图层」整组「未执行」）：
   *   `navigateTo` 现在是**中枢级的演示动作**（见 app.js 的 validateNavigationParams）。
   *   宿主负责在动作真正执行前把页面换过去：这里从模块声明的 routes 算出目标 hash，
   *   后面的 ready()/router.replace 会等目标页（查看页/对比页）真正挂上。
   *   ★ 若宿主不认这一步，`facade.applyActions` 只会拿到同组其余动作、落在旧页面上，
   *     "回到查看页"就变成一句空话。
   */
  const nav = findAct('navigateTo')

  /**
   * ★★ 2026-12-04（用户："演示跨到对比页后，第 1 步的逐侧动作全丢了"）：
   *   **"页面已就绪"必须指"目标那一页已挂载"，而不是"有一个晶体适配器"。**
   *
   *   实测根因（tmp/voids-v2-probe.mjs）：第 1 步的 `openCompareView` 自己走
   *   `location.hash = '#/compare/…'`，而 hashchange 是**下一拍**才派发的 ——
   *   同一批里紧随其后的 `setLayers` / `setAtomVisibility(side:'left')` 于是落在
   *   **旧查看页**适配器上；对比页随后按默认状态建出来（Na 还在、化学键还开着、
   *   右侧也没有空隙），旁白却继续念。分镜记的是 ok，所以整条演示"看起来播完了"。
   *
   *   ⇒ 这里用两件事把页面身份钉死：
   *     · `mountedViewKind()` 读**已注册适配器**的公开状态（ComparePage 的
   *       getViewProps() 明确给 `mode:'compare'`，查看页没有这个字段）；
   *     · `pathKind()` 读当前 hash 指向的页面种类。
   *   两者不一致 ⇒ 正在换页（hash 已改、页面还没挂），先等它落定再干活。
   */
  const mountedViewKind = () => {
    const ad = getCrystalAdapter()
    const pr = ad && typeof ad.getProps === 'function' ? ad.getProps() : null
    if (!pr) return ''
    if (pr.mode === 'compare') return 'compare'
    return pr.crystalId ? 'viewer' : ''
  }
  const pathKind = () => {
    if (router.currentPath.startsWith('/compare/')) return 'compare'
    if (router.currentPath.startsWith('/viewer/')) return 'viewer'
    return ''
  }
  const dead = () => !!(hint && typeof hint.isDead === 'function' && hint.isDead())
  if (id === 'crystal') {
    const t0 = Date.now()
    while (mountedViewKind() && pathKind() && mountedViewKind() !== pathKind()) {
      if (Date.now() - t0 > 8000) {
        // 超时不是"就绪"：下面按当前（旧）页面继续，动作会如实失败，旁白也不会假装成功。
        break
      }
      await new Promise((r) => { setTimeout(r, 120) })
      if (dead()) return false
    }
  }

  /** 用模块自己声明的路由生成 hash —— 宿主不抄一份路由形状（见 facade.routes） */
  const hashOf = (target, params) => {
    const list = (mod.facade && mod.facade.routes) || []
    const r = list.find((x) => x && x.target === target)
    try { return r && typeof r.hash === 'function' ? r.hash(params) : '' } catch (e) { return '' }
  }

  /**
   * 目标路由：'#/viewer/<id>' 或 '#/compare/<a>?b=<b>'，空串表示"就地执行"。
   *
   * ★ 判据全部来自**这一步要做什么**，而不是"库里有没有视图"：
   *   · openCompareView → 对比页（缺 a 时用最近看过的晶体补）
   *   · loadCrystal     → 该晶体的查看页
   *   · 其它视图动作     → 最近看过的晶体（没有则无法受理）
   */
  let route = ''
  /**
   * ★ 导航动作优先：`navigateTo` 的目标就是这一步的页面，不该再按"最近看过的晶体"猜。
   *   目标 hash 由模块自己声明的 routes 生成（宿主不抄路由形状）。
   *   `home` 由中枢的 routeList 提供 —— 晶体模块的 routes 里没有它。
   */
  if (nav) {
    const p = nav.params || {}
    if (p.target === 'home') {
      if (dead()) return false
      if (router.currentPath !== '/') router.replace('/')
      const th = Date.now()
      while (router.currentPath !== '/') {
        if (Date.now() - th > 8000) return false
        await new Promise((r) => { setTimeout(r, 120) })
        if (dead()) return false
      }
      return true
    }
    const r = ((mod.facade && mod.facade.routes) || []).find((x) => x && x.target === p.target)
    if (r && typeof r.hash === 'function') {
      try { route = r.hash(p) } catch (e) { route = '' }
    }
  } else if (id === 'crystal') {
    const holdsView = () => !!getCrystalAdapter()
    const onViewer = () => router.currentPath.startsWith('/viewer/')
    if (cmp) {
      const p = (cmp.params || {})
      const a = p.a || p.crystalId || lastCrystalId
      const b = p.b || p.otherCrystalId
      const currentId = (() => {
        const ad = getCrystalAdapter()
        const pr = ad && typeof ad.getProps === 'function' ? ad.getProps() : null
        return (pr && pr.crystalId) || ''
      })()
      /**
       * 已在查看页、且"左边就是当前这块"时可以就地打开对比（`openCompareWith` 会保留
       * 当前视角）。但若动作明确给了另一个 `a`（例如当前在看 CsCl，却要对比 NaCl 与
       * CsCl），就必须导航到对比页 —— 否则会变成"CsCl 与 CsCl"。
       *
       * ★ 2026-12-04：**只有"这一步就是开对比"时才走这条路**。`openCompareWith` 用
       *   `location.hash = …` 改地址，对比页要等下一拍 hashchange 才挂载；若同一步里
       *   还有 `setLayers` / `setAtomVisibility(side)`（nacl-cu-voids 第 1 步正是如此），
       *   它们会落到**旧查看页**适配器上并被丢弃，随后对比页按默认状态建出来。
       *   ⇒ 多动作时一律按下面的 route 先导航，并等目标页真正挂上（见 ready 的 kind 判据）。
       */
      const onlyCompare = acts.length === 1
      if (onlyCompare && holdsView() && onViewer() && (!a || a === currentId)) return true
      if (a && b && a !== b) route = hashOf('compare', { crystalId: a, otherCrystalId: b })
      else if (a) route = hashOf('crystal', { crystalId: a })
    } else if (load) {
      const p = load.params || {}
      // 已在查看页：loadCrystal 就地换晶体并保留视角，比"跳一下再加载"更稳
      if (holdsView() && onViewer()) return true
      if (p.crystalId) route = hashOf('crystal', { crystalId: p.crystalId })
      else if (lastCrystalId) route = hashOf('crystal', { crystalId: lastCrystalId })
    } else if (acts.length) {
      // 纯视图动作（setLayer / setView / setAppearance …）：有视图就就地执行
      if (holdsView() && (onViewer() || router.currentPath.startsWith('/compare/'))) return true
      if (lastCrystalId) route = hashOf('crystal', { crystalId: lastCrystalId })
    }
  } else {
    route = MODULE_HOME_ROUTE[id] || ''
  }

  const routePath = route ? route.replace(/^#/, '') : ''
  const ready = () => {
    // 查看页/对比页就绪的判据是"真的注册了可驱动适配器"，不是模块的 canApplyActions：
    // 后者在库页也会返回真（视图代理存在 ≠ 页面已挂载）。
    if (id === 'crystal' && routePath) {
      /**
       * ★ 比较**完整 hash**，不只 currentPath：对比页的身份包含 `?b=`，
       *   只看 `/compare/naCl` 会把"换成另一块对比"误判成"已经在目标页"，
       *   于是既不导航、动作又被当作幂等跳过 —— 画面停在旧的一对晶体上。
       */
      const cur = (typeof location !== 'undefined' && location.hash) || ''
      const same = cur === route || cur === route.replace(/^#/, '')
      if (!same) return false
      /**
       * ★★ 2026-12-04：hash 对上了还不够 —— `router.navigate` 会**同步**改 hash，
       *   而页面是下一拍才换的。只认"有适配器"就会把**旧查看页**当成对比页已就绪
       *   （实测症状：动作落到旧页面、画面不动，分镜却记成功）。所以还要核对
       *   **已挂载适配器**的种类与目标路由一致（查看页 / 对比页）。
       */
      const ad = getCrystalAdapter()
      if (!ad) return false
      const want = routePath.startsWith('/compare/') ? 'compare'
        : routePath.startsWith('/viewer/') ? 'viewer' : ''
      if (want && mountedViewKind() !== want) return false
      return true
    }
    return !(mod.facade && typeof mod.facade.canApplyActions === 'function') || !!mod.facade.canApplyActions()
  }
  /**
   * ★ `navigateTo` 作为演示动作时，目标页可能不是晶体（轨道/对称性/主页）。
   *   晶体的查看页/对比页走下面的 ready()（要核对适配器种类）；其它模块只认
   *   "路由真的落到了目标路径"，并由路由回调去装配模块。
   */
  if (nav && id !== 'crystal') {
    if (!routePath) return false
    if (dead()) return false
    if (router.currentPath !== routePath) router.replace(routePath)
    const tn = Date.now()
    while (router.currentPath !== routePath) {
      if (Date.now() - tn > 8000) return false
      await new Promise((r) => { setTimeout(r, 120) })
      if (dead()) return false
    }
    return true
  }
  if (!route) {
    // 没有可推导的目标页：能就地执行就算就绪，否则如实返回"办不到"（让模型去用 navigateTo）
    if (id === 'crystal') {
      if (!getCrystalAdapter()) return false
      const want = pathKind()
      const kind = mountedViewKind()
      return !want || !kind || kind === want
    }
    return ready()
  }
  /**
   * ★★ 2026-11-27（用户："点返回后会在查看页与对比页之间来回跳，很久才退出去"）：
   *   学生一旦自己离开（返回/回门户），这一轮演示就**不该再把他拽回去**。
   *   分镜在 `stop()` 之后会把 `isDead()` 置真（generation 变了），这里据此放弃导航。
   *   ★ 不放弃的话，那个正在 await 的步骤会照旧把页面改回去 —— 学生再按返回，
   *     又一次被拽回，看起来就是"两个界面来回跳"。
   */
  if (dead()) return false
  if (ready()) return true
  // ★ 用 replace 而不是压栈：演示会反复切页面，压栈会让浏览器的「返回」要退很多步
  if (router.currentPath !== routePath) router.replace(routePath)
  if (dead()) return false
  // 路由是异步挂载的：hash 变化 → router 回调 → 模块页面 mount → attach 运行时。
  // 轮询到就绪为止（上限 8 秒：实机首张等值面要十几秒，但**运行时挂载**很快）。
  const t0 = Date.now()
  while (Date.now() - t0 < 8000) {
    await new Promise((r) => { setTimeout(r, 120) })
    if (dead()) return false
    if (ready()) return true
  }
  return false
}

const app = createAgentApp({
  modules: [crystal, symmetry, orbit],
  settings,
  llm: LLMClient,
  knowledge,
  skills,
  // ★ 学情一并交给中枢：感知快照会带上它，模型才知道"哪些已掌握、哪些反复出错"。
  //   此前它只在模块内部用于推荐，模型每轮都在不了解学生底细的情况下出题。
  mastery: masteryRouter,
  node: 'explain',
  /**
   * 系统提示词（**发给模型**，不进 DOM）。
   *
   * ★ 为什么是 getter 而不是字符串常量：`buildSystem()` 每轮请求都会读它
   *   （见 `app.js`），写成常量的话"用户在应用里把语言切到英文"之后，模型拿到的
   *   仍然是中文提示词 —— 表现是"界面全英文、回答还是中文"，而且不报错。
   *   getter 让它在**每次组提示词时**现取当前语言。
   * ★ 数值纪律按模块给：原先这段写死了"必须用 queryCrystal"，而在轨道/对称性
   *   模块下那个工具根本不存在，模型照它去调只会失败。模块自己的 roleHint
   *   已经写了各模块的数值纪律（见各模块的 index.js），这里只是宿主侧覆盖。
   */
  prompts: {
    get role() { return t('shell.prompt.role') },
    moduleRoles: {
      get crystal() { return t('shell.prompt.roleCrystal') },
      get orbit() { return t('shell.prompt.roleOrbit') },
      get symmetry() { return t('shell.prompt.roleSymmetry') },
    },
  },
  /**
   * ★ 文本 → 模块的自动路由。
   *
   * 此前 `routeByText()` 已经写好却**零运行时调用方**，模块只能靠 URL 激活；
   * 而首页不设 activeModule，默认停在"第一个注册的模块"（晶体）——
   * 于是从首页问"水分子是什么点群"，模型手里拿的是**晶体的工具**。
   * 这就是"智能体只在晶体下工作"的直接原因。
   */
  routeByText: (text) => routeByText(text),
  // ★ 只在**没有模块归属**的页面上按文本路由（首页）。一旦 URL 已经带着用户
  //   进了某个模块，模块归属就该由 URL 说了算——否则在轨道页问一句晶体的问题
  //   会切走模块，而 view-registry 里注册的还是轨道视图，动作会落到空气上。
  shouldAutoRoute: () => router.currentPath === '/',
  // 让用户看得见"为什么答案换了模块"——否则会被当成 bug 报；
  // 并且**把用户带到那个模块的页面上**（否则模型在讲对称性，画面还停在首页）。
  //
  // ★ 为什么要限定 `router.currentPath === '/'`：only 在"没有模块归属"的页面上
  //   才需要这一跳。进了模块页之后，模块归属由 URL 说了算，这里的跳转会与路由打架。
  //   而且此跳**不会成环**：路由挂载时会再调 setActiveModule(同 id)，
  //   而 setActiveModule 对"值没变"是早返回的。
  //
  // （panel 在本行之后才创建，故用闭包延迟取，与 getPanel 那几处同一手法。）
  onActiveChange: (id) => {
    if (!id) return
    // ★ 记下"最近一个场景模块"：回门户后中枢仍要能把动作落回这个板块（见文件上方
    //   lastSceneModuleId 的说明）。模块**变成活跃**时记，回门户时不清。
    lastSceneModuleId = id
    try {
      const mod = listDeclaredModules().find((m) => m.id === id)
      // ★ 原文里带变量 ⇒ **必须走键**：扫描替换做不到（"已切到「晶体」模块"与
      //   "已切到「原子轨道」模块"是两条不同原文）。见 packages/i18n 顶部的"两张表"说明。
      // ★ 模块名本身也要翻一道：descriptor 的 `title` 是中文原文，登记在 agent 区的
      //   `text` 表里 —— 但**嵌进句子之后就不再是一个独立的文本节点**，扫描替换够不着它。
      //   不翻的表现是英文句子里嵌着中文模块名（"Switched to the「晶体结构」module"）。
      const modTitle = (mod && mod.title) || id
      panel.addChip(t('shell.panel.switched', { title: tsrc(modTitle) || modTitle }), 'info')
    } catch (e) { /* 面板尚未就绪（装配早期）——提示可省，但绝不能因此中断切模块 */ }
    const route = MODULE_HOME_ROUTE[id]
    if (route && router.currentPath === '/') location.hash = route
    // ★★ 2026-10-12（用户第 1 条）：面板底部提示语跟着板块走（"问晶体结构的问题…" 说错板块）
    try { if (panel && panel.setPlaceholder) panel.setPlaceholder(boardPlaceholder()) } catch (e) { /* 面板未就绪 */ }
  },
  /**
   * ★★ 中枢在**播放动作/演示之前**用它把目标模块的页面叫回来
   *   （见上方 ensureModuleReady 的说明）。没有这条通路时，
   *   "用户在模块外"就只能以"不在页面上"失败收场。
   */
  ensureModuleReady: (id, hint) => ensureModuleReady(id, hint),
  /**
   * ★ 分镜「上一步」的跨页回退（2026-12-05）：快照里带着 route，
   *   prev 需要"读当前路由 / 切回去并等目标页挂上 / 事先判断能不能切"。
   *   这三件事都依赖宿主的路由与页面注册表，故在这里注入（中枢不硬编码宿主函数名）。
   */
  getRoute: () => ((typeof location !== 'undefined' && location.hash) || ''),
  ensureSnapshotRoute: (route) => ensureSnapshotRoute(route),
  canNavigateSnapshot: (route) => isSnapshotRoute(route),
  /**
   * ★ 中枢在"当前没有活跃模块"时用它回落到最近一个场景模块
   *   （门户页上继续改画面：`sceneModuleId()` 拿不到 activeId 就用它）。
   */
  sceneModuleFallback: () => lastSceneModuleId,
})

// ---------------------------------------------------------------------------
// 8. 出题与判分的界面（题目卡 / 反馈卡 /「去看结构」）
// ---------------------------------------------------------------------------
// 先声明、后创建：面板的 send 需要引用它，而它又需要面板实例。
let panel = null
let quizUI = null

/**
 * 包装 send 的 handlers：拦截工具结果，把「出题」「判分」的结果渲染成卡片。
 * 选择在装配层包装而不是改 panel.js 的内部逻辑——面板保持通用，
 * 学科相关的呈现（题目卡）留在 quiz/ui.js 里。
 */
function wrapHandlers(handlers) {
  const h = Object.assign({}, handlers || {})
  const origTool = handlers && handlers.onToolResult
  const origDone = handlers && handlers.onDone
  const origError = handlers && handlers.onError

  // ★ 统计上下文：一轮对话的耗时、工具调用次数在这里累计。
  //   不记录提问/回答正文——agent_turn 只带计数与工具名。
  const turn = { startedAt: Date.now(), toolCalls: 0, tools: new Set() }
  const moduleOfTurn = () => currentBoardId() || (app && app.activeModule) || null
  // 本轮开始时清掉上一轮"待移到底部"的卡片标记（见 quiz/ui.js 的 addCard 说明）。
  try { if (quizUI && typeof quizUI.startTurn === 'function') quizUI.startTurn() } catch (e) { /* 统计/UI 失败不影响对话 */ }

  h.onToolResult = (info) => {
    if (typeof origTool === 'function') {
      try { origTool(info) } catch (e) { /* 面板自身处理失败不应连累卡片渲染 */ }
    }
    if (quizUI) {
      try { quizUI.handleToolResult(info) } catch (e) {
        console.error('[agent] 题目卡渲染失败：', e)
      }
    }
    try {
      if (!info || !info.name) return
      turn.toolCalls += 1
      if (turn.tools.size < 12) turn.tools.add(info.name)
      const result = info.result || {}
      // 模型出的题（真实题目卡出现）与模型判的作答，也计入练习指标。
      // ★ 对比题是**另一种出题工具**（generateCompareQuiz），同样算"模型出一道题"；
      //   漏掉它的表现是统计里对比题永远是 0 —— 不报错，只是数据静默缺失。
      if ((info.name === 'generateQuiz' || info.name === 'generateCompareQuiz') && !result.error) {
        analytics.quizStart(moduleOfTurn(), 'agent')
      }
      if (info.name === 'checkAnswer' && !result.error && result.correct !== undefined) {
        analytics.quizSubmit({
          module: moduleOfTurn(), kind: 'unknown', graded: true, correct: !!result.correct,
        })
      }
    } catch (e) { /* 统计失败不影响对话 */ }
  }

  // ★ 每轮对话**结束后**把完整历史整体落盘，而不是逐条 append。
  //   理由：conversation 的历史里 tool_calls 与 tool 消息**必须成对**，
  //   逐条落盘时若用户在中途刷新，会留下悬空的 tool_calls——下次请求
  //   会被服务端判为消息格式非法（400）。整体落盘保证拿到的是完整的一轮。
  h.onDone = (summary) => {
    if (typeof origDone === 'function') {
      try { origDone(summary) } catch (e) { /* 面板的处理失败不应影响持久化 */ }
    }
    try {
      analytics.agentTurn({
        module: moduleOfTurn(),
        ok: !(summary && summary.aborted),
        aborted: !!(summary && summary.aborted),
        errorKind: summary && summary.aborted ? 'aborted' : '',
        durationMs: Date.now() - turn.startedAt,
        toolCalls: turn.toolCalls,
        tools: Array.from(turn.tools),
        finishReason: summary && summary.finishReason,
      })
    } catch (e) { /* 统计失败不影响对话 */ }
    try {
      // ★ 顺序**不能反**：先落树、再按当前分支重渲染。
      //   重渲染是从树里读的（`renderPath → store.path()`）——先渲染就会渲染出
      //   还没有这一轮的旧路径，表现为"回答完之后，新消息又消失了"。
      // ★ `ensureValid()` 是防御：万一历史里有悬空的 tool_calls（中止、迁移、
      //   旧版本存档），在这里补齐占位消息，而不是让下一次请求吃一个 400。
      convStore.ensureValid()
      convStore.replaceAll(app.conversation.getHistory())
      if (panel) panel.renderPath()
    } catch (e) {
      console.warn('[agent] 对话落盘/重渲染失败（不影响当前会话）：', e)
    }
    // 本轮若出了题目卡，把它从"流式正文中间"移到消息区末尾；见 quiz/ui.js 的 finishTurn。
    try { if (quizUI && typeof quizUI.finishTurn === 'function') quizUI.finishTurn() } catch (e) { /* 不影响对话 */ }
  }

  h.onError = (err) => {
    try {
      analytics.agentTurn({
        module: moduleOfTurn(),
        ok: false,
        errorKind: (err && err.kind) || 'error',
        durationMs: Date.now() - turn.startedAt,
        toolCalls: turn.toolCalls,
        tools: Array.from(turn.tools),
      })
    } catch (e) { /* 统计失败不影响错误处理 */ }
    if (typeof origError === 'function') {
      try { origError(err) } catch (e) { /* 面板的处理失败不应影响其它订阅者 */ }
    }
    try { if (quizUI && typeof quizUI.finishTurn === 'function') quizUI.finishTurn() } catch (e) { /* 不影响错误处理 */ }
  }
  return h
}

// ---------------------------------------------------------------------------
// 9. 演示播放时把面板缩为下半屏
// ---------------------------------------------------------------------------
/**
 * ★ 为什么必需：面板的样式是 `width: min(440px, 94vw); height: 100%`——
 *   **手机上 94vw 宽、占满全高**，于是点演示时它**完全遮住三维视图**：
 *   旁白在面板里、画面在面板后面，两边都看不到，表现为"点了演示什么也没发生"。
 *   缩为下半屏后画面与旁白同屏，才谈得上"边看边读"。
 *   （对应的 CSS 在 package/agent-core/ui/panel.css 的 `agent-demo-playing` 一节）
 *   只在**播放期间**生效，停止后恢复全高（平时全高更好读对话）。
 */
function syncDemoLayout() {
  try {
    const st = app.storyboard.state()
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('agent-demo-playing', !!(st && st.playing))
    }
  } catch (e) { /* 布局切换失败不应影响演示 */ }
}
app.storyboard.onProgress(syncDemoLayout)
syncDemoLayout()

// ---------------------------------------------------------------------------
// 10. 面板（挂在 document.body，与页面容器无关，故切页不会被清掉）
// ---------------------------------------------------------------------------
panel = createPanel({
  title: '教学智能体',
  /**
   * ★ `t` 注入：面板**不能**自己 import i18n（它被 chem-agent 之外的宿主复用，
   *   加硬依赖会破坏那条约定），所以译文函数由宿主注进去。
   * ★ 面板里的"键"就是**带占位符的中文原文**（`'第 {index}/{total} 步'`）——
   *   没有注入时它就地填占位符，输出与改造前的字符串拼接**逐字节相同**；
   *   注入后中文模式同句、英文模式 `Step 3/6`。见 packages/agent-core/ui/i18n.js。
   */
  t,
  // 对话存储（分支树）：面板据此提供分支片 / 消息工具条 / 多会话 / 刷新还原
  store: convStore,
  // 演示收藏夹：动作气泡上的「☆ 收藏」与会话页里的收藏列表
  demoFavorites,
  /**
   * ★ 收藏列表要标出"这条属于哪个板块"（面板不认识模块注册表，标题由宿主注入）。
   *   不标的话，学生在晶体板块点开一条轨道板块的收藏，得先"播不出来"才知道跑错了地方。
   */
  moduleTitle: (id) => {
    const m = listDeclaredModules().find((x) => x.id === id)
    return (m && tsrc(m.title)) || (m && m.title) || (id || '')
  },
  /**
   * ★★ 2026-12-05（用户："演示的动作气泡把原始 JSON 显示出来了"）：
   *   气泡第一行要说「播放演示：NaCl 晶胞里到底有几个离子」——
   *   而**标题是模块自己的内容**（`demos.byId` / listDemos 的那份），面板与中枢都不该硬编码。
   *   回执里通常已带 `title`；宿主这一钩子是**回执没带时**的兜底（例如重播旧记录）。
   */
  demoTitleById: (id) => {
    for (const m of [crystal, orbit, symmetry]) {
      try {
        const demos = m && m.facade && m.facade.demos
        const one = demos && typeof demos.byId === 'function' ? demos.byId(id) : null
        if (one && one.title) return String(one.title)
      } catch (e) { /* 该模块没有演示表就跳过 */ }
    }
    return ''
  },
  /**
   * ★ 面板在**回放收藏/历史演示之前**用它把该演示所属的板块叫回来
   *   （收藏与历史都是跨板块的清单，见 panel.js 里那两处的说明）。
   */
  ensureSceneModule: (id, hint) => ensureModuleReady(id, hint),
  /**
   * 悬浮球图标（apps/web/public/agent-icon.png）。
   * ★ 路径用 BASE_URL 拼，而不是写 `./agent-icon.png`：后者**相对当前页面 URL**
   *   解析，而本站是 hash 路由（`/#/viewer/fcc`）——一旦将来改成 history 路由
   *   或部署到子路径，相对路径会静默 404（只表现为"图标不显示"，不报错）。
   *   ★ 没给 iconSrc 时面板会退回文字而不是放一个 `src=''` 的 img
   *   （空 src 会让浏览器去请求当前页面 URL，每次打开吃一个 404）。
   */
  iconSrc: `${(typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || './'}agent-icon.png`,
  /**
   * ★★ 2026-10-12（用户第 1 条：「右下角仍然显示"晶体结构"」）：
   *   输入框提示原先**写死**成"问晶体结构的问题…"，于是站在轨道视界 / 点群观鉴里，
   *   面板底部（右下角）那句提示一直在说"晶体结构"。
   *   现在按**当前板块**取（`boardPlaceholder()`），并随切板块更新。
   */
  placeholder: boardPlaceholder(),
  menu: [
    // ★ 「练习」= 练习闭环入口：选知识点 → 本地出题 → 题目卡作答 → 本地判分 + 错因诊断。
    //   全程**不经过模型**，所以没有 API Key 也能用。
    { label: '练习', onClick: () => startPractice() },
    { label: '设置', onClick: () => settingsPopup.open() },
    // ★ 「会话」= 多会话管理（切换 / 改名 / 删除 / 新建）。放在菜单里而不是抽屉内，
    //   因为它是"低频但必要"的操作，常驻会白白占掉消息区的空间。
    { label: '会话', onClick: () => panel.enterConvPage() },
    {
      label: '新对话',
      // ★ 「新对话」= 开一个**新会话**（旧会话留在列表里，随时切回去），
      //   而不是"清空当前会话"——清空是不可逆的，学生点错一次内容就没了。
      onClick: () => {
        try {
          app.conversation.reset()
          convStore.newSession()
          // ★ 新会话要把演示一并收掉（否则演示条还挂着上一段对话的「演示已停止」，
          //   而且再点「重新演示」播的是上一段对话的演示 —— 用户报过这条）
          panel.resetDemo()
          /**
           * ★★ 2026-10-14（用户："点击新会话后，部分内容未消失"，截图里留着
           *   "选择要练习的知识点"与上一道题卡）：
           *
           *   那些是**只存在于 DOM 里**的卡片（练习选择器/题目卡/判定卡/提示条）——
           *   它们不在对话树里，靠"重画前摘下来、重画后接回去"活着（那条规则是为了
           *   "学生答完题、模型一开口，判定与题目卡不能凭空消失"）。
           *   可**新会话**是"从零开始"，把上一段对话的练习卡片接回来就成了残留 ✗
           *   （空态分支同样会接回，所以 `renderPath()` 之前必须先把它们摘掉）。
           *   ★ 这里用 `clearPracticeCards()`：它按 `domOnlyNodes()` 全清，
           *     连提示条（`.agent-chip-row`）一起收，正是"新会话该有的样子"。
           */
          panel.clearPracticeCards()
          panel.renderPath()          // 路径为空 → 自动回到空态
        } catch (e) { console.warn('[agent] 新建会话失败：', e) }
      },
    },
  ],
  // 切换 / 删除会话后要把**上下文**一起换掉，否则模型还停留在上一段对话里
  syncConversation: () => {
    try {
      app.conversation.stop()
      app.conversation.setHistory(convStore.messages())
      /**
       * ★★ 2026-10-14（同上）：「切换会话」与「新会话」一样，**上一段对话的练习卡片不能跟过来**
       *   —— 那些卡片只存在于 DOM 里，不显式收掉就会被"重画时接回"这条规则原样搬进新会话 ✗。
       *   （删除会话走的是同一条通路。）
       */
      if (panel && typeof panel.clearPracticeCards === 'function') panel.clearPracticeCards()
    } catch (e) { console.warn('[agent] 同步会话历史失败：', e) }
  },
  /**
   * 面板空态的开场白：**按当前模块取**，文字由模块自己提供（见各模块的 `greeting`）。
   *
   * ★ 为什么是函数而不是字符串：面板的 `renderEmptyState` 每次都会调用它，
   *   而当前模块**会随路由/自动路由变**。写成常量就会出现"在原子轨道页上
   *   被建议去问 NaCl 密度"——正是本轮用户报的"提示词全是晶体的"。
   * ★ 兜底：模块没给 greeting 时用一句与学科无关的话，而不是退回晶体的那段
   *   （退回最像"能用"，实则把错误信息又带回来了）。
   */
  greeting: () => {
    const id = (app && app.activeModule) || null
    const m = MODULES_BY_ID[id]
    const title = m && m.title
    /**
     * ★ 统一身份（用户报：「三个板块的智能体没有综合成为一个总智能体，
     *   没有起到 1+1>2 的效果」）。
     *   原先开场白是**逐模块**的「我是结构化学教学智能体 · 晶体结构」——
     *   从首页问一句、或在轨道页里问一句，看到的都像"这是另一个智能体"；
     *   切回首页时它还停在最后进过的模块上（见 '/' 路由那处 setActiveModule(null)）。
     *   现在头两行由**宿主**统一给出：一个智能体覆盖三个板块，再补一句"当前在哪块"；
     *   模块自己的示例问题照旧接在后面（那部分确实该模块自己说）。
     */
    const lines = ['<b>' + t('shell.panel.greetHead') + '</b>']
    // ★ `title` 是**模块注册表里的中文标题**（'点群观鉴'），不是译文 —— 必须过一遍
    //   `t()`：它带"原文即键"回退，会去 text 表取 'Point Group Explorer'。
    //   少这一层，英文模式下面板里就留着一个中文模块名（实机实测：symmetry 路由残留 1 条）。
    lines.push(title ? t('shell.panel.greetInModule', { title: t(title) }) : t('shell.panel.greetScope'))
    if (m && m.greeting) lines.push(m.greeting)
    return lines.join('<br>')
  },
  /**
   * 动作气泡的短标签。
   *
   * ★ **三个模块的标签要合并**：此前只传了 `crystal.actionLabels`，于是在轨道/对称性
   *   页面下发的动作气泡显示的是**动作名本身**（`setQuantumNumbers`）而不是中文标签 ——
   *   从前没暴露是因为那时只在晶体页用过动作气泡。
   * ★ 三个模块的动作名互不重复，合并是安全的；同名的以后者为准（面板按动作名查表）。
   * ★ 兼容"值是函数"的模块（有的模块把它做成取值器，好跟着语言走）——就地求值。
   */
  actionLabels: (() => {
    const pick = (m) => {
      try {
        const v = m && m.actionLabels
        return (typeof v === 'function' ? v() : v) || {}
      } catch (e) { return {} }
    }
    return Object.assign({}, pick(crystal), pick(orbit), pick(symmetry))
  })(),
  /**
   * 动作 → 人话（动作气泡里"括号中那一串"）。
   *
   * ★★ 2026-12-02（用户："动作气泡也改一下"）：原先气泡把参数按 `k=v` 原样打出，
   *   于是界面上出现 `显示/隐藏图层（layers={"atoms":true,"bonds":false,…}）`。
   *   这里问**认得这个动作的那个模块**（按 actionLabels 的键判断归属），
   *   它返回 null 时面板回退到自己的默认渲染 —— 半懂的动作宁可显示原始参数，
   *   也不编一句可能不准的人话（诊断信息失真比不漂亮更糟）。
   */
  describeAction: (name, params) => {
    /**
     * ★★ 2026-12-06（用户截图：气泡里是 `navigateTo (target="crystal" crystalId="naCl")`）：
     *   `navigateTo` 是**中枢工具**、不在任何模块的 `actionLabels` 里，于是它落到面板
     *   兜底那条「标签（k=v）」上，学生直接看到参数名。这里由宿主接管：它同时知道
     *   晶体目录（`naCl` → 「NaCl(岩盐)型」）与路由语义，能说成人话。
     *   ★ 面板自己也有一份无目录时的兜底（见 panel.js 的 describeNavigateTo），
     *     两处共用同一个函数，措辞不会漂移。
     */
    if (name === 'navigateTo') {
      return describeNavigateTo(params, {
        t,
        nameOf: (id) => {
          const c = CATALOG.find((x) => x.id === id)
          return c ? t(c.name) : ''
        },
      })
    }
    const pick = (m, key) => {
      try {
        const v = m && m[key]
        return typeof v === 'function' ? v : (v || null)
      } catch (e) { return null }
    }
    for (const m of [crystal, orbit, symmetry]) {
      const fn = pick(m, 'describeAction')
      if (!fn) continue
      const labels = (() => {
        try {
          const v = m && m.actionLabels
          return (typeof v === 'function' ? v() : v) || {}
        } catch (e) { return {} }
      })()
      // 只把这个模块**认得的**动作交给它：三个模块共用一个钩子，认错就会串台
      if (!Object.prototype.hasOwnProperty.call(labels, name)) continue
      try { const s = fn(name, params); if (s) return s } catch (e) { /* 落回默认 */ }
    }
    return null
  },
  sequenceToolName: 'applySceneActions',
  getShowReasoning: () => settings.get().showReasoning,
  storyboard: app.storyboard,
  // ★ 包装 send：拦截工具结果，把「出题」「判分」的结果渲染成卡片。
  send: (text, handlers) => {
    /**
     * ★★ 2026-11-28（真机：学生答完一题再要"再出一道同类型的题目"，模型只回文字、不出卡）：
     *   `generateQuiz` 是 **quiz 节点专属**工具，而对话在 explain 节点里进行。
     *   要求出题是**宿主的语义**（"再出一道/换一题/考考我"），不该赌模型自己
     *   先 `declareIntent`——实测 12 个题型里，"再来一题"这一句 4/4 都没出卡。
     *   ⇒ 宿主识别这类请求，**这一轮**切到 quiz 节点，结束后恢复原节点。
     *   ★ 判据刻意收紧成"出/来/换 + 题"或"考考我/做题/练习"：
     *     "这道题为什么选错""再讲讲这题"都**不**命中（它们问的是已有题，不是要新题）。
     */
    const text0 = String(text || '')
    /**
     * ★★ 2026-11-29（本题型新增时的兜底修正）：**对比题**是另一条出题入口。
     *   「出一道 CsCl 和 α-Fe 对比的题目」按原来的出题正则也能命中，于是这一轮会切到
     *   quiz 节点；但模型若没调工具，旧兜底会拿**上一题的题型/晶体**（或默认 crystal:C3）
     *   渲染一张**与用户请求无关**的题卡 —— 学生问的是两块晶体对比，拿到的却是
     *   "空间利用率是多少"。那比"没有题"更糟：它看起来像答案，实际答非所问。
     *
     *   判据刻意**要求"要题"的动词与"对比/比较"同现**（`出/来/换/加/再/给/要/考` +
     *   `对比|比较` + `题`），这样"这道对比题为什么选错"（在问已有题）不会命中。
     *   命中时这一轮仍走 quiz 节点（模型有机会正确调用 generateCompareQuiz），
     *   只是**不再用默认知识点兜底出卡**（见下方 finally 里的分支）。
     */
    const wantsCompareQuiz = /(出|来|换|加|再|给|要|考)[^。！？]{0,30}(对比|比较)[^。！？]{0,24}题/.test(text0)
    const wantsQuiz = wantsCompareQuiz
      || /(出|来|换|加|再)\s*(一|两|几)?\s*道?[^。！？]{0,24}题|考考我|考我|做题|练习一下/.test(text0)
    const prevNode = app.node
    if (wantsQuiz && prevNode !== 'quiz') {
      try { app.setNode('quiz') } catch (e) { /* 切不过去就按原节点走 */ }
    }
    const cardsBefore = quizUI && quizUI.renderedCards ? quizUI.renderedCards() : 0
    const p = app.send(text, wrapHandlers(handlers))
    if (wantsQuiz) {
      Promise.resolve(p).finally(() => {
        /**
         * ★★ 2026-11-28（真机：quiz 节点里模型仍有"只回一句题目马上来、不调工具"的回合）：
         *   与练习入口同一条兜底——这一轮没出卡就直接调出题引擎，**照上一题的题型与晶体**出。
         *   ★ 不是"退回另一套题库"：`generateQuiz` 用的就是同一套引擎，每次带自增种子。
         */
        try {
          const after = quizUI && quizUI.renderedCards ? quizUI.renderedCards() : 0
          if (after <= cardsBefore) {
            if (wantsCompareQuiz) {
              /**
               * ★ 对比题**不做**"照上一题兜底"：它的题面必须点明用户说的那两块晶体，
               *   而宿主手里只有上一题的 `lastMeta`（或干脆没有）——拿它渲染出来的卡
               *   与这次请求无关（正是本轮要修的那条）。
               *   ★ 也不在这里"猜晶体 id 再调工具"：id 要从学生原话里可靠地映射出来，
               *   猜错就是另一张错卡。宿主只如实发一条提示，正文由模型说明。
               */
              panel.addChip(t('shell.practice.compareNoCard'), 'info')
            } else {
              const meta = quizUI && typeof quizUI.lastMeta === 'function' ? quizUI.lastMeta() : null
              const q = quiz.generate({ kp: (meta && meta.kp) || 'crystal:C3', crystalId: (meta && meta.crystalId) || undefined, topic: (meta && meta.topic) || undefined })
              if (q && !q.error) {
                quizUI.renderQuestion(q)
                panel.addChip(t('shell.practice.toolFallback'), 'info')
              }
            }
          }
        } catch (e) { /* 兜底失败不该影响这一轮对话 */ }
        try {
          const inPractice = quizUI && typeof quizUI._session === 'function' && quizUI._session()
          if (!inPractice && app.node === 'quiz' && prevNode !== 'quiz') app.setNode(prevNode || 'explain')
        } catch (e) { /* 恢复失败不影响这一轮的结果 */ }
      })
    }
    return p
  },
  /**
   * ★ 哪些工具的**返回体不能打在界面上**（用户报：练习时"直接暴露了答案"）。
   *   `generateQuiz` 的返回里带冻结的正确答案 —— 题目卡要用它判分，但绝不能贴出来。
   *   判据是"这个返回里有没有标准答案"，不是"这个工具叫不叫 quiz"：判卷类工具
   *   （gradeAnswer 一类）的返回本来就该看到，故不入此列。
   */
  isSensitiveTool: (name) => name === 'generateQuiz' || name === 'generateCompareQuiz',
  onStop: () => app.stop(),
  hasKey: () => settings.hasKey(),
  // ★ 这条是**唯一**的"因缺 Key 自动弹设置"通路（面板发送时 / 收到 no_key 时都走它）。
  //   所以要展开「模型服务」—— 用户此刻要做的就是填 API Key，
  //   而默认展开的第一组是「界面」，他会先看到一个跟自己目的无关的面板，还得自己找。
  //   手动入口（面板菜单 / 首页链接）保持无参 open()，仍默认展开第一组。
  openSettings: () => settingsPopup.open({ expand: 'model' }),
  // ★ 存储键由宿主给出（命名空间纪律：面板的缺省值不得指向某个具体产品名）
  storageKey: 'chem-agent.panel.fabPos',
})
panel.init()

// 空闲时预加载公式渲染器（277 KB，不阻塞首屏）。
// ★ 渲染器是**每次渲染时现取** `globalThis.katex` 的（见 ui/renderer.js 的 katexHtml），
//   所以这里晚加载完全没问题；若它改成构造时捕获，本行之后的公式就全退化成源码了。
preloadKatexIdle()

// 面板就绪后再建卡片层（它需要 panel 实例）
// ★ 传 `quiz` 引擎：练习模式的「看答案」要用它的**只读** `peek`
//   （不走 checkAnswer —— 那会伪造一条作答记录，见 quiz/index.js 的 peek 说明）
quizUI = createQuizUI({
  panel, app, module: crystal, quiz,
  /**
   * ★★ 2026-11-27（真机：答完题再追问，模型反问"你先说说你是怎么选的"）：
   *   判分是本地做的（不经模型，这是刻意的），但**结果要进对话历史** ——
   *   否则下一轮模型对学生刚做了什么一无所知，教学接不上。
   *   ⇒ 这里把它记成一条 `origin:'internal'` 的**上下文消息**：
   *     · 不调用模型（不花钱、不打断学生）
   *     · 不进对话树（面板不渲染，学生看不到一行"系统：学生答错了"）
   *     · 但下一次提问时它在历史里，模型据此接着讲
   */
  onAnswered(info) {
    /**
     * ★★ 2026-12-02（模拟用户对话实测：把 23 个晶体工具逐个"用嘴"触发）：
     *
     *   判分节点（grade）里的那 9 个工具 —— checkAnswer / diagnoseError / generateVariant /
     *   startFeynmanCheck / evaluateFeynman / recommendNext / recordLearningEvent ——
     *   **整个对话里一次都调不到**。原因不是工具坏了，而是**没人把节点切到 grade**：
     *   出题走 quiz 节点、讲解走 explain 节点，学生答完题节点还停在 quiz，
     *   模型连 `checkAnswer` 都被拒（"工具 checkAnswer 在当前决策节点不可用（节点：quiz）"）。
     *   于是"答错之后诊断、出变式、做复述、记学情"这一整条教学闭环在真实运行中是死代码。
     *
     *   ⇒ 学生一作答（点选项，判定是**本地**做的），就把下一轮的决策节点切到 grade：
     *     模型于是看得到诊断/变式/复述/学情工具，接得上"那他为什么错"这一步。
     *   ★ 切**下一轮**才生效（节点在每轮开始时装系统提示），正是我们要的时机。
     *   ★ 学生换话题时模型可自己 declareIntent 切回 explain（grade 节点里带这个工具）。
     */
    try { app.setNode('grade') } catch (e) { /* 切不过去就按原节点走 */ }
    try {
      const conv = app && app.conversation
      if (!conv || typeof conv.getHistory !== 'function' || typeof conv.setHistory !== 'function') return
      if (typeof conv.isRunning === 'function' && conv.isRunning()) return
      const kp = String(info.kp || '').replace(/^crystal:/, '')
      // ★ 2026-12-02：题干与选项一并交给模型 —— 题目卡只在 DOM 里，不告诉它就"不知道问的是什么"
      const stem = String(info.stem || '').slice(0, 200)
      const options = (Array.isArray(info.options) ? info.options : [])
        .map((o, i) => 'ABCD'[i] + '. ' + String(o).slice(0, 40)).join('　')
      // ★ 答错时把错因编号一并交给模型 —— 它是 diagnoseError 的唯一入参
      const cause = info.causeId ? t('shell.practice.causeHint', { causeId: info.causeId }) : ''
      const note = info.correct
        ? t('shell.practice.noteRight', { kp, chosen: info.chosenText || '', stem, options })
        : t('shell.practice.noteWrong', { kp, chosen: info.chosenText || '', answer: info.answerText || '', cause, stem, options })
      const hist = conv.getHistory()
      hist.push({ role: 'user', origin: 'internal', content: note })
      conv.setHistory(hist)
    } catch (e) { /* 记录失败不该影响判分 */ }
  },
})

// ---------------------------------------------------------------------------
// 11. 练习闭环入口
// ---------------------------------------------------------------------------
//   ★ **纯本地**：出题、判分、提示、答案全部由出题引擎与题库给出，不经过模型。
//     上一版是发一句"请讲解 X，讲完给我出几道题"等模型自由发挥，结果模型按
//     explain 节点的纪律做了演示、却没出题——学生只看到画面在动，没有题干与选项
//     （实测反馈）。练习的诉求本就是"只给学生看题目"，没有理由假手模型。
/**
 * 「练习」入口：**按当前板块分流**。
 *
 * ★★ 2026-10-12 用户截图：在「点群观鉴」里点「练习」，列出来的却是「晶典在线」的
 *   C1–C8 晶体知识点 —— 因为这里此前**无条件**读晶体的 `KNOWLEDGE_POINTS`。
 *
 * ★ 三个板块的练习能力本来就不一样，所以不做"一套 UI 套所有人"：
 *   · 晶典在线：晶体题库 C1–C8 + `generateQuiz`（答案由程序算好并冻结）
 *   · 轨道视界：轨道**自带**练习闭环（`OrbitQuiz.startFlow()`：知识点 → 讲解 → 出题卡）
 *   · 点群观鉴：**还没有题库**（出题要数值化判据与错因库）—— 如实说明，不假装有
 *   · 门户（无板块）：先让学生选板块，而不是默默丢一份晶体知识点
 */
function startPractice() {
  /**
   * ★★ 2026-10-12（用户截图："没配置 api key 时，点击练习会出现图中 bug"）：
   *   两个问题叠在一起 ——
   *   ① **上一轮的练习卡没人撤**：练习清单/题目卡都是"只存在于 DOM 的节点"，
   *      它们被"重画时保留"这条规则保护着；换板块再点练习时，上一份清单还挂着
   *      （截图里晶典在线的知识点与点群观鉴的 P1–P5 上下叠成一团 ✗）。
   *      ⇒ 点「练习」的语义就是"重新开始练"，入口先清掉旧卡片。
   *   ② **没配 Key 时不该走进练习流程**：练习闭环每一步都要模型（讲解/出题/判分），
   *      没有 Key 只会留下一堆点了没反应的卡片 + 一句红字 ✗。
   *      ⇒ 先给**一张**能照着做的卡片（说明 + 直接打开设置），然后返回。
   */
  panel.clearPracticeCards()
  // ★ 判定必须写 `settings.hasKey()`：本文件里没有裸的 `hasKey` 这个名字，
  //   写成 `typeof hasKey === 'function'` 会**静默**为假（typeof 未声明变量不报错），
  //   守卫等于没写 —— 这才是本仓库反复记过的"字段名对不上不报错，只是功能没了"。
  if (!settings.hasKey()) {
    const el = panel.addCard(
      '<div>' + t('shell.practice.needKey') + '</div>'
      + '<div class="agent-picker">'
      + '<button type="button" class="agent-pick-btn" data-open-settings="1">'
      + t('shell.practice.openSettings') + '</button>'
      + '</div>',
      'assistant'
    )
    el.querySelector('[data-open-settings]')?.addEventListener('click', () => settingsPopup.open({ expand: 'model' }))
    return
  }
  const board = currentBoardId()
  if (board) analytics.quizStart(board, 'practice')
  if (board === 'orbit') return startOrbitPractice()
  if (board === 'symmetry') return startSymmetryPractice()
  if (!board) return startPracticeBoardChooser()
  return startCrystalPractice()
}

/**
 * 当前板块（按 URL 判定）；门户页返回 null。
 * ★ 不能用 `lastSceneModuleId`：它回门户后**故意不清**（中枢要靠它把动作落回上个板块），
 *   拿它判断"现在在哪儿"会把门户页认成上一个板块 —— 这两件事必须分开。
 * ★★ 2026-10-12：**首页路由精确匹配 + 子页前缀匹配**（见 MODULE_SUB_ROUTES）。
 *   原先只做精确匹配，于是晶典在线的查看页/对比页被判成"不在任何板块"，
 *   点「练习」会弹出"先选板块"的清单（用户截图就是这个）。
 */
function currentBoardId() {
  const path = router.currentPath || ''
  const full = '#' + path
  const home = Object.keys(MODULE_HOME_ROUTE).find((id) => MODULE_HOME_ROUTE[id] === full)
  if (home) return home
  const sub = Object.keys(MODULE_SUB_ROUTES)
    .find((id) => (MODULE_SUB_ROUTES[id] || []).some((p) => path.startsWith(p)))
  return sub || null
}

/**
 * 面板输入框的分板块提示语。
 *
 * ★★ 2026-10-12（用户第 1 条：「右下角仍然显示"晶体结构"」）：那句提示原先**写死**
 *   成"问晶体结构的问题…"，站在轨道视界 / 点群观鉴里也照旧说"晶体结构" ——
 *   面板底部（右下角）是学生每次提问都会看到的地方，说错板块会让他以为进错了页面。
 * ★ 用 `t()` 取（两张表里都登记了），不写死中文：这是**会进 DOM 的属性**，
 *   英文界面下必须跟着变。
 */
function boardPlaceholder() {
  const board = currentBoardId()
  const key = (board === 'crystal' || board === 'orbit' || board === 'symmetry')
    ? 'shell.panel.ph.' + board
    : 'shell.panel.ph.home'
  return t(key)
}

/** 切到某板块后接着开练习（"这个板块没有题库，去那边练"那条路） */
function goPracticeOn(boardId) {
  const route = MODULE_HOME_ROUTE[boardId]
  if (!route) return
  location.hash = route
  // 等页面挂上再开：否则卡片会插进"还没有消息区"的面板
  Promise.resolve(ensureModuleReady(boardId)).then(() => startPractice()).catch(() => {})
}

/** 门户页：先选板块 */
function startPracticeBoardChooser() {
  /**
   * ★★ 2026-10-12（用户反馈："这里少了点群在线"）：
   *   选板块的清单必须**跟着各板块的实际能力走** —— 点群观鉴补齐题库之后，
   *   这里还只列着晶体与轨道两个，学生就无法从门户练点群。
   *   ⇒ 三个板块都列上，顺序与门户首页的授课顺序一致（轨道 → 点群 → 晶体）。
   *   ★ 判据写在这里而不是"再加一个布尔量"：能在门户练的板块 = 有题库的板块。
   */
  const boards = ['orbit', 'symmetry', 'crystal']
  const el = panel.addCard(
    '<div class="agent-picker">'
    + '<div style="font-size:12px;color:var(--text-dim,#9aa7c6)">' + t('shell.practice.chooseBoard') + '</div>'
    + boards.map((id) => '<button type="button" class="agent-pick-btn" data-board="' + id + '">'
      + t('shell.practice.board.' + id) + '</button>').join('')
    + '</div>',
    'assistant'
  )
  el.querySelectorAll('.agent-pick-btn').forEach((b) => {
    b.addEventListener('click', () => {
      el.querySelectorAll('.agent-pick-btn').forEach((x) => { x.disabled = true })
      /**
       * ★ 选完就把这张"选板块"卡**撤掉**：接着出现的是该板块的知识点清单，
       *   两张清单叠在一起（一张已禁用）会让学生以为"还要再选一次板块"。
       */
      el.remove()
      goPracticeOn(b.dataset.board)
    })
  })
}

/**
 * 点群观鉴：走**点群自己的**练习闭环（2026-10-12 用户第 7 条）。
 *
 * ★ 上一轮这里给的是"如实说明没有题库 + 两个跳转按钮"（当时确实没有题库）。
 *   用户接着要求"套用轨道视界的流程，缺少的内容你自己补齐" —— 于是补出了
 *   `modules/symmetry/core/question-engine.js`（P1–P5 五类题，答案全部由引擎算）
 *   与 `store/mastery.js`；这里就与轨道完全同形：**交给引擎自己把界面插进面板**。
 * ★ 不要再另发一句 LLM 请求：那会绕开它的状态机（讲解、出题、判定、学情各一步）。
 */
function startSymmetryPractice() {
  try {
    const r = SymQuestionEngine.startFlow()
    if (r && r.ok) return
  } catch (e) {
    console.error('[practice] 点群题库启动失败：', e)
  }
  panel.addMsg('<span class="agent-err">' + t('shell.practice.symFailed') + '</span>', 'assistant')
}

/**
 * 点群观鉴：**题库启动失败时**的兜底说明。
 * ★ 2026-10-12 起点群已有题库（`startSymmetryPractice`），这条只在引擎没就绪时用；
 *   它给的两条去路也按"有题库的板块"列（点群自己不在里面 —— 正是它失败了）。
 */
function startPracticeNote() {
  const el = panel.addCard(
    '<div>' + t('shell.practice.noBank') + '</div>'
    + '<div class="agent-picker">'
    + '<button type="button" class="agent-pick-btn" data-board="orbit">' + t('shell.practice.board.orbit') + '</button>'
    + '<button type="button" class="agent-pick-btn" data-board="crystal">' + t('shell.practice.board.crystal') + '</button>'
    + '</div>',
    'assistant'
  )
  el.querySelectorAll('.agent-pick-btn').forEach((b) => {
    b.addEventListener('click', () => {
      el.querySelectorAll('.agent-pick-btn').forEach((x) => { x.disabled = true })
      goPracticeOn(b.dataset.board)
    })
  })
}

/**
 * 轨道视界：交给轨道**自带的**练习闭环。
 * ★ 它会把知识点选择器、讲解、出题卡都插进面板
 *   （question-engine.js：`startFlow` → `pickKnowledgePoint` → `launch` → `askQuestion`），
 *   所以这里**不要**再造一套 UI，也不要另发一句 LLM 请求 —— 那会绕开它的状态机。
 */
function startOrbitPractice() {
  try {
    const r = OrbitQuiz.startFlow()
    if (r && r.ok) return
  } catch (e) {
    console.error('[practice] 轨道题库启动失败：', e)
  }
  panel.addMsg('<span class="agent-err">' + t('shell.practice.orbitFailed') + '</span>', 'assistant')
}

/** 晶典在线：晶体知识点选择器 + `generateQuiz` */
function startCrystalPractice() {
  // 知识点选择器卡片（8 个知识点 C1–C8；复用 panel.css 里现成的 .agent-picker 样式）
  const entries = Object.entries(KNOWLEDGE_POINTS)
  const btns = entries.map(([id, meta]) =>
    `<button type="button" class="agent-pick-btn" data-kp="${id}">${meta.label}</button>`
  ).join('')
  const el = panel.addCard(
    '<div class="agent-picker">'
    + '<div style="font-size:12px;color:var(--text-dim,#9aa7c6)">' + t('shell.practice.boardCrystalTitle') + '</div>'
    + btns + '</div>',
    'assistant'
  )
  // ★ 用 addCard 返回的元素引用绑定（而不是 querySelector 找回），
  //   避免"模型同轮又插一条消息导致 last-of-type 错位、按钮绑不上"的静默失效。
  el.querySelectorAll('.agent-pick-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kp = btn.dataset.kp
      if (!KNOWLEDGE_POINTS[kp]) return
      /**
       * ★★ 2026-11-27（用户："未作答又点一次练习，题目卡位置仍不对"）：
       *   知识点选择器是**一次性入口**，选中后继续留在消息流里只会变成一张
       *   "上一轮的选择卡"，在下一轮重画时被锚点带回旧位置（出现在对话上方），
       *   看起来就像题目卡跑位。选完立即撤掉，练习区只留本轮真正出的题。
       */
      try { el.remove() } catch (e) { /* 面板已卸载：忽略 */ }
      /**
       * ★★ 出题交给**模型**（用户报：「练习功能有问题，应由 LLM 出题」）。
       *
       *   原先这里是 `quizUI.startPractice(kp)` —— 从**本地题库**里挑一道模板题渲染成卡片。
       *   那是死的：同一个知识点每次都拿到同一道题，题干不会随学生的问法/上下文变化，
       *   也读不到视图里正在看的东西。
       *
       *   现在改成**让智能体出题**：把请求送进对话，由 quiz 节点调用 `generateQuiz`
       *   （模块工具，答案由程序算好并冻结）再讲给学生。
       *   ★ 为什么不是"让模型自己编一道题"：本仓库的硬约定是**数值一律程序算**
       *     （模型口算的答案错得看不出来，而且解析会为错答案编一套自洽的理由）。
       *     `generateQuiz` 就是那条通路 —— 出题的是模型，**算答案的是程序**。
       *   ★ 没配密钥时不能把练习变成不可用：回退到本地题库并**明说**这是离线题，
       *     免得学生以为模型只会这一道（面板的 doSend 在缺 Key 时会自己弹设置，所以
       *     这里必须先判断，不能盲发）。
       */
      if (settings.hasKey()) {
        panel.setInput(t('shell.practice.askLlm', { kp }))
        /**
         * ★★ 2026-11-27（用户：点练习后模型说"没有挂 generateQuiz 这个工具"）：
         *
         *   `generateQuiz` 是 **quiz 节点专属**工具；而面板启动时节点是 explain。
         *   练习入口只把请求塞进对话，**没有切节点** —— 模型拿到的白名单里根本没有
         *   generateQuiz，于是只能回一句"没有这个工具"，随后才由下面的本地兜底出题。
         *   切节点是**宿主发起练习**的职责，不该赌模型自己调用 declareIntent。
         *   这里先切到 quiz，发完这一轮再恢复原节点（作答/判分是本地闭环，不需要模型）。
         */
        const prevNode = app.node
        try { app.setNode('quiz') } catch (e) { /* 节点切换失败时仍按原流程走 */ }
        const restoreNode = () => {
          try { if (prevNode && prevNode !== app.node) app.setNode(prevNode) } catch (e) { /* 忽略 */ }
        }
        /**
         * ★★ 2026-10-08（用户报「练习时没有选项按钮，还直接暴露了答案；出练习应 Function Calling」）：
         *
         *   单靠提示词不够 —— 实测模型有时**不调 generateQuiz**，而是自己把题干与选项写成一段文字：
         *   题目卡（A/B/C/D 按钮、作答与判分）根本不出现，答案还可能被顺手写进正文。
         *   所以这里加一道**结构性兜底**：这一轮结束后若没有渲染出题卡，就由宿主
         *   **直接函数调用** `generateQuiz` 并渲染卡片（`startPractice` 走的就是模块的 handler）。
         *   ★ 不是"模型不行就退回本地题库"：`generateQuiz` 本身就是**同一套**出题引擎，
         *     每次调用带自增种子（`(++seq)*7919`），所以题目仍然每次都不同。
         */
        const before = quizUI.renderedCards ? quizUI.renderedCards() : 0
        Promise.resolve(panel.send()).then(() => {
          try {
            const after = quizUI.renderedCards ? quizUI.renderedCards() : 0
            if (after > before) return
            // ★ 提示条先加、题目卡后加：题目卡必须是消息区最后一项，
            //   否则"兜底提示"会跑到卡下面，看起来又像卡没在最下方。
            panel.addChip(t('shell.practice.toolFallback'), 'info')
            quizUI.startPractice(kp)
          } catch (e) { /* 兜底失败不该影响这一轮对话 */ }
        }).catch(() => { /* 发送失败由面板自己报错 */ }).finally(restoreNode)
      } else {
        quizUI.startPractice(kp)
      }
    })
  })
}

// 页面发出的「打开设置」请求（页面不 import 弹层实现，只发事件——见 pages/index.js 的说明）
window.addEventListener('agent:open-settings', () => settingsPopup.open())

// ---------------------------------------------------------------------------
// 12. 主动介入
// ---------------------------------------------------------------------------
//   ★ 「本地规则先筛、命中才唤起模型」——未命中时**零 token**。
//     这不是"省一点"，而是这功能能否常态运行的前提：一个每 2.5 秒问一次模型的实现，
//     成本高到没人敢开。
//   ★ 它**只提议不执行**：建议显示成一张卡，学生点「应用」才下发动作。
//     constraints.js 的 proactive 节点没有 hand 授权，这是结构保证而非提示词约定。
const proactive = createProactive({
  // 规则来自 **registry 聚合的各模块声明**，不写死在壳里。
  // ★ 用聚合而不是"取 crystal 那一条"：规则引擎本就是通用的，规则属模块。
  //   各模块的 check 自带守卫（晶体那条先看 `state.crystal` 在不在），
  //   所以当前激活的是别的模块时，晶体规则自然不会命中，不必在这里按模块筛。
  rules: collectProactiveRules(),
  perception: app.perception,
  storyboard: app.storyboard,
  isEnabled: () => settings.get().proactive !== false,
  isBusy: () => (typeof app.conversation.isRunning === 'function' ? app.conversation.isRunning() : false),
  onSuggest: (s) => {
    const html = `
      <div class="agent-proactive">
        <div class="agent-pro-head">主动提示</div>
        <div class="agent-pro-body">${s.text}</div>
        <div class="agent-pro-btns">
          <button class="agent-pro-act" type="button">应用</button>
          <button class="agent-pro-skip" type="button">不用了</button>
        </div>
      </div>`
    const card = panel.addCard(html, 'agent-proactive-card')
    const btn = card.querySelector('.agent-pro-act')
    const skip = card.querySelector('.agent-pro-skip')
    // ★ 必须有"拒绝"这条路。只有「应用」时，学生不想采纳就只剩两个选择：
    //   点「应用」（做了他不想做的事）或无视（卡片赖在对话里，且**下一轮还会再弹**）。
    //   "不用了"= 关掉这张卡 + 把该规则的冷却重新计时——否则拒绝之后隔一个冷却周期它又来。
    if (skip) {
      skip.addEventListener('click', () => {
        card.classList.add('dismissed')
        setTimeout(() => card.remove(), 200)
        if (typeof proactive.decline === 'function') proactive.decline(s.ruleId)
      })
    }
    if (btn && (s.actions || []).length) {
      btn.addEventListener('click', () => {
        // 用户点了才执行。演示动作每步都要旁白，这里用建议文案兜底
        app.storyboard.applySequence(
          s.actions.map((a) => Object.assign({}, a, { speech: a.speech || s.text })),
          { auto: false },
        )
        btn.disabled = true
        btn.textContent = '已应用'
        if (skip) skip.style.display = 'none'
      })
    } else if (btn) {
      btn.style.display = 'none'
    }
    // 有未读时让悬浮球亮个点（学生关着面板也能察觉）
    if (typeof panel.markUnread === 'function') panel.markUnread()
  },
})
proactive.start()

// ---------------------------------------------------------------------------
// 13. 恢复上次的对话（刷新后不丢）
// ---------------------------------------------------------------------------
// ★ 要恢复**两处**：
//   · conversation 的上下文（否则模型不记得刚才说过什么）
//   · 面板的消息区（否则用户看不到刚才的对话）
//   `tool` 消息与"只含 tool_calls"的 assistant 消息**不渲染**——它们是内部协议，
//   渲染出来是一堆 JSON，对学生毫无意义。
try {
  const saved = convStore.messages()
  if (saved && saved.length) {
    app.conversation.setHistory(saved)
    // ★ 恢复渲染走面板的 `renderPath`——与"切分支""每轮结束"是**同一条**路径。
    //   原先这里只认 user/assistant 的正文，于是动作气泡、题目卡、主动提示卡
    //   刷新后全部消失（而它们恰恰是最需要跨刷新的：引用某一步、重播某条演示）。
    panel.renderPath()
    const path = convStore.path()
    if (path.length) {
      panel.addChip(t('shell.panel.restored', { n: path.length }), 'info')
    }
  }
} catch (e) {
  console.warn('[agent] 恢复历史失败（不影响新对话）：', e)
}

// ---------------------------------------------------------------------------
// 14. 路由与页面
// ---------------------------------------------------------------------------
router.setContainer($('#app')).setFallback('/')

/**
 * ★ 「回门户」的入口统一在**壳**这一层装，而不是各页面自己加。
 *
 *   起因是一个真实的死路：对称页移植自上游的**单页应用**，它整页就是全部，
 *   原本没有也不需要"返回别处"这个概念；进了统一壳之后就成了进得去、出不来。
 *   查看器与对比页之所以没这个问题，只是**碰巧**上游自带返回箭头。
 *
 *   逐页去加会一直漏（每个新模块都要记得加一次）。而"怎么离开一条路由"
 *   本来就是路由的职责——所以出口在壳里，且页面的增删都不影响它。
 *   （实现见 shell/home-affordance.js：优先塞进页面自己的顶栏，没有顶栏才悬浮。）
 */
router.onAfterMount(() => {
  // 路由是页面的唯一真源：每次挂载都按当前 hash 记一次页面浏览（查询串不会上报）。
  try { analytics.pageView(router.currentPath) } catch (e) { /* 统计失败不影响页面 */ }
  // 首页自己不需要出口
  if (router.currentPath !== '/') installHomeButton($('#app'))
  /**
   * ★ 「保存图片」也装在壳这一层（用户要求「增加保存图片功能，支持对各个可视化窗口截图」）。
   *   与「回门户」同理：逐页去加必然漏。它自己会判断这一页**有没有画布**，
   *   没有画布的路由（首页、晶体库列表）不给按钮 —— 免得点了什么都不发生。
   *   ★ 画布可能比路由挂载晚一点出现（三维视图是异步初始化的），所以这里补一次延迟重试。
   */
  if (router.currentPath !== '/') {
    installSaveImage($('#app'))
    setTimeout(() => { if (router.currentPath !== '/') installSaveImage($('#app')) }, 1200)
  }
  /**
   * ★★ 2026-11-27（用户："点返回后会在查看页与对比页之间来回跳，很久才退出去"）：
   *   学生一旦回到晶体库/门户，就说明他不想再看那条演示了 —— 但分镜队列还在跑，
   *   下一步的 `ensureModuleReady` 会把页面**又拽回**查看页/对比页。于是他再按返回、
   *   再被拽回，看起来就是"两个界面来回切换、退不出去"。
   *   ⇒ 离开三维视图的页面时**结束演示**（stop 会让在飞的步骤作废，见 ensureModuleReady 的 isDead）。
   *   ★ 演示过程中的换页发生在 viewer/compare 之间，不会命中这里，所以不影响正常演示。
   */
  if (router.currentPath === '/crystal' || router.currentPath === '/') {
    try {
      const st = app.storyboard && typeof app.storyboard.state === 'function' ? app.storyboard.state() : null
      if (st && (st.playing || st.waitingForUser)) app.storyboard.stop('user-left-view')
    } catch (e) { /* 停止失败不该影响页面 */ }
  }
  // ★ 每次换页都重新裁决"这一页能不能整页滚动"。
  //   量的是**内容有没有超出视口**（见 shell/doc-scroll.js），所以不依赖各页面自觉声明。
  //   这里再 schedule 一次是因为有些页面的内容要等异步渲染才长出来
  //   （原子轨道页的三张图表卡、三维卡片），同步量一次会量到半成品。
  docScroll.sync()
  docScroll.schedule()
  /**
   * 再补两次延迟测量：微信/QQ 的内置浏览器对"首屏渲染后再长高"的布局
   * 上报比 Chromium 慢，rAF 那一帧可能仍量到首屏高度。首页探索态、
   * 模块卡片字体加载后都会让内容变高，这里以很小的成本兜住。
   */
  setTimeout(() => { try { docScroll.sync() } catch (e) { /* 忽略 */ } }, 450)
  setTimeout(() => { try { docScroll.sync() } catch (e) { /* 忽略 */ } }, 1400)
  // ★ 开场白跟着**当前模块**走：换页后（路由会把 activeModule 切到该页的模块）
  //   若会话还是空的，重渲一次空态。缺了这一步，开场白就停在首屏那个模块上
  //   —— 用户看到的正是"在原子轨道页上被建议去问 NaCl 密度"。
  //   只在**空会话**时重渲：有消息时重渲会把对话清掉（面板的空态是"清空+重画"）。
  try {
    if (panel && convStore && convStore.messages().length === 0) panel.renderEmptyState()
  } catch (e) { /* 面板尚未就绪（装配早期）；开场白是锦上添花，不能因此中断换页 */ }
})

router
  // 首页：模块入口（编号列表 · 极简学术风）
  .on('/', () => {
    /**
     * ★ 回到首页要**清掉模块归属**（用户报：「打开晶典在线后切回首页，
     *   智能体仍显示"我是…· 晶体结构"」）。
     *   原先这里什么都不做，`activeModule` 就一直停在最后进过的那个模块 ——
     *   面板的开场白、工具集、权限都还按那个模块算，首页看着像"总入口"、
     *   实际仍是某个模块的分身。这正是用户说的"三个板块没有综合成一个总智能体"。
     *   清掉之后首页回到**总智能体**身份，按文本自动路由（shouldAutoRoute）也才有意义。
     */
    app.setActiveModule(null)
    const p = new HomePage({
      // 全部模块（descriptor 声明的，含尚未接入的）——按 teachingOrder 排
      modules: listDeclaredModules(),
      // 已接入的（本应用里真能打开的）：app.listModules() 返回的就是已装配的模块
      available: app.listModules(),
      // 设置区（见 shell/pages/home.js 的 _renderSettings）：给全才渲染那一行
      getTheme, onTheme: setTheme, setTheme,
      getLang: getUiLang, onLang: setUiLang,
      onOpenSettings: () => settingsPopup.open(),
      // ★★ 2026-10-14（用户："智能体入口要醒目"）：首页那个「问智能体」主按钮
      //   与右下角悬浮球走**同一个入口**（打开智能体抽屉），不是第二条通路。
      onOpenAgent: () => panel.open(),
    })
    p.mount($('#app'))
    return p
  })
  // 晶体库
  .on('/crystal', () => {
    app.setActiveModule('crystal')
    const p = new IndexPage()
    p.mount($('#app'))
    return p
  })
  // 查看器
  .on('/viewer/:crystal', ({ params }) => {
    app.setActiveModule('crystal')
    // ★ 记下"最近看过的晶体"：库页上的视图动作（对比/切图层…）没有当前晶体，
    //   宿主只能拿它兜底（见 ensureModuleReady 的说明）。
    rememberCrystal(params && params.crystal)
    const p = new ViewerPage(params)
    p.mount($('#app'))
    return p
  })
  // 并排对比
  .on('/compare/:crystal', ({ params, query }) => {
    app.setActiveModule('crystal')
    rememberCrystal((params && params.crystal) || (query && query.b))
    const p = new ComparePage(Object.assign({}, params, { b: query && query.b }))
    p.mount($('#app'))
    return p
  })
  // 原子轨道
  .on('/orbit', () => {
    // ★ 激活模块：权限与工具集随之切换（constraints 按节点+当前模块裁决）
    app.setActiveModule('orbit')
    // 面板要传给页面：量子态编辑器会用它发提示（Panel.addChip）
    const p = new OrbitPage({ module: orbit, panel })
    p.mount($('#app'))
    return p
  })
  // 分子对称性
  .on('/symmetry', () => {
    // ★ 激活对应模块：**权限与工具集随之切换**
    //   （constraints 按节点+当前模块裁决；不激活的话智能体仍以为自己在晶体模块里，
    //    会拿到 queryCrystal 而拿不到 queryPointGroup）
    app.setActiveModule('symmetry')
    const p = new SymmetryPage({ module: symmetry })
    p.mount($('#app'))
    return p
  })

// ★ 这里曾有一个 `MODULE_TITLE` 常量（模块 id → 中文标题）。
//   已删除：模块标题是 **descriptor 的内容**（`title` 字段），不该在宿主里再抄一份
//   ——两份迟早漂移，而且新增模块时得记着改两处。
//   首页现在直接读 `registry.listModules()` 的 `title`。

// 预加载晶体索引（库页与首页都要用）
try {
  globalData.crystalIndex = crystalIndex
} catch (e) {
  console.warn('[app] 晶体索引加载失败：', e)
}

// ---------------------------------------------------------------------------
// 15. 起动
// ---------------------------------------------------------------------------
/** 文档级滚动策略（壳的职责，见 shell/doc-scroll.js 与 theme-bridge.css 的说明） */
const docScroll = createDocScroll(window, document)
router.start()
// 首屏也要裁决一次：onAfterMount 只在路由挂载时触发，而路由是同步挂完的，
// 首屏这一次要显式补上（否则从首页直接刷新到 /orbit 时不会同步）。
docScroll.sync()
app.start()

/**
 * i18n：**盯住整个 body**（而不是某一棵子树）。
 *
 * ★ 为什么要盯：壳与两个模块页面的渲染代码频繁重写 innerHTML（图表标签、读数、
 *   提示），上游移植代码又要求"逐字忠实"、不能逐个改成 `t()`。于是只有一条路 ——
 *   让运行时盯着 DOM，命中字典就换（这套机制见 packages/i18n/index.js 的 startAutoSweep）。
 * ★ 为什么必须是 body 而不是 `#app`：智能体面板挂在 **document.body** 上
 *   （跨路由存活），它的菜单、空态、提示条都在 `#app` 之外。只盯 `#app`
 *   会出现"页面全英文、面板还是中文"——而且不报错。
 * ★ 终止性：只有命中字典的节点才会被改写，改写后的英文不可能再命中中文原文表，
 *   所以下一轮没有可写的。见 startAutoSweep 的注释。
 */
startAutoSweep(document.body)

if (!settings.hasKey()) {
  // ★ 这里保持中文原文即可：它是 **DOM 文本**，由运行时的扫描替换翻（text 表里有）。
  //   改写成 t() 反而多一处要维护的键，而行为完全一样。
  // ★★ 2026-10-12（用户第 2 条）：加上稳定标记，配好 Key 后由
  //   `panel.clearNoKeyNotices()` 一并撤掉 —— 否则它会一直挂在面板上。
  const chip = panel.addChip('尚未配置 API Key：点面板右上角「设置」填写你自己的模型密钥', 'warn')
  if (chip && chip.classList) { chip.classList.add('agent-nokey'); chip.setAttribute('data-nokey', '1') }
}

// 调试用把手（只读为主，供实机验证与排查；**不含密钥**）
window.__chemAgent = {
  app, panel, crystal, symmetry, orbit, settings, router,
  /** 文档级滚动裁决（实机验证"页面内容超出了能不能滚"时直接查它） */
  docScroll,
  // 内容与学情：实机验证"出题/判分/推荐/刷新还原"时直接查它们
  quiz, quizUI, mastery, proactive,
  store: convStore,
  favorites: demoFavorites,
  /**
   * ★ 实机验证用：把"把模块页面叫回来"与"最近一个场景模块"暴露出来。
   *   它们的行为**只能**在真实浏览器里验（要跨路由挂载），Node 侧测不了。
   */
  ensureModuleReady: (id, hint) => ensureModuleReady(id, hint),
  lastSceneModule: () => lastSceneModuleId,
  /**
   * ★ 实机验证用：练习入口（先出知识点选择器，选中后走"模型出题 → 兜底直接调工具"那条路）。
   *   这条路径**只能在真实浏览器里验**（要渲染题目卡、要看有没有泄答案）。
   */
  startPractice: () => startPractice(),
  /**
   * ★ 实机验证用：打开设置弹层。
   *   "配好 Key 后红字应当消失"这种事**只能在真实 DOM 上验**（要点保存按钮、走 onSaved）。
   */
  openSettings: () => settingsPopup.open(),
  /** 当前快照（门面读的实时状态） */
  snapshot: () => crystal.facade.getSnapshot(),
  /** 当前节点的工具白名单（验证"约束靠白名单"时的直接证据） */
  tools: () => app.getTools(),
  /** 各模块的契约合规实况 */
  contractReport: () => app.contractReport(),
  getAdapter: getCrystalAdapter,
  // 主题：实机验证"切换后 data-theme 与解析结果都对"时用（也便于排查配色问题）
  theme: { set: setTheme, get: getTheme, onThemeChange },
  /**
   * i18n 运行时（实机验证"切语言真的生效、且切回来也能还原"时用）。
   * ★ 为什么要暴露它：光看覆盖率守卫绿是不够的 —— 守卫读源码，证明不了界面上真的变了。
   *   实机核对的判据是"英文模式下无残留中文"，而切换与还原只能从这里驱动。
   */
  i18n,
  /** 内容库清单（验证渐进式披露：清单不含 body） */
  manifest: () => ({ knowledge: knowledge.index(), skills: skills.index() }),
  loadKnowledge: (id) => knowledge.load(id),
  /** 出题引擎的直接入口（实机验证卡片渲染时用，绕过模型） */
  generateQuiz: (opts) => quiz.generate(opts),
  /** 对比题的直接入口（同上；"模型有没有调工具"仍看 app.send 的 summary.tools） */
  generateCompareQuiz: (opts) => quiz.generateCompare(opts),
}
