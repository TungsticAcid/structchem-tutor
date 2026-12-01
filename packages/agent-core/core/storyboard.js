/**
 * storyboard.js — 分镜队列引擎：把「一次下发多个动作」变成「用户掌握节奏的分步演示」
 *
 * ★ 为什么需要队列：演示必须由用户点「下一步」推进，而用户的点击可能在几秒后、
 *   也可能几分钟后才来。工具调用不能干等——那会把整条对话循环一起冻住。
 *   所以改成「入队 + 立即返回」，播放交给后台，节奏由用户掌握。
 *
 * ★ 本文件是从 orbit/H5/js/agent/scene-bridge.js 抽出的**通用部分**（约第 175–885 行）。
 *   抽掉的是 orbit 私有的：20 个动作的 VOCAB、validate 的 switch、applyInstant/
 *   applyAnimated 的实现、中文动作名表、以及它对 window.OrbitApp / Orbit3D /
 *   Settings 的引用。这些全部改由创建参数注入。
 *
 * 保留下来的是真正的机制，且每一条都对应一个踩过的坑（注释里标了原因）：
 *   1. 每步执行前存快照 → 「上一步」靠快照还原，不靠反向执行（动作带副作用）
 *   2. 闸门放在**执行之前** → 让循环能从任意一步恢复（含"播完后回退"）
 *   3. stop() 必须唤醒**所有**等待中的 Promise（停留／动画／闸门），否则 await 永久挂住
 *   4. onProgress 订阅用**数组**，单槽位会被后注册者静默顶掉
 *   5. 只保留**动作数**上限，刻意不设挂钟上限（挂钟上限在自动连播下必然误伤）
 *   6. 播完保留队列与快照，才能「重新演示」与回退重看
 *   7. **演示记录独立于播放队列** → 停止/播完之后仍能重播、整改、被引用
 *   8. 分几次下发的步骤**并入同一条记录**（而非每次新开）→ 否则回放只播后半段
 *   9. 每一步有**稳定编号**（不是数组下标）→ "整改第 3 步"才指得准
 *  10. 队列每次变化都留一条**账本**（`trace()`）→ 步数突然变小时，"是谁把它清的"
 *      必须查得出来。★ 这不是临时代码：**判据写错时（例如用"正在播"当"还在演"）
 *      界面上只表现为"步数变小"，其余什么都不报**，实测踩过（见 applySequence 里那段）。
 */
// ★ 本文件的文案有两类去向，且**都不进 DOM**：
//   ① 工具回执里的 `note`（告诉模型"已入队、别重复下发"）→ 进模型上下文
//   ② 拒绝理由（`{ ok:false, error }`）→ 由面板渲染成气泡文字、也可能被模型读到
//   故全部走 t()；`text` 表在这里无用。
// ★ 自己 import 字典（副作用即 registerDict），不依赖入口替你注册
import '../i18n.js'
import { t } from '../../i18n/index.js'

/** 默认配置（数值来自 orbit 原实现，均为实测调过的值） */
export const STORYBOARD_DEFAULTS = {
  maxActionsPerTurn: 12,   // 单轮动作数上限
  maxQueue: 24,            // 播放队列上限（分几次下发时的累计步数）
  defaultDwellMs: 1200,    // 自动连播时，瞬时动作的"看一眼"停留
  minDwellMs: 350,
  maxDwellMs: 5000,
  afterAnimatedMs: 450,    // 动画播完后的落点停顿
}

/**
 * 创建分镜引擎。
 *
 * @param {Object}   opts
 * @param {Function} opts.validate      必需：(name, params) => { params } | { err }
 *                                      参数错的步骤**当场退回，不入队、不占用户的一次点击**
 * @param {Function} opts.applyStep     必需：(name, params, ctx) => { ok, error? } | Promise<同>
 *                                      ctx = { isDead() }，长动画应周期性检查它并在作废时提前退出
 * @param {Object}   [opts.vocabulary]  { actionName: { animated, concept, label } }；
 *                                      可后续用 setVocabulary() 更换（切模块时）
 *                                      animated=true 的步骤走 applyStep 的异步路径
 * @param {Function} [opts.describe]    (name, params) => 给人看的中文动作名。默认取 vocabulary.label 或原名
 * @param {Function} [opts.capture]     () => snapshot|null，抓一份"足以完整还原视图"的快照
 * @param {Function} [opts.restore]     (snapshot) => boolean，还原快照
 * @param {Function} [opts.getDefaultPlayback] () => 'manual' | 'auto'，默认 'manual'
 * @param {Function} [opts.onStop]      可选：stop() 时通知模块取消自己的在飞动画
 * @param {Object}   [opts.timers]      可选：{ setTimeout, clearTimeout }，便于测试注入假时钟
 */
export function createStoryboard(opts = {}) {
  const {
    validate, applyStep, describe, capture, restore,
    getDefaultPlayback, onStop, timers,
    /**
     * ★★ 2026-12-05：「上一步」跨页回退所需的两个宿主能力。
     *   · `getRoute()`   —— 此刻浏览器落在哪条路由（形如 `#/viewer/naCl`）；
     *   · `navigate(route)` —— 把页面换到该路由并**等到目标页真正挂上**，返回是否成功。
     *   不注入时退回旧行为（只还原状态、不换页），并**禁用**跨页那一步的回退
     *   （见 `canRestoreAt`）—— 不能假装成功。
     */
    getRoute, navigate,
    /** `canNavigate(route)`：同步判断某条快照路由是否支持回退（缺省时按 `navigate` 存在与否判断） */
    canNavigate,
    /**
     * ★★ 2026-12-05：**开新演示前把画面重置到干净基线**。
     *
     *   为什么必须由宿主注入：哪些图层算"干净"、对比页要逐侧重置、模型/外观/自动旋转
     *   各是什么初始值——全是模块与页面的知识，中枢不该硬编码（否则接第二个模块就要抄一遍）。
     *   签名 `(beforeSnap) => boolean | {ok}`；返回假表示重置失败（分镜只记 trace，
     *   不把它包装成一步，也不永远卡住演示）。
     *   ★ 不注入时保持旧行为（不重置）——这是给尚未实现该能力的模块留的退路。
     */
    resetBaseline,
  } = opts
  /**
   * 动作词汇表。★ 可变：多模块共用一个引擎时，切换模块必须换词汇表——
   * 否则模型看到的是上一个模块的动作，animated/concept 判定也会串台。
   */
  let vocabulary = opts.vocabulary || {}

  if (typeof validate !== 'function') throw new Error('createStoryboard 需要 opts.validate')
  if (typeof applyStep !== 'function') throw new Error('createStoryboard 需要 opts.applyStep')

  const cfg = Object.assign({}, STORYBOARD_DEFAULTS, opts.config || {})
  const setT = (timers && timers.setTimeout) || setTimeout
  const clearT = (timers && timers.clearTimeout) || clearTimeout

  const clampNum = (v, lo, hi) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null
  }
  const label = (name, params) => {
    if (typeof describe === 'function') return describe(name, params)
    const v = vocabulary[name]
    return (v && v.label) || name
  }

  /** 当前路由（宿主注入；未注入时退回旧行为：没有"跨页"这个概念） */
  function currentRoute() {
    if (typeof getRoute !== 'function') return ''
    try { return String(getRoute() || '') } catch (e) { return '' }
  }

  /** 这份快照是否来自另一个页面（需要先导航、再落状态） */
  function routeDiffers(snap) {
    const target = snap && snap.route ? String(snap.route) : ''
    const cur = currentRoute()
    return !!(target && cur && target !== cur)
  }

  /**
   * 能否安全回退到 `snapshots[target]`。
   *
   * ★ 三条判据缺一不可：① 快照真的存在；② 同页；或 ③ 跨页时宿主提供了导航能力。
   *   缺任意一条都**如实禁用**，而不是"点了没反应/把单视图状态套到对比页上"。
   */
  function canRestoreAt(target) {
    if (target < 0 || target >= snapshots.length) return false
    const snap = snapshots[target]
    if (!snap) return false
    if (!routeDiffers(snap)) return true
    if (typeof navigate !== 'function') return false
    if (typeof canNavigate === 'function') {
      try { return !!canNavigate(snap.route) } catch (e) { return false }
    }
    return true
  }

  // ---------------------------------------------------------------------------
  // 运行状态
  // ---------------------------------------------------------------------------
  let generation = 0            // 运行代号：区分"哪一次播放"
  let dwellTimer = null         // 自动连播的停留定时器
  let pendingWait = null        // 连播停留的 resolve（stop() 必须唤醒它）
  let gateResolve = null        // 「下一步」闸门的 resolve（最要紧的一个）
  const progressHooks = []      // 播放进度回调（**数组**，见文件头第 4 条）

  /**
   * **队列变化诊断**（环形缓冲，上限 200 条；`trace()` 取用）。
   *
   * ★ 为什么值得常驻（不是临时调试代码）：
   *   队列被「清空 / 替换」时，界面上只表现为**步数突然变小**
   *   （实测用户报：「演示条先显示『已完成 1/7 步』，最后一轮变成『共 1 步』且一进来就是
   *   『演示完成』」）。而"是谁把它清的"在事后完全看不出来：
   *   可能是 stop()（切模块 / 中止 / 新会话），也可能是 applySequence 走了
   *   「重开一条演示」而不是「续写」——三种原因的表现一模一样。
   *   ⇒ 每次**改动队列**的操作留一条记录，`state()` 之外多一个可查的账本。
   * ★ 成本：一次演示只有几十条，且只在状态真变了的地方 push —— 不在热路径上。
   */
  const TRACE_MAX = 200
  let traceBuf = []
  function trace(evt) {
    try {
      traceBuf.push(Object.assign({ t: Date.now() }, evt))
      if (traceBuf.length > TRACE_MAX) traceBuf.splice(0, traceBuf.length - TRACE_MAX)
    } catch (e) { /* 诊断绝不能影响演示本身 */ }
  }
  /** 记下"调用来自哪几帧"——回答"是谁清了队列"的关键。
   *
   *  ⚠️ **只在未压缩的构建里可用**：它读 `new Error().stack`，而 vite 默认用 esbuild 压缩，
   *     函数名会被改成单字母（实测 dist 里 `traceFrom` → `k()`），栈帧于是只剩
   *     `at k (…/index-xxxx.js:1:23456)` 这种读不出任何信息的乱码 ——
   *     也就是说"是谁清的队列"这句话在**发布构建里答不出来**，而发布构建正是它要服务的场景。
   *  ⇒ 所以调用方应当**显式传来源**（`stop('setActiveModule')`、`trace({…, from:'reviseDemo'})`），
   *     这里只作兜底。
   */
  function traceFrom() {
    try {
      return String((new Error()).stack || '').split('\n').slice(2, 5)
        .map((s) => s.trim().replace(/^at\s+/, '')).join(' <- ')
    } catch (e) { return '' }
  }

  // ---- 播放列表（分镜）----
  let queue = []                // [{ name, params, speech, holdMs, animated }]
  let qIndex = 0                // 下一步待执行的下标
  let qTotal = 0                // 本轮播放的总步数
  let playing = false
  let manual = true             // true=等用户点「下一步」；false=自动连播
  let atGate = false            // 是否正停在闸门上（只有此时才允许回退）
  let snapshots = []            // 每步执行前的快照，专供「上一步」
  /**
   * ★★ 2026-12-05：跨页回退正在导航中。
   *   导航是异步的（要等目标页挂载），期间必须挡住第二次「上一步」与「下一步」，
   *   否则两个动作会交叉：队列下标被连减、状态落到了错的页面/队列上。
   */
  let prevBusy = false

  /**
   * ★★ 2026-10-14：**这条演示是不是"自己播完的"**（连播一路走到底，学生没插手）。
   *
   *   为什么要单独记：`playing` 会在"自己播完"那一刻变假，而模型**同一轮里还会再下发**
   *   下一批步骤（实测：问「过氧化氢的结构」，模型分 2~3 批下发）。若把"自己播完"当成
   *   "这条演示结束了"，下一批就会 `stop()` + 重开一条，**把前面已入队的步骤整批丢掉**
   *   —— 学生看到的正是"演示条由『共 7 步』变成『共 1 步』，教学演示一步没播"。
   *
   *   与 `curDemoId` 的区别：`curDemoId` 回答"这条**记录**还开着吗"，本标记回答
   *   "这条演示是**自己**播完的、还是学生按了停止/一步一步看完的"。
   *   学生碰过节奏（下一步 / 上一步 / 停止 / 连播 / 逐步）就把标记清掉 ——
   *   那时"讲完了"是他的判断，之后再来的一批该是**新**演示。
   */
  let selfFinished = false

  /**
   * **演示前**的完整状态，供「回到演示前」一键还原。
   *
   * ★ 与 `snapshots[0]` 的区别（两者语义相近但生命周期不同）：
   *   `snapshots` 会被 `stop()` 清空，而 `stop()` 恰恰是"学生中途放弃"的常见结局
   *   ——那时更该让他回到演示前。故单存一份，**不随 stop 清理**；
   *   只在**下一轮演示开始**时被覆盖。
   */
  let beforeSnap = null

  /**
   * 步骤**稳定编号**。★ 不能用数组下标——下标会随播放、插入、删除漂移，
   * 而"整改第几步"必须有一个不动的锚：模型说的"第 3 步"与学生看到的"第 3 步"
   * 必须始终指同一步，无论它当时在队列的第几位。
   */
  let stepSeq = 0

  /**
   * ★ **演示记录**（独立于播放队列）。
   *
   *   为什么必须有这一层：`stop()` 会清空 `queue` 与 `snapshots`，而 `replay()`
   *   原先正是靠它们工作——于是**「结束」之后就无法回放**（实测：点结束后 queue
   *   变空，再点「重新演示」什么也不发生，只是静默无效）。
   *
   *   参考实现（orbit 的 scene-bridge）的做法是：**队列只是演示记录的一次放映**。
   *   `demos[id] = { steps, mode, ts }` 在入队时存一份，此后无论播完、停止还是
   *   被新演示顶掉，都能从记录里重新放映。chem-agent 把它抽成共享 storyboard 时
   *   漏掉了这一层，此处补齐。
   *
   *   demoId 形如 `d1`/`d2`，且**取号前与现有记录比对**——纯递增计数器在
   *   刷新后会撞号（orbit 实测过：8 步的记录被追加成 16 步）。
   */
  const demos = new Map()
  let demoSeq = 0
  /**
   * ★★ 2026-10-15（用户："恢复会话后，之前的演示会失效，无法收藏和重播"）：
   *   **建不起来的重建项挂起在这里**，等词汇表就绪再补建。
   *
   *   真因：`syncDemosFromHistory` 逐条走 `toStep` → `validate(name, params, mod)`，
   *   而**刷新后的启动顺序是"先重画对话、后注册模块词汇表"** ⇒ 启动那次重建里
   *   所有动作都校验不过、`steps.length === 0` 被**静默跳过**（实测：同一份输入
   *   启动时返回 0、手动再调返回 1，而面板里"重播/收藏"按钮早已画好 ⇒ 点下去是
   *   "演示已失效"）。这正是用户报的那一幕。
   *   ⇒ 校验不过的条目不再丢弃，而是挂起；`setVocabulary()`（模块挂载时调用）之后
   *     自动补建。★ 只挂"因校验失败而空"的条目：真正没有步骤的记录仍按原样丢弃。
   */
  const pendingDemoSync = new Map()
  /**
   * 当前**正在写入**的记录号。null 表示"下一次 applySequence 会新开一条"。
   * ★ 由 stop() 清空：stop() 意味着这一轮演示到此为止，之后再来的是新演示。
   *   正在播时不调 stop()，于是分几次下发的步骤会续写进同一条记录——
   *   这正是"长流程分次下发"（constraints.js 明确要求）不会把一条演示拆成两条的原因。
   */
  let curDemoId = null

  /** 取一个未被占用的演示编号 */
  function nextDemoId() {
    let n = demoSeq + 1
    while (demos.has('d' + n)) n++
    demoSeq = n
    return 'd' + n
  }

  /** 最近一次演示记录 */
  function latestDemo() {
    let best = null
    for (const rec of demos.values()) {
      if (!best || rec.ts > best.ts) best = rec
    }
    return best
  }

  /**
   * 最近一条演示的 id。
   * ★★ 2026-10-11（用户："演示动作无法收藏"）：面板的「☆ 收藏这次演示」要指认"哪一条"，
   *   而进度事件并不每个阶段都带 `demoId`（`applySequence` 只入队时带）⇒ 面板自己攒 id 会漏 ✗。
   *   直接问分镜"最近一条是谁"，比在事件流里攒更牢。
   * @returns {string|null}
   */
  function latestDemoId() {
    const rec = latestDemo()
    return rec ? rec.id : null
  }

  /**
   * 注册播放进度回调：(evt) => void，返回取消订阅函数。
   * ★ 用数组而不是单个槽位：单槽位时后注册者会**静默顶掉**先注册者
   *   （面板就是先注册的那个），表现为"进度条突然不更新了"，极难排查。
   */
  function onProgress(fn) {
    if (typeof fn !== 'function') return function () {}
    progressHooks.push(fn)
    return function off() {
      const i = progressHooks.indexOf(fn)
      if (i >= 0) progressHooks.splice(i, 1)
    }
  }

  function emitProgress(evt) {
    for (let i = 0; i < progressHooks.length; i++) {
      try { progressHooks[i](evt) } catch (e) { /* 单个订阅者异常不应影响演示 */ }
    }
  }

  /**
   * 把节奏复位到**用户偏好**（设置 → 「播放方式」；缺省 manual）。
   *
   * ★★ 2026-10-15（用户："演示的连续播放应只作用于本次演示。当前情况是点击连续播放后，
   *   别的演示也会自动连续播放"）——真因：
   *     `manual` 是**模块级变量**，学生点一次「连续播放」（`autoPlay()` 把它置 false）
   *     之后它一直留着；下一条演示只要不是走"全新（restart）"那条分支，就继承了上一条的节奏 ✗。
   *   实测复现（`tmp/probe-autoplay-leak.mjs`）：装载演示 A → 点连续播放 → 播完 →
   *   再装载**另一条**演示 B ⇒ B 的 `state().mode` 仍是 `auto`（一个按钮都没碰就自己播）。
   *   两处漏点：
   *     ① `applySequence` 里"同一条演示续写（resume/append）"分支**刻意**保节奏（这是对的），
   *        但"换了一条演示"若也被判成续写，就会串台；
   *     ② `loadDemo` 用的是 `rec.mode` —— 那是**上一条播完时的状态**（连播完即 auto），
   *        于是「重播」/「从收藏播放」把上一条的节奏带了过来 ✗。
   *   ⇒ 定死一条规矩：**每一条新演示开始时，节奏回到用户偏好**（与 restart 分支同一口径）；
   *     只有"同一条演示内的续写"才保留当前节奏。
   */
  function resetManualToPreference() {
    manual = (typeof getDefaultPlayback === 'function' ? getDefaultPlayback() : 'manual') !== 'auto'
    return manual
  }

  /**
   * 中止当前播放。
   * ★ 必须同时做到五件事，缺一不可：① 播放循环作废 ② 清空队列
   *   ③ 取消停留定时器 ④ **唤醒所有等待中的 Promise** ⑤ 通知面板收起进度条
   *   第 ④ 条最容易被漏掉：只 clearTimeout 而不 resolve，对应的 await 会永远挂住。
   *   闸门尤其致命——点「停止」本意是退出，结果反而锁死。
   *
   * @param {string} [reason] **谁**在停（'setActiveModule' / 'setVocabulary' / 'user' …）。
   *   显式传进来，而不是靠调用栈去猜 —— 理由见 `traceFrom()` 的说明：
   *   发布构建里函数名被压缩掉，栈帧只剩乱码，"是谁清的队列"就答不出来了。
   */
  function stop(reason) {
    trace({ k: 'stop', q: queue.length, qi: qIndex, playing, curDemoId,
      from: reason || traceFrom() })
    generation++                                  // 旧循环下次检查时自行退出
    queue = []
    qIndex = 0
    qTotal = 0
    playing = false
    atGate = false
    snapshots = []
    selfFinished = false          // 学生按了停止/换板块/新会话：这条演示到此为止
    curDemoId = null              // 这一轮演示到此为止，之后再来的是新演示
    if (dwellTimer) { clearT(dwellTimer); dwellTimer = null }
    if (pendingWait) { const r = pendingWait; pendingWait = null; r() }
    if (gateResolve) { const r = gateResolve; gateResolve = null; r() }
    if (typeof onStop === 'function') { try { onStop() } catch (e) { /* 忽略 */ } }
    emitProgress({ phase: 'stopped' })
  }

  /** 可被 stop() 立刻唤醒的停留（自动连播模式用） */
  function wait(ms) {
    return new Promise((resolve) => {
      if (ms <= 0) return resolve()
      pendingWait = () => { pendingWait = null; resolve() }
      dwellTimer = setT(() => {
        dwellTimer = null
        const r = pendingWait
        pendingWait = null
        if (r) r()
      }, ms)
    })
  }

  /** 「下一步」闸门：一直等到用户点按钮、或切连播、或点停止 */
  function waitGate() {
    return new Promise((resolve) => { gateResolve = resolve })
  }
  function releaseGate() { if (gateResolve) { const r = gateResolve; gateResolve = null; r() } }

  /** 用户点了「下一步」 */
  function next() {
    // 跨页回退正在导航：此时放行闸门会让旧队列在换页途中继续跑，必须挡住。
    if (prevBusy) return { ok: false, error: t('agent.sb.prevBusy') }
    selfFinished = false; atGate = false; releaseGate()
    return { ok: true }
  }

  /** 用户点了「连续播放」：后续步骤不再等确认 */
  function autoPlay() {
    if (prevBusy) return { ok: false, error: t('agent.sb.prevBusy') }
    manual = false
    selfFinished = false          // 学生碰了节奏 ⇒ 之后"播完"是他的选择，不再自动续写
    atGate = false
    if (playing) emitProgress({ phase: 'auto', index: qIndex + 1, total: qTotal })
    releaseGate()
    return { ok: true }
  }

  /**
   * 把「退回」事件发出去（同步路径与跨页异步路径共用）。
   *
   * `at` / `step` 两个字段分开，别混为一个：
   *   · `at` —— 退回之后画面**停在**哪一步（该步已执行、效果还在）。主文字要显示它，
   *     否则会出现"点一下上一步、文字没变"：done 时显示的是最后一步的旁白，
   *     而 `step`（下一步要重播的那步）恰好也是那一步的旁白，看起来像没动
   *     （实测反馈：要退两下文字才变）。
   *   · `step` —— 下一步会**重播**的那步（给学生"点下一步会发生什么"的预告）。
   */
  function emitBack(index) {
    emitProgress({
      phase: 'back', index, total: queue.length,
      canPrev: canRestoreAt(index - 1),
      at: queue[index - 1]
        ? { action: queue[index - 1].name, label: label(queue[index - 1].name, queue[index - 1].params), speech: queue[index - 1].speech }
        : null,
      step: queue[index]
        ? { action: queue[index].name, label: label(queue[index].name, queue[index].params), speech: queue[index].speech }
        : null,
    })
  }

  /**
   * 用户点了「上一步」：回到上一步执行**之前**的状态。
   *
   * ★ 停在闸门上时：只改下标与画面，**刻意不释放闸门**——闸门一放开，循环就会
   *   立刻重新执行那一步，等于白退。
   * ★ 演示已结束时：说明循环已退出，于是重新起一个循环并 parkImmediately=true
   *   让它先停在闸门上。这样"播完之后还能退回去重看"才成立。
   * ★ 判据是「**是否真的在连播中**」，不是「是否手动模式」。
   *   原实现硬要求 `manual`，而连播结束后 `manual` 仍是 false —— 于是"播完了想
   *   倒回去重看某一步"被直接拒掉（实测反馈：连续播放结束后点「上一步」没反应）。
   *   此刻演示已经停了，学生想回退是明确意图，自动切回手动逐步即可。
   */
  function prev() {
    /**
     * ★★ 2026-12-05：两条新的硬边界（都来自实测报告）：
     *   ① **第 1 步不能退**：`qIndex === 1` 时再退就是"演示前"，那不是「上一步」，
     *      而是「↩ 回到演示前」的语义。原实现会悄悄把第一步撤掉（实测：
     *      index 1 → 0，layersOn 从演示后的三元组变回演示前的五元组），
     *      按钮却一直可用 —— 学生以为只是"回看第一步"，画面却回到了演示前。
     *   ② **队列已清空（stop / 新回合）不能退**：给一句明确原因，而不是和"没有快照"
     *      混用同一条模糊提示。
     */
    if (prevBusy) return { ok: false, error: t('agent.sb.prevBusy') }
    if (!queue.length) return { ok: false, error: t('agent.sb.prevEnded') }
    selfFinished = false                // 学生动手回退 ⇒ 这条演示不再"自动续写"
    if (playing && !manual && !atGate) {
      return { ok: false, error: t('agent.sb.prevAuto') }
    }
    if (playing && !atGate) return { ok: false, error: t('agent.sb.prevPlaying') }
    if (qIndex <= 1) return { ok: false, error: t('agent.sb.prevFirst') }
    const target = qIndex - 1
    const snap = snapshots[target]
    if (!snap) {
      trace({ k: 'prevReject', target, reason: 'noSnapshot', snapCount: snapshots.length, curRoute: currentRoute() })
      return { ok: false, error: t('agent.sb.prevNoSnapshot') }
    }
    if (!canRestoreAt(target)) {
      trace({
        k: 'prevReject', target, reason: 'route', snapCount: snapshots.length, hasSnap: true,
        snapRoute: snap.route || '', curRoute: currentRoute(),
        canNav: typeof canNavigate === 'function'
          ? (() => { try { return !!canNavigate(snap.route) } catch (e) { return 'throw: ' + ((e && e.message) || e) } })() : null,
      })
      return { ok: false, error: t('agent.sb.prevRoute') }
    }

    /**
     * ★★ 2026-12-05（用户："演示打开对比模式后，点「上一步」回不到非对比模式"）：
     *   快照里带了 `route`，但原实现只 `restore(snapshot)`、从不换页 ——
     *   于是从对比页退到"进入对比页之前"那一步时，页面仍停在 `#/compare/...`，
     *   而还原的是**查看页的快照**（没有 `compareSides`）。模块的 restoreState
     *   只能按单视图去套两侧 ⇒ 两侧被同一份状态覆盖，对照关系当场丢失。
     *   ⇒ 跨页那一步：先请宿主导航并**等目标页挂上**，再落状态；失败就如实报错，
     *     不改 index、不假装成功。失败/中断时 `prevBusy` 在 finally 里释放。
     */
    if (routeDiffers(snap)) {
      prevBusy = true
      const gen = generation
      const fromRoute = currentRoute()
      return (async () => {
        let navOk = false
        try {
          navOk = await navigate(snap.route)
        } catch (e) {
          navOk = false
        }
        try {
          if (!navOk) {
            // 目标页没就绪：尽量把页面换回原处，再如实报"无法安全回退"。
            if (fromRoute) { try { await navigate(fromRoute) } catch (e) { /* 忽略 */ } }
            return { ok: false, error: t('agent.sb.prevRoute') }
          }
          /**
           * 导航期间可能发生 `stop()` / 新演示 / 其他节奏操作 ⇒ 这份快照已作废。
           * 判据同时看运行代号、队列与下标：任一变了都不许把旧状态落到新画面上。
           */
          if (gen !== generation || !queue.length || qIndex !== target + 1) {
            return { ok: false, error: t('agent.sb.prevStale') }
          }
          const restored = typeof restore === 'function' ? !!restore(snap) : true
          if (!restored) {
            /**
             * 页面已经换过去了、状态却落不下去：**不能把 index 留在"旧页面那一步"**，
             * 否则下一步会在一张不相干的页面上执行。尽量把页面换回原处，再如实报错。
             */
            if (fromRoute) { try { await navigate(fromRoute) } catch (e) { /* 回不去也只能如实报错 */ } }
            return { ok: false, error: t('agent.sb.prevRestoreFailed') }
          }
          if (!manual) manual = true
          qIndex = target
          if (!playing) {
            playing = true
            runQueue(generation, true, true)
          }
          emitBack(target)
          return { ok: true, index: qIndex, total: queue.length }
        } finally {
          prevBusy = false
        }
      })()
    }

    // 同页：保持同步（既有调用方/测试都按同步返回值使用，别改成全异步）
    const restored = typeof restore === 'function' ? !!restore(snap) : true
    if (!restored) return { ok: false, error: t('agent.sb.prevRestoreFailed') }
    if (!manual) manual = true          // 播完回退 → 回到手动逐步，canPrev/canNext 同步一致
    qIndex = target
    if (!playing) {
      playing = true
      runQueue(generation, true, true)   // 先停在闸门上，不立刻执行；★ paced 必须 true
    }
    emitBack(target)
    return { ok: true, index: qIndex, total: queue.length }
  }

  /** 供智能体/感知层查询当前播放状态 */
  function state() {
    const rec = curDemoId ? demos.get(curDemoId) : null
    return {
      playing,
      mode: manual ? 'manual' : 'auto',
      index: qIndex,                            // 已执行步数
      total: qTotal,
      waitingForUser: atGate,                   // 是否正停在「下一步」闸门上
      // ★ 不再要求 `manual`：判据是"有没有停着可供回退的状态"。
      //   连播中（playing 且不在闸门）自然为 false；播完后为 true，与 prev() 的
      //   新判据一致 —— 否则会出现"按钮灰着但命令其实允许"或反之的不一致。
      // ★ 2026-12-05：`qIndex > 1` —— 第 1 步没有"上一步"可退（退到 0 等于「回到演示前」）。
      //   另外：目标快照跨页而宿主没有导航能力时，也如实禁用（见 canRestoreAt）。
      canPrev: !prevBusy && qIndex > 1 && (!playing || atGate) && canRestoreAt(qIndex - 1),
      canNext: !prevBusy && atGate && qIndex < queue.length,
      canReplay: !playing && queue.length > 0,  // 播完后可重播
      /**
       * ★ 是否可以「回到演示前」。
       *   判据是"有没有捕获到演示前状态"，**与当前是否在播放无关**——
       *   演示播完、或中途 stop 掉，都能回到之前的样子（这正是学生最需要的时刻：
       *   演示动了他费心调好的图层与视角，而他已经不想看了）。
       */
      canRestoreBefore: beforeSnap != null,
      demoId: curDemoId,
      origin: rec ? rec.origin : null,
      /**
       * ★ 整条演示的**完整清单**（不只未来步骤）——这是"整改第 M 步"能成立的前提。
       *   原实现只给 `queue.slice(qIndex)` 的 `{action, speech}`：已执行的看不到、
       *   没有参数、没有稳定步号，于是模型说不出"第 3 步把配位数标成了几"，
       *   整改也就无从谈起。
       *   `i` 是**当前队列下标**（会随插删漂移，仅供面板定位），
       *   `id` 才是**稳定步号**（修订时用它指认，不随插删变化）。
       */
      steps: queue.map((s, i) => ({
        i, id: s.id, action: s.name, params: s.params, actions: s.actions,
        speech: s.speech || null, done: i < qIndex,
      })),
      pending: queue.slice(qIndex).map((s) => ({
        action: s.name, actions: s.actions, speech: s.speech || null,
      })),
    }
  }

  /**
   * 切到「自动连播」或「逐步」。
   * ★ 必须有一个**从连播切回逐步的出口**：orbit 实测过——`manual` 原先只降不升，
   *   于是学生点过一次「连续播放」之后，此后所有演示都只能一路播完，
   *   而界面上没有任何按钮能把节奏改回来。
   */
  function setManual(v) {
    const on = v !== false
    if (manual === on) return { ok: true, manual }
    manual = on
    selfFinished = false                // 学生切了节奏 ⇒ 之后"播完"是他的选择
    if (manual) {
      emitProgress({ phase: 'manual', index: qIndex, total: queue.length })
    } else {
      autoPlay()
    }
    return { ok: true, manual }
  }

  /** 队列清单（给面板与修订用）：含稳定步号与执行状态 */
  function queueInfo() {
    return queue.map((s, i) => ({
      i, id: s.id, action: s.name, params: s.params, actions: s.actions,
      speech: s.speech || null, holdMs: s.holdMs, done: i < qIndex,
    }))
  }

  /** 取队列里第 i 步（含稳定步号） */
  function getStep(i) {
    const n = Number(i)
    if (!Number.isInteger(n) || n < 0 || n >= queue.length) return null
    return queueInfo()[n]
  }

  /**
   * 下发一组动作。
   *
   * @param {Array}  actions [{ action, params, speech, holdMs }]
   * @param {Object} [o]
   * @param {boolean} [o.auto]       true=自动连播并等走完（脚本回放用）
   * @param {boolean} [o.noPacing]   auto 模式下不等停留
   * @param {string}  [o.origin]     'agent' | 'script' | 'proactive'，记进演示记录
   * @param {string}  [o.label]      演示标题（缺省时从首条有旁白的步骤里取）
   * @param {boolean} [o.newDemo]    **这是另一条演示**（不是上一条的续写）。
   *   `playDemo` / `replayDemo` 必须传 —— 否则"上一条自己播完（selfFinished）+ 同来源 +
   *   队列有空间"会被判成续写，于是上一条的「连续播放」被带进这条新演示（用户报的正是它）。
   *   ★ 2026-12-05 起它还有第二个含义：**开新演示前重置画面到干净基线**
   *     （先 capture 演示前状态，再 resetBaseline，最后才执行第 1 步；见 restart 分支）。
   *   智能体同一轮分批下发**不要传**（那确实是同一条演示的续写）。
   */
  /**
   * 把模型给的一项规范化为**一个演示步骤**。
   *
   * ★★ 2026-11-27（用户："现在的演示一步是一个动作吗？可以有时候一步是几个动作"）：
   *   允许 `{ speech, actions: [{action, params}, …] }` 的形式——同一教学瞬间的
   *   "切晶体 + 关图层 + 切视角"应当合成一步：学生点一次「下一步」看到一整幅画面，
   *   而不是被迫连点三次。单动作 `{ action, params, speech }` 保持原样兼容。
   */
  function makeStep(a, module) {
    const group = (a && Array.isArray(a.actions) && a.actions.length) ? a.actions : null
    if (!group) {
      const name = a && (a.action || a.name)
      const v = validate(name, (a && a.params) || {}, module)
      if (v.err) return { err: v.err, crossModule: v.crossModule }
      return {
        step: {
          id: ++stepSeq,
          name,
          params: v.params,
          actions: [{ action: name, params: v.params }],
          speech: a && a.speech,
          holdMs: (a && a.holdMs != null) ? clampNum(a.holdMs, cfg.minDwellMs, cfg.maxDwellMs) : null,
          animated: !!(vocabulary[name] && vocabulary[name].animated),
          module,
        },
      }
    }
    const acts = []
    for (let j = 0; j < group.length; j++) {
      const ga = group[j] || {}
      const v = validate(ga.action, ga.params || {}, module)
      if (v.err) return { err: t('agent.sb.groupInvalid', { n: j + 1, error: v.err }), crossModule: v.crossModule }
      acts.push({ action: ga.action, params: v.params })
    }
    const first = acts[0]
    return {
      step: {
        id: ++stepSeq,
        name: first.action,
        params: first.params,
        actions: acts,
        speech: a.speech,
        holdMs: (a && a.holdMs != null) ? clampNum(a.holdMs, cfg.minDwellMs, cfg.maxDwellMs) : null,
        animated: acts.some((x) => !!(vocabulary[x.action] && vocabulary[x.action].animated)),
        module,
      },
    }
  }

  async function applySequence(actions, o) {
    o = o || {}
    trace({
      k: 'apply', batch: (actions || []).length, playing, q: queue.length, qi: qIndex,
      origin: o.origin || 'agent', module: o.module || null, auto: !!o.auto,
    })
    const raw = (actions || []).slice(0, cfg.maxActionsPerTurn)
    const dropped = Math.max(0, (actions || []).length - cfg.maxActionsPerTurn)
    const origin = o.origin || 'agent'

    // ---- 先全部校验：参数错的步骤当场退回，不入队、不占用户的一次点击 ----
    // ★ 同时产出 `perAction`：**与模型原始数组下标一一对应**的受理表（含失败项）。
    //   为什么需要它：动作气泡渲染的是模型给的**原始**数组，而队列里只有校验通过的
    //   部分，两者会错位（模型发了 6 个动作、其中 2 个参数非法，气泡仍有 6 行，
    //   队列只有 4 步）。「引用第 M 步」这个功能完全靠它——气泡上第 i 行要靠
    //   `perAction[i].stepIndex` 才知道自己在演示里是第几步。
    //   它随工具回执一并存档，所以**刷新之后引用依然准确**。
    const okSteps = []
    const failed = []
    const perAction = []
    /**
     * ★★ 2026-10-08：整批动作**绑定到"下发时所在的模块"**。
     *
     *   用户报「在思考中时返回主界面，会导致动作请求失败」：动作是在轨道模块下组好的，
     *   但用户切回门户后模块页面卸载，播放时 `applyActions` 只会回一句
     *   「不在页面上」——于是整轮以失败收场。
     *   根因是步骤里**没有模块归属**，播放时只能拿"此刻的模块"去套，切了板块就套错。
     *   现在每步都带 `module`，播放前据此把目标模块就位（见 app.js 的 applyStep）。
     */
    const batchModule = o.module || null
    for (let i = 0; i < raw.length; i++) {
      const a = raw[i]
      const name = a && (a.action || (Array.isArray(a.actions) ? a.actions.map((x) => x && x.action).filter(Boolean).join('+') : ''))
      const stepModule = batchModule || (a && a.module) || null
      const built = makeStep(a || {}, stepModule)
      if (built.err) {
        failed.push({ action: name, error: built.err, i, crossModule: built.crossModule })
        perAction.push({ i, action: name, ok: false, error: built.err, crossModule: built.crossModule })
        continue
      }
      perAction.push({ i, action: name, ok: true, okIndex: okSteps.length })
      okSteps.push(built.step)
    }
    /**
     * 把 `okIndex`（在"通过校验的动作序列"里的下标）换算成 `stepIndex`
     * （在这条演示里的**绝对**步号），并给被队列上限截掉的项改判为失败。
     * @param {number} start    本批第一步的绝对步号
     * @param {number} accepted 本批实际入队的步数
     */
    function bindPerAction(start, accepted) {
      for (const pa of perAction) {
        if (!pa.ok) continue
        if (pa.okIndex >= accepted) {
          pa.ok = false
          pa.error = t('agent.sb.overflow', { max: cfg.maxQueue })
        } else {
          pa.stepIndex = start + pa.okIndex
        }
      }
      return perAction
    }
    if (!okSteps.length) return { executed: [], failed, perAction, accepted: 0, dropped }

    // ★ 捕获"演示前状态"（供「回到演示前」用）。
    //   位置很关键：必须在 stop() **之后**——stop 会清空队列与快照，
    //   而我们要记的是"这一轮演示开始之前"的视图状态。
    //   只在**全新一轮**（!playing）时捕获：分次下发的续写要共用同一个起点，
    //   否则"回到演示前"会退到中途某个状态。
    const captureBefore = () => {
      if (typeof capture === 'function') {
        try { beforeSnap = capture() } catch (e) { beforeSnap = null }
      }
    }
    /**
     * ★★ 2026-12-05（用户："从已打开的对比页直接播下一条演示，会继承上一段的逐侧状态"）：
     *
     *   演示必须是**自包含**的：第 1 步的旁白说"两边都关掉化学键 / 只留 Cl⁻"时，
     *   画面就不能还留着上一段演示的右侧八面体空隙、缩放或元素显隐。
     *   原先 `newDemo` 只负责"清队列 / 复位节奏"，画面状态原样继承 —— 于是首屏与
     *   第 1 步旁白对不上，而分镜还记 ok（学生只会觉得"演示讲错了"）。
     *
     *   ⇒ 顺序定死：**先 captureBefore（供「↩ 回到演示前」），再重置，再执行第 1 步**。
     *     这个顺序不能反：反了就会把"重置后的干净画面"当成演示前状态存起来，
     *     学生点「回到演示前」时回不到他自己调好的对比页/空隙。
     *   ★ 重置**不经过** applyStep、也不 emitProgress：它只是"摆好起始画面"，
     *     不是教学步骤，学生不该在演示条上看到"重置"这一步，也不该多出动作气泡。
     *   ★ 只在 `o.newDemo` 时做：智能体同一轮分批下发的续写、以及学生中途追加动作，
     *     都不该把已经讲到的画面清掉。
     */
    async function resetToCleanBaseline(before) {
      if (typeof resetBaseline !== 'function') return null
      try {
        const r = await resetBaseline(before)
        return !!(r && (typeof r === 'object' ? r.ok !== false : r))
      } catch (e) {
        return false
      }
    }

  // ---- 自动连播：走完再返回 ----
  if (o.auto) {
      trace({ k: 'applyPath', path: 'auto', batch: okSteps.length })
      stop()
      captureBefore()
      if (o.newDemo) {
        const gen0 = generation
        const baselineOk = await resetToCleanBaseline(beforeSnap)
        trace({ k: 'baselineReset', ok: baselineOk, newDemo: true, auto: true })
        // 重置期间被 stop / 新演示顶掉：这批步骤不能再往新画面上播
        if (gen0 !== generation) {
          return { executed: [], failed, perAction, accepted: 0, dropped, aborted: true, total: 0 }
        }
      }
      const gen = generation
      // ★ `manual` 必须**保存后恢复**（try/finally）。这是 orbit 实测过的坑：原先直接
      //   置 false 且不恢复，于是"跑过一次内置演示（连播）之后，学生再让智能体演示
      //   任何东西都只能一路播完"——而界面上没有任何入口能改回逐步。
      //   本项目目前没有调用方传 `auto: true`（playDemo / 主动服务都走手动），
      //   属于潜伏缺陷；既然动到这块就一并修好，并用断言守住。
      const prevManual = manual
      manual = false
      queue = okSteps
      qIndex = 0
      qTotal = okSteps.length
      playing = true
      const demoId = noteSteps(okSteps, origin, o.label)
      bindPerAction(0, okSteps.length)
      try {
        const r = await runQueue(gen, !o.noPacing)
        return Object.assign(r, {
          failed: failed.concat(r.failed || []), dropped, perAction, demoId, total: qTotal,
        })
      } finally {
        manual = prevManual
      }
    }

    // ---- 手动模式（默认）：入队 + 立即返回 ----
    // ★ 「入队即返回」不等于「什么都不执行」：正常路径下**第一个动作立即执行**，
    //   闸门出现在它之后（见 runQueue 里 skipGate = !parkImmediately）。
    //   效果是模型的第一笔立刻可见（用户不必先点一次才看到反应），其余步骤再逐步确认。
    //   只有 prev() 重启循环时会传 parkImmediately=true，让它先停在闸门上而不执行。
    //   这个 off-by-one 在测试里踩过一次，故在此写明。
    /**
     * 追加还是重开？★ **判据是"这一条演示还开着吗"，不是"这一刻正在播吗"。**
     *
     * ★★ 2026-10-14（用户实测："演示条先显示『已完成 1/7 步 · 新增 3 步』，
     *   最后一轮结束后却变成『共 1 步』且一进来就是『演示完成』"）：
     *
     *   原先这里判的是 `playing`。而 `playing` 是**播放这一刻**的状态，它会因为
     *   "这条演示自己播完了"而变假 —— 连播走完、或者学生点过「连续播放」让它走完。
     *   于是一个**只有几秒长**的批次播完之后，模型下一批步骤到达时就被当成
     *   "一条全新的演示"：`stop()` 把整条队列丢掉，演示条从"共 7 步"变成"共 1 步"，
     *   学生排好的教学演示**一步都没看到就没了**。
     *
     *   实测（真模型问「过氧化氢的结构」，playback=auto，trace 原文）：
     *     apply batch=4 playing=false q=0 qi=0            ← 第一批 4 步
     *     applyPath restart qDropped=0 / queued total=4 / run / done total=4
     *     apply batch=2 playing=false q=4 qi=4            ← ★ 第一批**刚连播播完**
     *     applyPath restart qDropped=4                    ← ★ 整条队列被丢掉
     *     queued added=2 total=2 / run / done total=2     ← 演示条变成"共 2 步"
     *   用户的截图正是同一幕，只是最后一批恰好只有 1 步（"共 1 步"）。
     *
     *   ⇒ 判据改成"**这条演示是学生结束的，还是它自己播完的**"：
     *     · `playing` —— 还在播，当然是续写（原有行为，未变）；
     *     · `selfFinished` —— 连播**自己**走完了（学生没插手），而模型同一轮里
     *       还会再下发下一批 ⇒ 续写，接着播（`resume`）。
     *     学生一旦碰过节奏（下一步 / 上一步 / 停止 / 连播 / 逐步 / 跳步），
     *     `selfFinished` 就被清掉 —— 那时"这条讲完了"是他的判断，之后再来的一批
     *     该是**新**演示（`restart`）。这与记录层 `curDemoId` 的边界是同一套语义。
     *   ★ 队列已满（qIndex 顶到上限）时不续写：续写只会把新步骤整批丢掉
     *     （`room = 0`），那时开一条新演示才是对的。
     *   ★ 来源（origin）也要一致：`playDemo` 的预置演示（origin='script'）与智能体
     *     现场编排的演示（origin='agent'）是两件事，不互相续写。
     */
    const openRec = curDemoId ? demos.get(curDemoId) : null
    const roomLeft = cfg.maxQueue - qIndex
    /**
     * ★★ 2026-10-15（用户："连续播放应只作用于本次演示"）——**真因就在这一行**：
     *   除了"还在播 / 自己播完的续写"之外，还有第三种情形会被判成续写：
     *   **换了一条演示**（例如 `playDemo` 播另一段预置脚本、或「重播」另一条记录），
     *   而它恰好也是 `origin='script'`、上一条又刚"自己播完"（`selfFinished`）、队列还有空间
     *   ⇒ `continuing = true` ⇒ 走 `resume`：既**不清队列**、又**不复位节奏**，
     *   于是上一条的「连续播放」被带进新演示 ✗。
     *   实测（`tmp/probe-autoplay-leak2.mjs`，用真实预置脚本）：
     *     playDemo(sectionModes) → autoPlay → 播完 → playDemo(rVsD) ⇒ mode 仍是 auto、自己在播。
     *
     *   ⇒ 由调用方用一个入参把"这是**另一条**演示"讲清楚（`o.newDemo`）：
     *     · `playDemo` / `replayDemo` —— 明确是"开始播另一段"，传 `newDemo: true`；
     *     · 智能体同一轮里分批下发（applySceneActions）—— **不传**，保持"续写"语义不变
     *       （那是上一轮专门修好的行为：分几次下发的同一条演示不能被拆成两条）。
     */
    const continuing = !o.newDemo && (playing
      || (selfFinished && !!openRec && openRec.origin === origin && roomLeft > 0))
    if (!continuing) {
      trace({ k: 'applyPath', path: 'restart', batch: okSteps.length, qDropped: queue.length, newDemo: !!o.newDemo })
      stop()
      /**
       * ★★ 2026-12-05（开新演示要自包含）：捕获必须在 stop 之后、重置之前。
       *   stop() 只清队列/快照，不动画面；此刻 capture 到的才是"演示开始前"的
       *   真实画面（可能正停在对比页、右侧八面体空隙开着）——「↩ 回到演示前」靠它。
       */
      captureBefore()
      if (o.newDemo) {
        const gen0 = generation
        const baselineOk = await resetToCleanBaseline(beforeSnap)
        trace({ k: 'baselineReset', ok: baselineOk, newDemo: true, auto: false })
        if (gen0 !== generation) {
          // 重置期间学生按了停止或来了另一条演示：本批不能再落到新画面上
          return { executed: [], failed, perAction, accepted: 0, dropped, aborted: true, total: 0 }
        }
      }
      queue = []
      qIndex = 0
      // 默认播放方式由模块设置决定；演示条上还能临时改成连播
      resetManualToPreference()
    } else {
      /**
       * `append` = 演示还在播，队列里还有未执行的步骤；
       * `resume` = 演示自己播完了、但这条演示**还开着**，新步骤接在后面继续播。
       * ★ 两种都**不丢**已入队的步骤 —— 这正是上面那个缺陷的反面。
       */
      trace({
        k: 'applyPath', path: playing ? 'append' : 'resume',
        batch: okSteps.length, q: queue.length, qi: qIndex,
      })
    }
    const taken = okSteps.slice(0, Math.max(0, roomLeft))
    const overflow = okSteps.length - taken.length
    const startIndex = queue.length       // 本批第一步在这条演示里的**绝对**步号
    queue = queue.concat(taken)
    qTotal = queue.length
    trace({ k: 'queued', added: taken.length, total: qTotal, qi: qIndex })

    if (continuing) {
      /**
       * 追加 / 续写都报一次：面板据此显示"已完成 N/M 步 · 新增 K 步"。
       * ★ `resume`（接在已播完的同一条演示后面）**同样要报** —— 否则学生看到的是
       *   一条从零开始的演示，与"这条队列其实已经有 N 步"这个事实不符。
       */
      emitProgress({ phase: 'queued', index: qIndex, total: qTotal, added: taken.length })
    }
    if (!playing) {
      playing = true
      const gen = generation
      runQueue(gen, true)             // 后台播放，不 await；★ 同样要 paced（见下）
    }

    // ★ 把本批步骤**并入当前这条演示记录**（而不是每次新开一条）。
    //   见 noteSteps 的注释：这是"分几次下发的同一条演示不会被拆成两条"的关键。
    const demoId = noteSteps(taken, origin, o.label)
    bindPerAction(startIndex, taken.length)

    /**
     * ★★ 2026-10-14（用户："重播演示，没有回到演示前状态"）：
     *
     *   把"演示开始前的快照"挂到**这条记录**上（`rec.before`）——
     *   模块级的 `beforeSnap` 只有一份，重播历史里**较早**的那条时用它就会跳错状态 ✗。
     *   挂到记录上之后，`replay(rec.id)` 才能"恢复它自己的演示前状态，再从头播"。
     *   ★ 只在记录**还没有** before 时写入：长流程分几次下发（本函数会被调用多次）时，
     *     真正的"演示前"是**第一次**那一下，后面几次不能覆盖它。
     */
    const recForSnap = demoId ? demos.get(String(demoId)) : null
    if (recForSnap && !recForSnap.before && beforeSnap != null) recForSnap.before = beforeSnap

    return {
      executed: [],
      failed,
      perAction,
      accepted: taken.length,
      queued: taken.length,
      overflow: overflow || undefined,
      dropped: dropped || undefined,
      manual,
      total: qTotal,
      demoId,
      // ★ 这段是给模型看的：告诉它不要重复下发同样的动作，并交代节奏控制手段。
      //   少了它，模型会在用户还没点「下一步」时把同一组动作再发一遍。
      note: t('agent.sb.queued', { queued: taken.length, total: qTotal })
        + (manual ? t('agent.sb.queuedManual') : t('agent.sb.queuedAuto')),
    }
  }

  /**
   * 把一批已校验的步骤**新建或续写**到演示记录里，返回记录号。
   *
   * ★ 为什么是"续写"而不是"每次新建"：constraints.js 明确要求长流程**分几次下发**
   *   （单次 4–8 步）。若每次 applySequence 都新开一条记录，队列是连续的一条、
   *   记录却被拆成 d1（前 4 步）+ d2（后 4 步）——于是 `replay(demoId)` **只重播
   *   后半段**，而且**不会报任何错**，只是放出来的东西少了一半。
   *
   * ★ `rec.ts` 每次都要刷新：`latestDemo()` 靠 ts 取最近一条，不刷新的话
   *   `replay()`（省略 demoId 时）会指到别的记录上去。
   *
   * @param {Array}  steps  已校验的步骤（带 id）
   * @param {string} origin 'agent' | 'script' | 'proactive'
   * @param {string} [label] 演示标题；缺省从首条有旁白的步骤里取（截 28 字）
   * @returns {string|null} demoId
   */
  function noteSteps(steps, origin, label) {
    if (!steps || !steps.length) return null
    let rec = curDemoId ? demos.get(curDemoId) : null
    if (!rec) {
      const id = nextDemoId()
      rec = {
        id,
        origin: origin || 'agent',
        label: '',
        live: true,          // live=true：本次会话内产生的记录（区别于从历史重建的）
        ts: Date.now(),
        mode: manual ? 'manual' : 'auto',
        steps: [],
      }
      demos.set(id, rec)
      curDemoId = id
    }
    for (const s of steps) rec.steps.push(Object.assign({}, s))
  // ★ 记录级的模块归属（见 loadDemo 那段说明）：本批第一步属于哪个模块就记哪个。
  if (!rec.module) {
    const withMod = steps.find((s) => s && s.module)
    if (withMod) rec.module = withMod.module
  }
    if (!rec.label) {
      if (label) rec.label = String(label).slice(0, 28)
      else {
        const withSpeech = rec.steps.find((s) => s.speech)
        if (withSpeech) rec.label = String(withSpeech.speech).slice(0, 28)
      }
    }
    rec.mode = manual ? 'manual' : 'auto'
    rec.ts = Date.now()
    return rec.id
  }

  /**
   * 后台播放循环。gen 是本轮的运行代号：stop() 会让它作废。
   * @param {boolean} paced          是否在自动连播时插入停留
   * @param {boolean} parkImmediately 首次就停在闸门上（prev() 重启循环时用）
   * @param {number}  [ffTo]         快进到第几步（整改后重播用）
   * @returns {Promise<{executed:Array, failed:Array, aborted:boolean}>}
   */
  async function runQueue(gen, paced, parkImmediately, ffTo) {
    trace({ k: 'run', gen, paced: !!paced, park: !!parkImmediately, ffTo: ffTo || 0, q: queue.length })
    const executed = []
    const failed = []
    const dead = () => gen !== generation
    // ★ 刻意不设"总时长上限"。曾有过一条 25 秒的单轮上限，但它在自动连播下必然误伤：
    //   24 步 × 1.2 秒本来就 > 25 秒，一段正常的长演示会被从中间砍掉。
    //   现在只保留**动作数**上限——能用步数表达的约束就不用挂钟表达：步数是确定的，
    //   时长取决于设备与动画时长，不可预期。要提前结束，用户点「停止」即可。
    // ★ 闸门放在**执行之前**（而不是执行完之后）。两种写法在逐步前进时等价，
    //   但"先闸门"让循环能从任意一步恢复：从已结束状态点「上一步」时重启循环
    //   并 parkImmediately=true，就会先停在闸门上而不会立刻执行。
    let skipGate = !parkImmediately

    // ★ **快进**（整改某一步之后的重播要用）。三条必须同时成立：
    //   ① 快进段**照常执行、照常存快照**，只是不留停留——不能"跳过不执行"，
    //      否则到达改动点时画面是错的，而「上一步」也会退到一个错的状态；
    //   ② 到达改动点后**强制停一次闸门**——连播模式下闸门本不会打开，
    //      可学生正等着看"这一步改成了什么样"；
    //   ③ 强制只生效一次（过闸即清），否则后面每一步都会停下来。
    const fastTo = Math.max(0, Math.min(Number(ffTo) || 0, queue.length))
    let forceGate = fastTo > 0
    if (forceGate) emitProgress({ phase: 'fastforward', to: fastTo, total: queue.length })

    while (qIndex < queue.length) {
      if (dead()) return { executed, failed, aborted: true }
      const ff = qIndex < fastTo          // 本步是否处于快进段

      // ★ `&& manual` 不能少：自动连播时**绝不能**进闸门，否则第二步就会停在那里
      //   永远等一个没人会点的「下一步」——整个演示挂死。
      //   `!ff` 同样不能少：快进途中开闸就会停在第一步，"快进"就失去意义了。
      if (!skipGate && !ff && (manual || forceGate)) {
        atGate = true
        emitProgress({
          phase: 'waiting', index: qIndex, total: queue.length,
          canPrev: qIndex > 1 && canRestoreAt(qIndex - 1),
          next: {
            action: queue[qIndex].name,
            label: label(queue[qIndex].name, queue[qIndex].params),
            speech: queue[qIndex].speech,
          },
        })
        await waitGate()
        atGate = false
        forceGate = false                 // 一次性：过了这道闸就不再强制停
        if (dead()) return { executed, failed, aborted: true }
      }
      skipGate = false

      const st = queue[qIndex]
      const v = vocabulary[st.name] || {}
      emitProgress({
        phase: 'step', index: qIndex + 1, total: queue.length, action: st.name,
        label: label(st.name, st.params), speech: st.speech,
        actions: st.actions,
        concept: v.concept, ok: true, manual, fast: ff,
      })

      // ★ 执行前先存快照：这是「上一步」能把画面退回原样的唯一依据。
      //   快进段**同样要存**——否则整改后从快进点往回退会退到错的状态。
      if (typeof capture === 'function') snapshots[qIndex] = capture()

      const r = await applyStep(st.name, st.params, Object.assign({}, st, { isDead: dead }))
      if (dead()) return { executed, failed, aborted: true }
      const one = r && r.ok ? { action: st.name } : { action: st.name, error: (r && r.error) || t('agent.sb.execFailed') }
      ;(r && r.ok ? executed : failed).push(one)

      /**
       * ★★ 2026-11-27（用户："在库页问 NaCl 和 CsCl 的对比，没有跳转"）：
       *   原来这一步**只在事后账本里记失败**，界面上仍显示"第 1/1 步"、演示条也不标红 ——
       *   学生在库页看到的是一次"什么都没发生"的演示，而模型收到的回执还是"已入队"。
       *   ⇒ 失败时重发一条 `ok:false` 的 step 事件：面板据此把该步标成「（未执行）」并把
       *     演示条置为 bad（见 panel.js 的 renderStep）。
       */
      if (!(r && r.ok)) {
        emitProgress({
          phase: 'step', index: qIndex + 1, total: queue.length, action: st.name,
          label: label(st.name, st.params), speech: st.speech,
          actions: st.actions,
          concept: v.concept, ok: false, error: one.error, manual, fast: ff,
        })
      }

      qIndex++
      if (dead()) return { executed, failed, aborted: true }

      // 快进段不留停留；自动连播时：动画自带时长，播完只需落点停顿；
      // 瞬时动作按"看一眼"的时长停留
      if (!manual && paced && !ff && qIndex < queue.length) {
        const hold = st.holdMs || (st.animated ? cfg.afterAnimatedMs : cfg.defaultDwellMs)
        await wait(hold)
        if (dead()) return { executed, failed, aborted: true }
      }
    }

    // ★ 播完**保留队列与快照**：不清掉才能让用户「重新演示」或退回去重看。
    //   真正的清理交给 stop()。
    playing = false
    atGate = false
    qIndex = queue.length
    /**
     * ★ 走到这里 = 这条演示**自己播完的**（不是被 stop 掉的，也不是学生按「停止」）。
     *   连播（`manual===false`）时记下：模型同一轮里还可能再下发下一批，
     *   那时应当**续写**这条演示而不是重开一条（见 selfFinished 的说明）。
     *   手动模式走完（学生一步一步看完）**不**记：那是他看完了一条演示，
     *   之后再来的一批该是一条新演示。
     */
    selfFinished = !manual
    trace({ k: 'done', total: qTotal, executed: qIndex, q: queue.length, selfFinished })
    /**
     * ★★ 2026-10-14（task-3 第 ② 项）：**这个 `done` 是"队列播完了"，不是"演示完成了"**。
     *
     *   两者在 auto 模式下不等价，而且差得很远：实测（真模型「过氧化氢的结构」、playback=auto）
     *   第一批**只有 1 步**时，队列一播完就走到这里 ⇒ 面板当场把演示条画成
     *   「演示完成 / 共 1 步」，而模型同一轮里约 11 秒后才下发下一批（共 7 步）——
     *   学生先看到一个**说错话的终态**，随后它又跳回"第 1/7 步"。
     *
     *   引擎这边**无从判断**"模型还会不会再发一批"（那是回合层的知识：模型还在跑、还没写收尾），
     *   所以这里不去猜，而是把这个歧义**显式放进事件里**：
     *     · `queueDrained: true` —— 队列排空了，但**这条演示/这一轮可能还有后续批次**
     *       （判据就是 `selfFinished`：学生没插手而队列空了 ⇒ 模型可能还会续写）。
     *     · `queueDrained: false` —— 手动模式走完：学生一步一步看到底了，这条演示就是完了
     *       （之后再来的一批按 restart 处理，是另一条演示）。
     *   ⇒ 面板据此决定"现在能不能显示终态"：**只有回合也结束了**才显示「演示完成」
     *     （见 panel.js 的 renderDone / renderDoneProvisional / finalizeDemoBar）。
     */
    const selfDone = !manual
    emitProgress({
      phase: 'done', total: qTotal, canReplay: queue.length > 0,
      canPrev: qIndex > 1 && canRestoreAt(qIndex - 1),
      // ★ 有步骤没执行成功时要一起报出去：否则演示条只写「演示完成」，
      //   学生看不出"刚才那一步其实什么都没发生"（见 renderDone 的失败文案）。
      failed: failed.length, firstError: (failed[0] && failed[0].error) || '',
      queueDrained: selfDone, selfFinished: selfDone,
    })
    return { executed, failed, aborted: false }
  }

  /**
   * 把一个外部步骤对象校验并转成内部步骤。
   * @returns {{err:string}|{id:number,name:string,params:Object,speech:string,holdMs:number|null,animated:boolean}}
   */
  function toStep(s) {
    // ★ makeStep 同时认三种形状：
    //   · 外部/工具：`action` + `params`
    //   · 演示记录：`name`（内部字段）
    //   · 一步多动作：`actions: [{action, params}, …]`
    //   回放与整改都从这里走；只认一种会让"重播少一半"且不报错。
    const mod = (s && s.module) || null
    const r = makeStep(s || {}, mod)
    return r.err ? { err: r.err } : r.step
  }

  /**
   * 把一份步骤清单装载成当前演示并开始播放。
   *
   * ★ 抽出来的理由：`replay`（原样重播）与 `reviseDemo`（整改后重播）是同一件事的
   *   两种触发，后者只多一个 `fastForwardTo`。分开写会让"整改后快进"与回放逻辑漂移
   *   ——那会表现为"改完从头又放了一遍，学生得重看"。
   *
   * @param {Array}  steps 步骤清单（**逐条重新校验**，非法的收进 invalid 而不中断）
   * @param {Object} [o]   { demoId, origin, reason, fastForwardTo }
   */
  function loadDemo(steps, o) {
    o = o || {}
    const valid = []
    const invalid = []
    for (const s of (steps || [])) {
      const it = toStep(s)
      if (it.err) { invalid.push({ action: s && s.action, error: it.err }); continue }
      valid.push(it)
    }
    if (!valid.length) {
      return { ok: false, error: t('agent.sb.noSteps'), invalid: invalid.length ? invalid : undefined }
    }
    trace({ k: 'loadDemo', steps: valid.length, qBefore: queue.length, demoId: o.demoId || null, reason: o.reason || 'load' })

    stop()                               // 清空队列并推进 generation（旧的播放循环作废）
    const hasRec = o.demoId != null && demos.has(String(o.demoId))
    const demoId = hasRec ? String(o.demoId) : nextDemoId()
    const rec = demos.get(demoId) || { id: demoId, origin: o.origin || 'agent', label: '', live: true, mode: 'manual', ts: 0, steps: [] }
    rec.origin = o.origin || rec.origin || 'agent'
    rec.live = true
    /**
     * ★ 记录级的模块归属：`重播这个演示` / 收藏 都靠它知道该把哪个模块的页面叫起来。
     *   优先取显式传入的，其次取第一步自带的（从收藏/历史重建时就是这条路径）。
     */
    rec.module = o.module || rec.module || (valid[0] && valid[0].module) || null
    rec.steps = valid.map((s) => Object.assign({}, s))
    rec.ts = Date.now()
    demos.set(demoId, rec)
    curDemoId = demoId                   // 之后若再追加，会接到这条记录上

    queue = valid.map((s) => Object.assign({}, s))
    snapshots = []                       // 回放时快照会重新生成
    qIndex = 0
    qTotal = queue.length
    /**
     * ★★ 2026-10-15（用户："连续播放应只作用于本次演示"）：
     *   这里原先写 `manual = rec.mode !== 'auto'` —— `rec.mode` 是**上一条播完时的状态**，
     *   所以"上一条是连播播完的"会把 auto 带进这一条（重播 / 从收藏播放都走 loadDemo）✗。
     *   ⇒ 新演示一律回到**用户偏好**（设置里的「播放方式」），与 `restart` 分支同一口径。
     *     `rec.mode` 仍按当前节奏写回（见 syncRecordFromQueue），只是**不再作为入参**。
     */
    resetManualToPreference()
    playing = true
    atGate = false

    const ff = Math.max(0, Math.min(Number(o.fastForwardTo) || 0, queue.length - 1))
    emitProgress({ phase: 'replay', demoId, reason: o.reason || 'replay', fastForwardTo: ff, total: qTotal, manual })
    // ★ paced 一律传 true（除非显式 noPacing）。曾经的写法是这里传 false，后果是
    //   "学生一旦中途点「连续播放」，剩下的步骤会一个停顿都没有地瞬间播完"
    //   （orbit 实测 0.6 秒过掉 5 步）。停留只由 manual 决定，不由入队方式决定。
    // ★ ff === 0 时也要 parkImmediately=true：改的是第一步时先停下来再执行，
    //   否则它一上来就播出来，学生来不及看清改了什么。
    runQueue(generation, o.noPacing !== true, ff === 0, ff)
    return { ok: true, demoId, total: qTotal, fastForwardTo: ff, invalid: invalid.length ? invalid : undefined }
  }

  /**
   * **只登记**一条演示记录：不碰队列、不播放。
   *
   * ★★ 2026-10-12（用户："演示为什么不能重新播放或收藏？"）：
   *   `demos` 是**内存态**的 —— 刷新 / 换页重建之后记录就没了，而历史消息里的
   *   「↻ 重播这个演示」「☆ 收藏」点的正是 `getDemo(demoId)` ✗
   *   ⇒ 点了只会显示"演示已失效"或干脆没反应（用户报的正是这个）。
   *   而**步骤其实还在存档里**（助手消息的 `tool_calls.args.actions`）⇒ 用它们把记录补回来。
   *   ★ 不能用 `loadDemo` 来补：它会 `stop()` 并**立刻开始播放** ——
   *     那样每次重画历史都会自动播一遍演示 ✗（这正是"补记录"与"播放"必须分成两件事的原因）。
   *
   * @param {Array} steps 步骤清单（逐条校验，非法的丢弃）
   * @param {Object} [o]  { demoId, origin, module }
   */
  function registerDemo(steps, o) {
    o = o || {}
    const valid = []
    for (const s of (steps || [])) {
      const it = toStep(s)
      if (!it.err) valid.push(it)
    }
    if (!valid.length) return { ok: false, error: t('agent.sb.noSteps') }
    const id = o.demoId != null && demos.has(String(o.demoId)) ? String(o.demoId) : (o.demoId != null ? String(o.demoId) : nextDemoId())
    const rec = demos.get(id) || { id, origin: o.origin || 'history', label: '', live: false, mode: 'manual', ts: 0, steps: [] }
    rec.origin = o.origin || rec.origin || 'history'
    rec.module = o.module || rec.module || (valid[0] && valid[0].module) || null
    rec.steps = valid.map((s) => Object.assign({}, s))
    rec.ts = Date.now()
    demos.set(id, rec)
    return { ok: true, demoId: id, total: rec.steps.length }
  }

  /**
   * 「重新演示」：从记录里原样重播一条演示（省略 demoId 则重播最近一条）。
   * ★ 从**演示记录**取，而不是从队列——队列在 stop() 之后已经空了。这正是
   *   "结束演示后无法回放"的根因（原先 `if (!queue.length) return 失败` 在结束之后
   *   必然成立，于是点「重新演示」只会静默无效）。
   */
  function replay(demoId) {
    const rec = (demoId != null) ? demos.get(String(demoId)) : latestDemo()
    if (!rec || !rec.steps || !rec.steps.length) {
      return { ok: false, error: t('agent.sb.noReplay') }
    }
    /**
     * ★★ 2026-10-14（用户："重播演示，没有回到演示前状态"）：
     *
     *   原先这里**直接重播步骤** ✗ —— 若演示里有"设置类"步骤（打开辅助几何 / 开标签 /
     *   切分子），在**已经改过**的画面上它们就是**空操作** ⇒ 学生按「重新演示」，
     *   头几步什么都不会发生（他报的正是这个）。
     *   ⇒ 先恢复**这一条记录自己的**"演示前快照"，再从头播 —— 这才叫"重新演示"。
     *   ★ 只在 `rec.before` 存在时才恢复（老记录 / 从收藏重建的记录没有快照 ⇒ 保持原行为），
     *     并且把 `beforeSnap` 也指向它，这样播完仍能「↩ 回到演示前」。
     */
    let restoredBefore = false
    if (rec.before && typeof restore === 'function') {
      try {
        restoredBefore = !!restore(rec.before)
        if (restoredBefore) beforeSnap = rec.before
      } catch (e) { restoredBefore = false }
    }
    // ★ 把记录的**模块归属**一并传下去：切了板块再点「重播这个演示」时，
    //   宿主据此把该板块的页面叫回来，而不是把动作套到此刻的模块上
    //   （用户预感的那个"潜在问题"就是这个）。
    const r = loadDemo(rec.steps, { demoId: rec.id, origin: rec.origin, reason: 'replay', module: rec.module || null })
    return r.ok ? Object.assign(r, { title: rec.label || '', restoredBefore }) : r
  }

  /** 就地改之后把队列写回记录（否则记录与画面不一致，重播会放回旧版本） */
  function syncRecordFromQueue(rec) {
    if (!rec) return
    rec.steps = queue.map((s) => Object.assign({}, s))
    rec.ts = Date.now()
  }

  /** 跳步/回退后统一发一条"停在某一步"的事件（prev 与 jump 共用同一套字段口径） */
  function emitJump(index) {
    emitProgress({
      phase: 'back', index, total: queue.length,
      canPrev: canRestoreAt(index - 1),
      /**
       * ★ `at` 不能省：面板的主文字显示的是"现在**停在**哪一步"（该步已执行、效果还在）。
       *   原先 jump 只发 `step`，面板拿不到 `at` 就退回一句「（回到最开始）」——
       *   跳第 7 步时显示"回到最开始"，与画面完全不同（实测截图里就是这样）。
       *   字段口径与 `emitBack` 一致：`at` = 已完成的那一步，`step` = 下一步会重播的。
       */
      at: queue[index - 1]
        ? { action: queue[index - 1].name, label: label(queue[index - 1].name, queue[index - 1].params), speech: queue[index - 1].speech }
        : null,
      step: queue[index]
        ? { action: queue[index].name, label: label(queue[index].name, queue[index].params), speech: queue[index].speech }
        : null,
    })
  }

  /**
   * 快进跳到**尚未执行过**的第 n 步（n > qIndex）。
   *
   * ★★ 2026-12-05（用户："跳到第 7 步（对比页）只回状态、不换页"）：
   *
   *   向前跳时 `snapshots[n]` 还不存在 —— 那一步之前根本没执行过，快照里也就没有
   *   "它该在哪个页面"。若只把 qIndex 改成 n，之后在**当前页**执行第 n 步，
   *   中间那几步的副作用（`openCompareView` 换页、`loadCrystal` 换晶体）全被跳过：
   *   典型症状正是"第 7 步的逐侧动作落到了查看页上"。
   *
   *   ⇒ 向前跳 = **照常执行途经的步骤**（与 `runQueue` 的快进段同一口径：存快照、
   *     发 step 事件但不停留），到 n 之前停住，让 n 成为"下一步要执行的那一步"。
   *     换页由 `applyStep` 的宿主就绪判定完成（`openCompareView` 会导航并等页面挂上），
   *     因此跨页同样安全。到达后 `qIndex === n` 且画面 = 第 n 步执行前的状态。
   *
   *   ★ 失败必须**回滚**：中途某步执行失败（或导航没就绪）时，画面可能已经换了页/
   *     改了一半。这里用跳转前抓的 `fromSnap` 走"导航回去 + restore"，并把 qIndex
   *     复位；回滚不成功也要如实报告，不能假装 index 还在原处。
   *   ★ 返回 Promise：途经步骤的执行本来就是异步的，工具层（registry.execute）会 await。
   */
  function fastForwardJump(n) {
    const startIndex = qIndex
    const gen = generation
    let fromSnap = null
    try { if (typeof capture === 'function') fromSnap = capture() } catch (e) { fromSnap = null }
    prevBusy = true
    return (async () => {
      try {
        for (let k = startIndex; k < n; k++) {
          if (gen !== generation) return { ok: false, error: t('agent.sb.prevStale') }
          const st = queue[k]
          const v = vocabulary[st.name] || {}
          // 与 runQueue 的快进段同口径：执行前存快照（否则之后从快进点往回退会退错）
          if (typeof capture === 'function') snapshots[k] = capture()
          emitProgress({
            phase: 'step', index: k + 1, total: queue.length, action: st.name,
            label: label(st.name, st.params), speech: st.speech, actions: st.actions,
            concept: v.concept, ok: true, manual, fast: true,
          })
          let r = null
          try {
            r = await applyStep(st.name, st.params, Object.assign({}, st, { isDead: () => gen !== generation }))
          } catch (e) {
            r = { ok: false, error: (e && e.message) || String(e) }
          }
          if (gen !== generation) return { ok: false, error: t('agent.sb.prevStale') }
          if (!(r && r.ok)) {
            const err = (r && r.error) || t('agent.sb.execFailed')
            const rolled = await rollbackJump(fromSnap, startIndex)
            return {
              ok: false,
              error: rolled
                ? t('agent.sb.jumpStepFailed', { n, step: k + 1, error: err })
                : t('agent.sb.jumpRollbackFailed', { n, step: k + 1, error: err }),
            }
          }
          qIndex = k + 1
        }
        // 到达目标：停在第 n 步执行之前；若演示已停，则重新起一个循环并先 park 在闸门上
        if (!playing) {
          playing = true
          runQueue(generation, true, true)
        }
        emitJump(n)
        return { ok: true, index: n, total: queue.length }
      } finally {
        prevBusy = false
      }
    })()
  }

  /**
   * 把画面尽力恢复到"跳转前"（向前跳失败时用）。
   * @returns {Promise<boolean>} 状态是否真的回去了（路由回不去也算失败）
   */
  async function rollbackJump(fromSnap, startIndex) {
    let stateOk = true
    try {
      if (fromSnap && fromSnap.route && routeDiffers(fromSnap)) {
        if (typeof navigate !== 'function') {
          stateOk = false
        } else {
          let navOk = false
          try { navOk = await navigate(fromSnap.route) } catch (e) { navOk = false }
          if (!navOk) stateOk = false
        }
      }
      if (stateOk && fromSnap && typeof restore === 'function') {
        try { stateOk = !!restore(fromSnap) } catch (e) { stateOk = false }
      }
    } finally {
      // ★ 即使画面回不去，index 也必须回到跳转前 —— 否则"下一步"会从半途继续
      qIndex = startIndex
      emitJump(startIndex)
    }
    return stateOk
  }

  /**
   * 跳回队列中的第 i 步（手动、且当前没在跑时才允许）。
   *
   * ★★ 2026-12-05（用户："reviseDemo 的 jump 跨页时把单视图状态套到对比页"）：
   *   原实现只 `restore(snapshots[n])`，**从不换页**。跨页跳转（查看页 ↔ 对比页）时
   *   快照里的 route 与当前页面不同，restore 却把那份状态落到当前页上，对照关系当场丢失
   *   —— 与「上一步」修好之前是同一个根因。
   *   ⇒ 向后跳 / 目标已有快照：与 `prev()` **共用同一套机制**：
   *     先 `navigate(targetRoute)` 等页面就绪，再 restore；失败就导航回原处并如实报错，
   *     **不改 index**。同页时保持同步返回（既有协议不变）。
   *   ⇒ 向前跳到尚未执行过的步骤：没有目标快照，改走 `fastForwardJump`（见那里）。
   *
   * @returns {Object|Promise<Object>} 同页/同步路径返回对象；跨页或快进返回 Promise
   */
  function jumpTo(i) {
    const n = Number(i)
    if (prevBusy) return { ok: false, error: t('agent.sb.prevBusy') }
    if (!queue.length) return { ok: false, error: t('agent.sb.noJump') }
    if (!manual) return { ok: false, error: t('agent.sb.jumpAuto') }
    if (playing && !atGate) return { ok: false, error: t('agent.sb.jumpPlaying') }
    if (!Number.isInteger(n) || n < 0 || n >= queue.length) return { ok: false, error: t('agent.sb.stepRange') }
    selfFinished = false                // 学生跳到某一步 ⇒ 不再"自动续写"

    /** 提交到目标步：改 index、必要时起循环 park 在闸门上、发事件 */
    const commit = () => {
      if (!manual) manual = true
      qIndex = n
      if (!playing) {
        playing = true
        runQueue(generation, true, true)   // 先停在闸门上，与 prev() 同理
      }
      emitJump(n)
      return { ok: true, index: n, total: queue.length }
    }

    // 已经在目标步：只确保停在闸门上，画面/index 都不动
    if (n === qIndex) {
      if (!playing) {
        playing = true
        runQueue(generation, true, true)
      }
      emitJump(n)
      return { ok: true, index: n, total: queue.length }
    }

    const snap = snapshots[n]
    if (snap) {
      if (!routeDiffers(snap)) {
        // 同页：保持同步返回（既有调用方/测试都按同步返回值使用）
        const restored = typeof restore === 'function' ? !!restore(snap) : true
        if (!restored) return { ok: false, error: t('agent.sb.prevRestoreFailed') }
        return commit()
      }
      // 跨页：先导航、等就绪、再 restore；失败不改 index（与 prev 同一条路径）
      if (typeof navigate !== 'function'
        || (typeof canNavigate === 'function' && !canNavigate(snap.route))) {
        trace({
          k: 'jumpReject', target: n, reason: 'route', snapRoute: snap.route || '',
          curRoute: currentRoute(), hasNav: typeof navigate === 'function',
        })
        return { ok: false, error: t('agent.sb.jumpRoute') }
      }
      prevBusy = true
      const gen = generation
      const startIndex = qIndex
      const fromRoute = currentRoute()
      return (async () => {
        try {
          let navOk = false
          try { navOk = await navigate(snap.route) } catch (e) { navOk = false }
          if (!navOk) {
            // 目标页没就绪：尽量把页面换回原处，再如实报错（index 一步都不动）
            if (fromRoute) { try { await navigate(fromRoute) } catch (e) { /* 忽略 */ } }
            return { ok: false, error: t('agent.sb.jumpRoute') }
          }
          // 导航期间可能被 stop / 新演示 / 其他节奏操作改写：这份快照已作废
          if (gen !== generation || !queue.length || qIndex !== startIndex) {
            return { ok: false, error: t('agent.sb.prevStale') }
          }
          const restored = typeof restore === 'function' ? !!restore(snap) : true
          if (!restored) {
            if (fromRoute) { try { await navigate(fromRoute) } catch (e) { /* 回不去也只能如实报错 */ } }
            return { ok: false, error: t('agent.sb.prevRestoreFailed') }
          }
          return commit()
        } finally {
          prevBusy = false
        }
      })()
    }

    // 目标步没有快照：向后跳（本应存在快照）说明快照链缺失；向前跳则快进过去
    if (n < qIndex) {
      trace({ k: 'jumpReject', target: n, reason: 'noSnapshot', qIndex, snapCount: snapshots.length })
      return { ok: false, error: t('agent.sb.jumpNoSnapshot') }
    }
    return fastForwardJump(n)
  }

  /**
   * 整改**某一条**演示：替换某步 / 在某步后插入 / 删除某步 / 跳回某步。
   *
   * ★ 学生说"刚才那个演示第 3 步不对、换个说法"时用它——**不要**用 applySceneActions
   *   把整条重发一遍：重发会开一条**新**演示，学生已经看过、确认过的其他步骤全部丢掉。
   *
   * ★ 分两条路径（这不是重复实现，是两种教学场景）：
   *   · **就地改**（正在播、同一条、且改的是尚未播到的步骤）：改队列并回写记录，
   *     学生不必重看已经看过的步骤，也保住了「上一步」的快照链；
   *   · **整份重载**（演示已播完 / 要改已看过的步骤 / 改别的演示）：从记录取完整
   *     清单改一处，重新装载并**快进到被改那一步停下**——其余步骤一个不少，
   *     学生又正好能看到"改成了什么样"。**已播完的演示同样可改**，这是最常见的情形。
   *
   * @param {string|number} id  演示号（省略 → 改当前这条）
   * @param {string} op         'replace' | 'insert' | 'remove' | 'jump'
   * @param {number} index      步号（0 起）
   * @param {Object} [step]     op=replace/insert 时的新步骤 { action, params, speech }
   */
  function reviseDemo(id, op, index, step) {
    const rec = (id != null && id !== '')
      ? demos.get(String(id))
      : (curDemoId ? demos.get(curDemoId) : latestDemo())
    if (!rec) {
      return { ok: false, error: t('agent.sb.noDemo', { ids: [...demos.keys()].join(', ') || t('agent.sb.none') }) }
    }
    const i = Number(index)
    if (!Number.isInteger(i) || i < 0) return { ok: false, error: t('agent.sb.indexInvalid') }
    if (op !== 'insert' && i >= rec.steps.length) {
      return { ok: false, error: t('agent.sb.stepRangeDemo', { n: rec.steps.length }) }
    }
    /**
     * `step` 允许两种形状：单动作 `{action, params, speech}` 与**组合步**
     * `{actions:[…], speech}`（applySceneActions 支持一步多动作，整改当然也要支持）。
     * ★ 2026-12-02 实测：模型整改时给的是组合步，被 `!step.action` 这条判据拒了两次，
     *   学生那句"把这一步改一下"于是石沉大海——判据只看单一形状，是这里的老毛病。
     */
    const stepOk = !!step && (!!step.action || (Array.isArray(step.actions) && step.actions.length > 0))
    if ((op === 'replace' || op === 'insert') && !stepOk) {
      return { ok: false, error: t('agent.sb.needAction', { op }) }
    }
    if (op === 'jump') {
      if (!playing || rec.id !== curDemoId) return { ok: false, error: t('agent.sb.jumpOnlyLive') }
      const r = jumpTo(i)
      const finish = (x) => Object.assign(x, { demoId: rec.id, mode: 'inplace' })
      /**
       * ★★ 2026-12-05：jump 现在可能返回 Promise（跨页要先导航等页面挂上；
       *   向前跳要快进途经步骤）。工具层 `registry.execute` 会 await handler，
       *   所以这里只把 Promise 原样透传；同页路径仍是同步对象，不改变既有协议。
       */
      return (r && typeof r.then === 'function') ? r.then(finish) : finish(r)
    }

    // ---- 就地改：正在播同一条，且改的是尚未播到的步骤 ----
    if (playing && rec.id === curDemoId && i >= qIndex) {
      if (op === 'replace') {
        if (i >= queue.length) return { ok: false, error: t('agent.sb.stepRange') }
        const it = toStep(step)
        if (it.err) return { ok: false, error: it.err }
        queue[i] = it
      } else if (op === 'insert') {
        const it = toStep(step)
        if (it.err) return { ok: false, error: it.err }
        queue.splice(i + 1, 0, it)
      } else if (op === 'remove') {
        if (queue.length <= 1) return { ok: false, error: t('agent.sb.cannotEmpty') }
        queue.splice(i, 1)
      }
      qTotal = queue.length
      syncRecordFromQueue(rec)
      // ★ 留痕：这条路径以前**没有任何 trace**，而它偏偏是最该记的那一条 ——
      //   `remove` 会让步数**变小**，正是本文件头部注释描述的那个症状：
      //   "队列被清空 / 替换时，界面上只表现为**步数突然变小**…… 而'是谁把它清的'
      //    在事后完全看不出来"。别的改动队列的路径都留了痕，只有这里漏了。
      trace({ k: 'revise', mode: 'inplace', op, i, q: queue.length, from: 'reviseDemo' })
      emitProgress({ phase: 'revised', mode: 'inplace', demoId: rec.id, index: i, total: queue.length })
      return { ok: true, op, demoId: rec.id, index: i, mode: 'inplace', total: queue.length, steps: queueInfo() }
    }

    // ---- 整份重载 ----
    const steps = rec.steps.map((s) => Object.assign({}, s))
    let target = i
    if (op === 'replace') {
      steps[i] = Object.assign({}, steps[i], step)
    } else if (op === 'insert') {
      steps.splice(i + 1, 0, Object.assign({}, step))
      target = i + 1
    } else if (op === 'remove') {
      if (steps.length <= 1) return { ok: false, error: t('agent.sb.cannotEmpty') }
      steps.splice(i, 1)
      target = Math.min(i, steps.length - 1)
    } else {
      return { ok: false, error: t('agent.sb.unknownOp', { op }) }
    }
    const r = loadDemo(steps, { demoId: rec.id, origin: rec.origin, reason: 'revise', fastForwardTo: target, module: rec.module || null })
    if (!r.ok) return r
    return {
      ok: true, op, demoId: rec.id, index: i, mode: 'reload',
      resumedAt: r.fastForwardTo, total: r.total, steps: queueInfo(),
    }
  }

  /**
   * 从对话历史**幂等重建**演示记录。
   *
   * ★ 为什么需要：刷新之后 `demos` 是空的，于是「↻ 重播这个演示」与「引用」全部失效。
   *   而对话历史里本来就存着每次 applySceneActions 的动作数组、以及回执里的
   *   `demoId`——那就是重建所需的全部信息，**不需要额外持久化**。
   *
   * ★ 幂等 + 保留 live：面板每次渲染路径都会调它，逐条累积必然重复，故**整体重建**；
   *   但本次会话内产生的记录（live）必须保留——历史是"模型说过什么"，
   *   不是"演示现在是什么"，后者归 live 记录。
   *
   * @param {Array} list [{ demoId, actions, origin, label, mode, ts }]
   * @returns {number} 重建后的记录条数
   */
  function syncDemosFromHistory(list) {
    const live = new Map([...demos.entries()].filter(([, r]) => r.live))
    trace({ k: 'syncDemos', history: (list || []).length, liveBefore: live.size, curDemoId })
    demos.clear()
    for (const [k, v] of live) demos.set(k, v)
    for (const item of (list || [])) {
      const id = item && item.demoId != null ? String(item.demoId) : null
      if (!id || demos.has(id)) continue
      const steps = []
      for (const a of (item.actions || [])) {
        const it = toStep(a)
        if (it.err) continue
        steps.push(it)
      }
      if (!steps.length) {
        /**
         * ★★ 2026-10-15：**不要**在这里丢弃（原来就是这一行让"恢复会话后演示失效"）。
         *   走到这里有两种可能：
         *     ① 该条**确实没有有效动作**（数据本身如此）——重试也没用；
         *     ② **词汇表还没就绪**（刷新后的启动顺序：先重画对话、后注册模块词汇表）
         *        —— 这是绝大多数情况，重试一次就能建起来。
         *   两种从数据上分不出来，所以一律挂起，由 `flushPendingDemos()` 在
         *   `setVocabulary()` 之后重试；真没动作的那条重试后仍为空，就地丢弃。
         */
        if (Array.isArray(item.actions) && item.actions.length) pendingDemoSync.set(id, item)
        continue
      }
      demos.set(id, {
        id,
        origin: item.origin || 'agent',
        label: item.label || '',
        live: false,                      // 从历史重建的，不是本次会话产生的
        ts: item.ts || Date.now(),
        mode: item.mode || 'manual',
        steps,
      })
    }
    // ★ 编号水位必须跟上：否则下一条新演示会撞上刚重建出来的号，
    //   而撞号的表现是"新步骤被追加进旧记录"（orbit 实测过 8 步变 16 步）。
    for (const k of demos.keys()) {
      const n = parseInt(String(k).replace(/^d/, ''), 10)
      if (Number.isFinite(n) && n > demoSeq) demoSeq = n
    }
    return demos.size
  }

  /** 取某条演示记录（含完整步骤，供回放/修订） */
  function getDemo(id) {
    return demos.get(String(id)) || null
  }

  /**
   * 补建"当时词汇表没就绪、因而没建起来"的演示记录。
   *
   * ★★ 2026-10-15（用户："恢复会话后，之前的演示会失效，无法收藏和重播"）：
   *   由 `setVocabulary()` 在模块挂载后调用（也可能由面板在渲染后调用，幂等）。
   *
   *   为什么必须补：刷新后的启动顺序是
   *     `main.js 恢复对话 → panel.renderPath() → syncDemosFromPath()`（此刻 vocabulary 还是空的）
   *     …… 之后才轮到"路由挂载模块 → app.setActiveModule → storyboard.setVocabulary()"。
   *   于是重建动作全部校验失败、记录建不出来，而界面上的「↻ 重播这个演示」「☆ 收藏」
   *   早已按对话历史画好 ⇒ 学生一点就是"演示已失效"（收藏）或空播（重播 total=0）。
   *   实测：同一份输入，启动时 `syncDemosFromHistory` 返回 0、手动再调返回 1。
   *
   * @returns {number} 本次补建成功的条数（0 表示没事可做）
   */
  function flushPendingDemos() {
    if (!pendingDemoSync.size) return 0
    const items = [...pendingDemoSync.values()]
    let built = 0
    for (const item of items) {
      const id = String(item.demoId)
      const steps = []
      for (const a of (item.actions || [])) {
        const it = toStep(a)
        if (it.err) continue
        steps.push(it)
      }
      if (!steps.length) continue          // 补建后仍为空 ⇒ 数据本身没有有效动作，丢掉
      demos.set(id, {
        id,
        origin: item.origin || 'agent',
        label: item.label || '',
        live: false,
        ts: item.ts || Date.now(),
        mode: item.mode || 'manual',
        steps,
      })
      pendingDemoSync.delete(id)
      built++
    }
    // 编号水位同步（同 syncDemosFromHistory 的理由：撞号会把新步骤追加进旧记录）
    for (const k of demos.keys()) {
      const n = parseInt(String(k).replace(/^d/, ''), 10)
      if (Number.isFinite(n) && n > demoSeq) demoSeq = n
    }
    if (built) trace({ k: 'flushPendingDemos', built, rest: pendingDemoSync.size })
    return built
  }

  /**
   * 当前队列/记录**属于哪个模块**（没有队列时为 null）。
   *
   * ★ 2026-10-08：切模块时用它判断"要不要中止在播的演示"。
   *   只在**真的换到另一个模块**时中止：把页面叫回来（宿主为播放动作而导航）
   *   会再次触发 setActiveModule(同一模块)，若无条件 stop() 会把正要播的队列清空，
   *   表现为"只播了第一步，其余没了"，且界面上没有任何提示。
   */
  function currentModule() {
    if (queue.length && queue[0] && queue[0].module) return queue[0].module
    const rec = curDemoId ? demos.get(curDemoId) : null
    return (rec && rec.module) || null
  }

  /** 列出全部演示记录（最近的在前） */
  function listRecords() {
    return [...demos.values()]
      .sort((a, b) => b.ts - a.ts)
      .map((r) => ({
        id: r.id, title: r.label || '', label: r.label || '', origin: r.origin,
        // ★ 带上模块归属：模型/面板据此知道这条演示属于哪个板块（跨板块回放要切回去）
        module: r.module || null,
        live: !!r.live, mode: r.mode, steps: r.steps.length, ts: r.ts,
      }))
  }

  /**
   * 更换动作词汇表（切模块时调用）。
   * ★ 顺带 stop()：正在播的分镜属于上一个模块，跨模块继续播没有意义，
   *   而且词汇表一换，queue 里那些动作名的 animated/concept 就查不到了。
   *
   * ★★ 2026-10-08：**但"同一个模块再设一次"不能停**。
   *   宿主为了播放动作会把模块页面叫回来（ensureModuleReady），路由挂载会再调
   *   setActiveModule(同一模块) → 再调本函数。无条件 stop() 会把**正要播的那条队列**
   *   清空（generation 也推进），表现是"只执行了第一步、其余消失"，且界面上看不出原因。
   *   判据与 setActiveModule 那边共用 `currentModule()`：真的换板块才停。
   *
   * @param {Object} v          新词汇表
   * @param {string} [moduleId] 这份词汇表属于哪个模块（缺省时保持旧行为：无条件停）
   */
  function setVocabulary(v, moduleId) {
    const from = currentModule()
    const target = moduleId || null
    // 缺少模块归属信息时按旧行为停（宁可保守），只有"明确是同一个模块"才留队列
    const stopped = !(target && from && target === from)
    trace({ k: 'setVocab', target, from, stopped, q: queue.length, playing })
    if (stopped) stop('setVocabulary')
    vocabulary = v || {}
    /**
     * ★★ 2026-10-15（用户："恢复会话后，之前的演示会失效，无法收藏和重播"）：
     *   词汇表此刻才就绪 —— 而"恢复对话"发生在它**之前**（见 flushPendingDemos 的说明），
     *   那时重建出来的记录因校验不过而被挂起。这里补一次，学生就能重播/收藏了。
     *   ★ 放在最后（vocabulary 已赋值），且是幂等的：没有挂起项时零开销。
     */
    flushPendingDemos()
    return vocabulary
  }

  /**
   * 「回到演示前」：把视图还原到**这一轮演示开始之前**的样子。
   *
   * ★ 与「上一步」的区别：
   *   `prev()` 是**逐步**退（一次退一格，且退不到队列之外的状态）；
   *   本函数是**一键**退回起点，而且演示被 `stop()` 掉之后依然可用
   *   ——那正是最需要它的时刻（学生中途不想看了，但画面已经被改过）。
   *
   * @returns {{ok:boolean, error?:string}}
   */
  function restoreBefore() {
    if (beforeSnap == null) return { ok: false, error: t('agent.sb.noBefore') }
    if (typeof restore !== 'function') return { ok: false, error: t('agent.sb.restoreUnsupported') }
    let done = false
    try {
      done = restore(beforeSnap)
    } catch (e) {
      return { ok: false, error: t('agent.sb.restoreFailed', { msg: (e && e.message) || e }) }
    }
    return done ? { ok: true } : { ok: false, error: t('agent.sb.restoreNoEffect') }
  }

  /**
   * 取"演示前"的快照。面板用它做两件事：
   *   ① 判断要不要显示「↩ 回到演示前」按钮（`canRestoreBefore` 已够，但取到 route
   *      才能在恢复前**先跳回演示前所在的页面**——演示可能跳去了对比页）；
   *   ② 读出 `route` 做那个跳转。
   */
  function beforeSnapshot() { return beforeSnap }

  /**
   * 新的一轮用户提问开始 → 把上一轮的演示**收尾**，本轮的动作另起一条。
   *
   * ★★ 2026-12-02（实测：连问 10 个问题，同一条 `d1` 从 4 步涨到 24 步，
   *   演示条的"共 N 步"越问越长）：
   *
   *   原先 `noteSteps` 只要 `curDemoId` 还在，就把新批次**追加**到同一条记录上。
   *   那条规则的服务对象是"同一轮里模型分几次下发"——一次 applySceneActions 塞不下
   *   全部步骤时，不该被拆成两条演示。但它没有"轮次"的概念：学生换了问题、上一段
   *   演示还没点过「下一步」，新动作仍然接在旧记录后面 ⇒ 两条互不相干的演示被缝成一条，
   *   步号、收藏、引用全都指向那条越来越长的记录。
   *
   *   ⇒ 由**面板**在每个用户回合开始时调一次（面板是"一个回合"的定义者）：
   *     收掉未播完的队列与当前记录（记录本身留在 demos 里，仍可回放/收藏/引用），
   *     于是本轮第一批动作自然开出新的 demoId；同一轮内的后续批次照旧合并。
   *
   *   ★ 用 stop() 而不是只手写 `curDemoId = null`：队列里没播完的步骤也必须丢掉，
   *     否则它们会和新步骤混在同一个队列里，学生点「下一步」看到的仍是上一题的演示。
   *   ★ 正在自动连播时也照做：学生已经在问下一个问题了，把画面继续推向上一段演示
   *     反而是干扰（且与新演示的画面冲突）。
   */
  function beginTurn() {
    /**
     * ★ 只在**真有东西要收**时调 stop()：`curDemoId` 只是个"记录还开着"的标记，
     *   它常常指向上一条**已经播完**的演示。若仅因为它就 stop()，每一轮都会多出一条
     *   「已停止（本次循环剩余动作已丢弃）」的提示条 —— 学生什么都没做，却总被告知
     *   "已停止"（实测：连问四句话，四轮都冒这条）。
     */
    if (queue.length || playing) stop('newTurn')
    curDemoId = null
  }

  return {
    onProgress, emitProgress, setVocabulary,
    applySequence, stop, beginTurn, next, prev, autoPlay, replay, state,
    // ★ 当前队列/记录属于哪个模块（切模块时判断"要不要中止"，见 currentModule 的说明）
    currentModule,
    // 演示的"可寻址"三件套：整改 / 从历史重建 / 节奏切换
    setManual, reviseDemo, syncDemosFromHistory,
    // 队列可寻址：面板与修订用
    queueInfo, getStep, jumpTo, loadDemo, registerDemo, latestDemoId,    getDemo, listRecords,
    // ★ 补建"词汇表未就绪时挂起"的历史演示（setVocabulary 会自动调；面板重画后也可显式调，幂等）
    flushPendingDemos,
    // "回到演示前"：一键还原到这一轮演示开始之前的视图与视角
    restoreBefore, beforeSnapshot,
    // 供面板/调试读取
    get queue() { return queue.slice() },
    get manual() { return manual },
    // 队列变化的账本（见 trace 的说明）：诊断"这次演示为什么只剩 N 步"
    trace: () => traceBuf.slice(),
    clearTrace: () => { traceBuf = [] },
  }
}

export default createStoryboard
