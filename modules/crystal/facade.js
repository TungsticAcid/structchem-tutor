/**
 * facade.js — 晶体模块的智能体门面（模块契约的实现）
 *
 * 契约见 packages/module-contract/index.js（原在 agent-core/contract/，2026-09-30 提为独立包
 * —— 契约是模块与中枢共同依赖的第三方，放在中枢里会让"模块依赖中枢"不可回避）。
 * crystal 原先完全没有这一层
 * ——它的页面直接调 `viewer.setProps()`，智能体无从驱动。本文件把「能读什么状态、
 * 能被人怎样驱动」显式化。
 *
 * ★ 三条设计决定（都不是随手写的）：
 *
 *   1. **不 import 视图实现**，通过参数接收 `view`。因此本文件可以在 Node 里用桩测试，
 *      也不会把 three.js/DOM 拖进纯逻辑的测试环境。
 *
 *   2. **状态读视图的真实值，不维护副本**。crystal 页面上的图层控件也在改同一批属性，
 *      门面若自己存一份副本，它与实际画面就会漂移——而漂移的表现是"智能体以为
 *      某图层开着、其实被用户关了"，这类错误极难发现。故用 `view.getProps()` 现读。
 *
 *   3. **onAction 走 DOM 自定义事件，不用 `view._events`**。后者是**单槽位**
 *      （`this._events[name]` 一个名字只存一个回调），后注册者会静默顶掉先注册者——
 *      契约里专门警告过这件事。DOM 事件天然支持多订阅，且返回取消函数。
 */
import { t, tr, trDeep } from './i18n-live.js'
import { VOCAB, LAYER_PROPS, LAYER_LABELS, LAYER_NOTES, VIEW_DIRECTIONS, CELL_MODES, APPEARANCE_RANGES, validate as validateAction, listActions } from './actions.js'
import { crystalCaps } from './capabilities.js'
// 演示脚本是**模块自己的内容**（"NaCl 六步演示"、"以 Cu 型看空隙"…）。
// 播放能力（分镜队列）在中枢，二者分得很干净——见契约的 demos 字段说明。
import { DEMO_SCRIPTS, demoById, demoManifest } from './demo/scripts.js'
// ★ 演示对账用的可见状态语义（与 quiz/preset-view.js 共用同一套状态原语）
import { createSceneSemantics } from './scene-state.js'

/**
 * 该动作是否打开了"练习中不该打开"的图层；是则返回那个图层的友好名。
 *
 * ★ 只认**打开**（`true` / 省略 visible）——关闭图层不泄露任何东西，
 *   反而是把画面复位到中性题境所必需的（见 quiz/preset-view.js 的 buildQuestionView）。
 */
function bannedLayerHit(name, p, banned) {
  if (name === 'setLayer') {
    return (p.visible !== false && banned.has(p.layer)) ? p.layer : null
  }
  if (name === 'setLayers') {
    for (const [k, v] of Object.entries(p.layers || {})) {
      if (v && banned.has(k)) return k
    }
  }
  return null
}

/**
 * 创建晶体模块门面。
 *
 * @param {Object}   opts
 * @param {Object}   opts.view      ViewerCanvas 实例（或同接口的替身）：
 *                                  必需 setProps / getProps / setView / resetView / getViewState / getContainer
 * @param {Array}    [opts.catalog] 晶体索引（crystalIndex），用于校验 id 与取元信息
 * @param {Function} [opts.loadData] (crystalId) => 晶体数据对象（可选）。
 *                                  给了它，快照里会带上元素清单与原子数
 */
export function createCrystalFacade(opts = {}) {
  const view = opts.view
  if (!view) throw new Error('createCrystalFacade 需要 opts.view')
  for (const m of ['setProps', 'getProps', 'setView', 'resetView', 'getViewState']) {
    if (typeof view[m] !== 'function') throw new Error(t('crystal.t.facade.1', { p1: (m) }))
  }
  const catalog = opts.catalog || []
  const byId = new Map(catalog.map((c) => [c.id, c]))
  const crystalIds = new Set(byId.keys())
  const loadData = typeof opts.loadData === 'function' ? opts.loadData : null

  // ---- 事件订阅：数组而非单槽位（见文件头第 3 条）----
  const subscribers = new Set()
  let domBound = false
  function bindDom() {
    if (domBound) return
    const host = view.getContainer && view.getContainer()
    if (!host || typeof host.addEventListener !== 'function') return
    domBound = true
    // 视图自身派发的自定义事件（viewstatechange / loaded / resetview / atomTap …）
    for (const name of ['viewstatechange', 'loaded', 'resetview', 'atomTap', 'voidTap', 'latticePointTap']) {
      host.addEventListener(name, (e) => {
        emit({ type: name, detail: e && e.detail })
      })
    }
  }
  function emit(evt) {
    for (const cb of [...subscribers]) {
      try { cb(evt) } catch (e) { /* 单个订阅者异常不应影响视图 */ }
    }
  }

  /** 只读状态快照。★ 现读视图，不缓存 */
  function getSnapshot() {
    const props = view.getProps ? view.getProps() : {}
    const viewState = view.getViewState ? view.getViewState() : null
    const id = props.crystalId || ''
    const meta = byId.get(id) || null

    // 只列出**开着的**图层，让快照更短；但把空隙总开关单独标明，
    // 因为关掉它会让 octahedral/tetrahedral 都不可见（易被误读成"空隙没有"）
    const layers = {}
    for (const [friendly, prop] of Object.entries(LAYER_PROPS)) {
      if (props[prop]) layers[friendly] = true
    }
    const hiddenElements = Object.entries(props.atomVisibility || {})
      .filter(([, v]) => v === false).map(([k]) => k)

    const snap = {
      module: 'crystal',
      crystal: meta
        ? { id, name: meta.name, formula: meta.formula, crystalSystem: meta.crystalSystem, systemName: meta.systemName, subtitle: meta.subtitle }
        : (id ? { id } : null),
      layersOn: Object.keys(layers),
      // 空隙总开关关着时，上面两项即使为真也不可见——单列出来以免误读
      intersticesMasterOn: !!props.showInterstices,
      // ★ 透明度必须在快照里：否则"回到演示前"/重播无法恢复它，模型也看不到
      //   它被调到了 90%（用户报：演示后一直几乎看不见，重播也回不来）。
      opacity: props.opacity,
      /**
       * ★★ 2026-10-12（用户："CaF2 没空隙图层，不用在看 CaF₂ 时提醒"）：
       *   这是"**这块晶体有没有空隙层**"——**能力**；上面那条是"总开关开没开"——**状态**。
       *   两者常被混为一谈，但用途完全不同：主动提示必须看**能力**，
       *   否则会在 CaF₂ / NaCl 这类非最密堆积上一遍遍建议"打开空隙图层"（打开了也什么都没有）。
       *   ★ 值来自页面算好的 `showIntersticeControl`（只有教学用的最密堆积 fcc/hcp 为真），
       *     放在快照里而不是让规则去硬编晶体 id 白名单 —— 数据改了规则不用改。
       */
      intersticesAvailable: !!props.showIntersticeControl,
      atomScale: props.atomScale,
      stickRadius: props.stickRadius,
      cellDisplayMode: props.cellDisplayMode,
      cellDisplayModeNote: props.cellDisplayMode === 'primitive' ? tr('当前显示原胞（最小重复单元）') : tr('当前显示惯用晶胞（教材上画的那个）'),
      /**
       * ★★ 2026-12-05：模型类型（球棍 / CPK）也要进快照。
       *   开新演示前的基线会把它重置为初始值；若快照没有它，「回到演示前」就只能
       *   恢复图层而留下一个"模型被换过"的画面（实测：右侧 Cu 从球棍变成 CPK 后回不去）。
       */
      modelType: props.modelType || '',
      hiddenElements,
      /**
       * ★★ 2026-12-05：高亮此前**没进快照**，于是「上一步」退到"高亮之前/之后"时
       *   画面上的高亮不会跟着变（实测：从演示完成退回第 8 步，该步的 Na 高亮回不来）。
       *   `null`/空数组都表示"没有高亮"，还原时按快照值显式回设。
       */
      highlightElements: (props.highlightElements && props.highlightElements.length)
        ? [...props.highlightElements] : null,
      view: viewState
        ? { theta: round(viewState.theta), phi: round(viewState.phi), radius: round(viewState.radius) }
        : null,
      /**
       * ★ 任意角度 / 自动旋转（2026-12）：`view` 里的 theta/phi 是**相机轨道角**，
       *   容易与"晶体转了多少度"混淆。这里单列 `rotation`（晶体自身旋转）与
       *   `autoRotate`，模型/「回到演示前」都能直接读，不必从四元数反算。
       *   对比页逐侧状态仍走 `compareSides`（每侧各有 rotation / autoRotate）。
       */
      rotation: viewState && typeof viewState.thetaDeg === 'number'
        ? { thetaDeg: round(viewState.thetaDeg), phiDeg: round(viewState.phiDeg) }
        : null,
      autoRotate: !!(viewState && viewState.autoRotate),
      autoRotateSpeed: viewState && typeof viewState.autoRotateSpeed === 'number'
        ? viewState.autoRotateSpeed : null,
      // ★ 完整视角状态（含 crystalQuat / panOffset / frustumSize）：上面的 `view` 是
      //   给人看/给模型读的**简化版**（只要角度与距离）；而"回到演示前"要**精确回设**，
      //   少一项都会留下"半新半旧"的相机状态。两者并存：简化版供感知，完整版供还原。
      viewState: viewState || null,
      /**
       * ★★ 2026-11-27（用户："对比模式下点「回到演示前」提示恢复未生效"）：
       *   对比页是**两块晶体**：右侧是谁、右侧开着哪些图层，原先完全不在快照里 ——
       *   于是还原时既不知道该还原到哪一对，也只能把两侧都按左侧回设（对照关系丢了）。
       *   有 `props.sides` 时原样带出（页面自己算好的逐侧状态），由 restoreState 逐侧回设。
       */
      compareSides: props.sides || null,
      crystalB: props.crystalIdB || null,
    }
    if (loadData && id) {
      try {
        const d = loadData(id)
        if (d) {
          snap.atoms = (d.atoms || []).map((g) => ({
            element: g.element, count: (g.positions || []).length,
          }))
          snap.formula = d.formula
        }
      } catch (e) { /* 取不到数据不致命，快照少两项而已 */ }
    }
    return snap
  }

  /**
   * 应用动作。每个动作先校验（参数错则拒绝并说明原因），再落到视图。
   * 返回形状与 core/storyboard 的 applyStep 约定一致。
   */
  function applyActions(actions, o = {}) {
    const list = Array.isArray(actions) ? actions : [{ action: actions && actions.action, params: actions && actions.params }]
    const applied = []
    const failed = []
    // ★ 练习守卫：未作答的题目里，"揭示答案"要打开哪些图层（空集 ⇒ 不限制）。
    //   每次调用算一次即可——它只依赖本地题库状态。
    // ★ `o.bypassGuard` 供**还原**路径使用（"回到演示前"）：那是在恢复**用户自己的**
    //   状态（快照里本就是他调好的图层），不是模型在泄题；若不放行，用户原本开着的
    //   图层会被守卫挡回去，恢复就成了"半新半旧"。调用方只有 app.js 的 restore。
    let banned = null
    if (!o.bypassGuard && typeof opts.practiceGuard === 'function') {
      try {
        const s = opts.practiceGuard()
        if (s && s.size) banned = s
      } catch (e) { banned = null }
    }
    // 当前晶体（loadCrystal 会改变它）。空隙能力必须按**目标晶体**判断，
    // 否则同一批「先 loadCrystal(fcc) 再 setLayers(octahedral)」会被误判成前一块。
    let currentId = (view.getProps && view.getProps().crystalId) || ''
    for (const a of list) {
      const name = a && a.action
      // ★ 一并告知"当前是哪个晶体"：openCompareView 要据此拒绝"与自己对比"
      const v = validateAction(name, (a && a.params) || {}, {
        crystalIds,
        currentCrystalId: currentId,
      })
      if (v.err) { failed.push({ action: name, error: v.err }); continue }

      /**
       * ★★ 2026-11-27（用户："某一步把原子透明度设成 90%，再也没改回去"）：
       *   透明度是**破坏性**外观：0.9 时原子只剩 10% 可见，后面的讲解全废。
       *   模型只能用到 0.5；要更透必须由学生自己在控制面板拖。还原路径
       *   （bypassGuard）不受限制——它恢复的是学生自己的历史状态。
       */
      if (!o.bypassGuard && name === 'setAppearance' && typeof v.params.opacity === 'number' && v.params.opacity > 0.5) {
        failed.push({
          action: name,
          error: t('crystal.t.facade.5', { p1: Math.round(v.params.opacity * 100) }),
        })
        continue
      }

      /**
       * ★★ 2026-11-27（用户：NaCl 演示里打开了八面体空隙，但 NaCl 不支持）：
       *   动作词汇表只知道"有 octahedral 这个图层"，不知道"当前晶体有没有这种数据"。
       *   空隙图层的数据只有最密堆积（fcc/hcp）这类结构才提供；NaCl 上打开只会是一片空白。
       *   ★ 但空白不等于"化学上没有空隙"：NaCl 的八面体空隙**不是空的**，Na⁺ 正好把它们
       *     填满了。这里按**当前/目标晶体的能力**拒绝，
       *   并把正确的教学替代方案写进错误里（对比 Cu 的八面体空隙）。
       */
      const voidLayer = requestedVoidLayer(name, v.params)
      if (voidLayer) {
        const meta = byId.get(currentId)
        const props = (view.getProps && view.getProps()) || {}
        /**
         * ★★ 2026-11-27（用户："对比 NaCl 与 Cu 讲空隙，结果 Cu 的八面体空隙没显示"）：
         *   空隙能力必须按**画面上的每一块晶体**判，而不是只看左侧：
         *   对比页左侧是 NaCl（没有空隙数据）、右侧是 Cu（有）——只看左边就会把
         *   "打开八面体空隙"整条拒掉，于是 Cu 侧永远看不到空隙。
         */
        const ids = [currentId, props.crystalIdB].filter(Boolean)
        const supported = loadData
          ? ids.some((cid) => {
            const d = loadData(cid)
            return !!(d && crystalCaps(cid, d).interstices)
          })
          : (typeof props.showIntersticeControl === 'boolean' ? props.showIntersticeControl : true)
        if (!supported) {
          failed.push({
            action: name,
            error: t('crystal.t.facade.4', {
              p1: tr((meta && meta.name) || currentId || '当前晶体'),
              p2: tr(LAYER_LABELS[voidLayer] || voidLayer),
            }) + t('crystal.t.facade.7'),
          })
          continue
        }
      }

      // ★ 练习中拒绝泄题动作。理由写清楚，好让模型知道**为什么**被拒、以及正确做法。
      if (banned) {
        const hit = bannedLayerHit(name, v.params, banned)
        if (hit) {
          failed.push({
            action: name,
            error: t('crystal.t.facade.2', { p1: (LAYER_LABELS[hit] || hit) })
              + '它正是这道题要考的内容，画面一开就等于把答案说出来了。请先让学生作答；作答之后可引导学生点「去看结构」，那时再看不受限。',
          })
          continue
        }
      }

      try {
        applyOne(name, v.params)
        if (name === 'loadCrystal') currentId = v.params.crystalId
        applied.push({ action: name, params: v.params })
      } catch (e) {
        failed.push({ action: name, error: (e && e.message) || String(e) })
      }
    }
    return { ok: failed.length === 0, applied, failed }
  }

  /**
   * 这次动作是否在**打开**空隙图层；返回图层名，未请求则 null。
   * 只拦"打开"：关闭一个本来就不存在的图层是无害的，不必报错。
   */
  function requestedVoidLayer(name, p) {
    const voidLayers = ['interstices', 'octahedral', 'tetrahedral']
    if (name === 'setLayer') {
      return p.visible !== false && voidLayers.includes(p.layer) ? p.layer : null
    }
    if (name === 'setLayers') {
      for (const k of voidLayers) if (p.layers && p.layers[k]) return k
    }
    return null
  }

  /** 干净教学基线：原子 + 晶胞线框 + 晶轴，其它辅助图层全关。 */
  function baseLayerPatch() {
    const patch = {}
    for (const prop of Object.values(LAYER_PROPS)) patch[prop] = false
    patch.showAtoms = true
    patch.showWireframe = true
    patch.showAxes = true
    return patch
  }

  /** 单个已校验动作 → 视图调用 */
  function applyOne(name, p) {
    switch (name) {
      case 'loadCrystal':
        /**
         * ★★ 2026-11-27（用户："当前是点阵型式图层，智能体演示一直保持这个状态"）：
         *   切晶体是"换一张干净的教学底图"，不能继承上一块晶体的空隙/点阵点/对称元素。
         *   同时把外观恢复默认（尤其 opacity=90% 会让后续讲解几乎看不见）。
         *   需要保留某个图层时，后续 setLayer(s) 再明确打开。
         */
        view.setProps(Object.assign(baseLayerPatch(), {
          crystalId: p.crystalId,
          atomScale: 1.0,
          stickRadius: 0.08,
          opacity: 0,
          cellDisplayMode: 'conventional',
          atomVisibility: {},
          highlightElements: null,
          equivalentIndex: 0,
        }))
        return
      case 'setLayer':
        view.setProps({ [LAYER_PROPS[p.layer]]: p.visible }, { side: p.side })
        return
      case 'setLayers': {
        const patch = {}
        for (const [friendly, visible] of Object.entries(p.layers)) patch[LAYER_PROPS[friendly]] = visible
        view.setProps(patch, { side: p.side })
        return
      }
      case 'resetLayers':
        view.setProps(baseLayerPatch(), { side: p.side })
        return
      case 'setView':
        view.setView(p.direction)
        return
      case 'resetView':
        view.resetView()
        return
      /**
       * ★ 任意角度 / 自动旋转：走**专用方法**而不是 setProps。
       *   它们改的是 `crystalRoot.quaternion`（视图内部状态），不是图层/外观属性；
       *   对比页要靠 `opts.side` 决定只转哪一侧（默认 both）。
       *   视图没实现时明确报错，而不是静默不动。
       */
      case 'setRotation':
        if (typeof view.setRotation !== 'function') {
          throw new Error('当前视图不支持任意角度旋转（缺 setRotation）')
        }
        view.setRotation({ theta: p.theta, phi: p.phi }, { side: p.side })
        return
      case 'setAutoRotate':
        if (typeof view.setAutoRotate !== 'function') {
          throw new Error('当前视图不支持自动旋转（缺 setAutoRotate）')
        }
        view.setAutoRotate(p.on, p.speed, { side: p.side })
        return
      case 'setCellDisplayMode':
        view.setProps({ cellDisplayMode: p.mode }, { side: p.side })
        return
      // "谁在顶点、谁在体心"——同一结构的等价画法，用来把要讲的那个离子放到体心
      case 'setEquivalentOrigin':
        /**
         * ★★ 2026-12-05（用户："图2/图3 的 Cu 是做了什么变换吗？我记得 Cu 默认是 Cu 在顶点"）：
         *   以前这里只下发 `{ equivalentIndex }`，**没带 side** ⇒ 对比页适配器把"改哪一侧"
         *   当成 both，于是给 NaCl 切原点时右侧 Cu 也收到一次平移，看起来像被移动/旋转过。
         *   side 是动作层的跨动作参数（默认 both，保持单视图兼容），这里原样转交：
         *   单视图 adapter 忽略它，对比页则据此**只作用于指定的一侧**。
         */
        view.setProps({ equivalentIndex: p.index }, { side: p.side })
        return
      case 'setAtomVisibility': {
        const cur = (view.getProps().atomVisibility) || {}
        view.setProps({ atomVisibility: Object.assign({}, cur, { [p.element]: p.visible }) }, { side: p.side })
        return
      }
      case 'setAppearance':
        /**
         * ★★ 2026-12-04（用户："演示跨到对比页后，后面两步 setAppearance 没执行"）：
         *   `p` 里除了外观字段，还有**跨动作的 side**（见 actions.validate 的归一化）。
         *   原先整包下发 `view.setProps(p)` ⇒ 对比页适配器把它当成未知视图属性而抛错
         *   （"对比页暂不支持动作参数 side"），两步 setAppearance 全部失败。
         *   ⇒ 只下发外观字段，side 走第二个参数（对比页据此决定改哪一侧）。
         */
        {
          const patch = {}
          for (const k of Object.keys(APPEARANCE_RANGES)) {
            if (p[k] !== undefined) patch[k] = p[k]
          }
          view.setProps(patch, { side: p.side })
        }
        return
      case 'highlightAtoms':
        // ★ 空数组 ⇒ null（取消全部高亮）。视图侧约定：null/[] 都表示"没有高亮"，
        //   但传 null 比传 [] 更明确（后续若加"高亮历史"之类也容易分辨）。
        view.setProps({ highlightElements: (p.elements && p.elements.length) ? p.elements : null })
        return
      case 'openCompareView': {
        // 并排对比是"跳转 + 预置视图"，由宿主页面实现（它才持有 router 与当前状态）。
        // 非 viewer 页没有这个能力时**明确报错**，而不是静默什么也不做。
        if (typeof view.openCompareWith !== 'function') {
          throw new Error(t('crystal.t.facade.6'))
        }
        /**
         * ★ 幂等：宿主可能已经按这一步导航到了同一个对比页（`ensureModuleReady` 会先跳，
         *   再由页面挂载后执行本动作）。此时"目的已达成"，不能再调 openCompareWith ——
         *   对比页的适配器会拒绝"在对比视图里再开对比"，学生看到的就是一步失败。
         */
        const props = (view.getProps && view.getProps()) || {}
        const cur = props.crystalId || ''
        const curB = props.crystalIdB || ''
        /**
         * ★★ 2026-12-04（用户："演示里的 openCompareView 没进对比页，后面几步还在单视图里"）：
         *   原判据写的是 `(!p.b || !curB || p.b === curB)`。其中 `!curB` 的意思是
         *   "右边还没有晶体"——那是**查看页**的特征，不是"已在目标对比页"。
         *   于是从查看页（curB 为空）执行 `openCompareView({ a: 'naCl', b: 'fcc' })`
         *   时被判成"目的已达成"直接 return：页面不跳、画面不动，而分镜把这一步记成成功、
         *   旁白继续念"已经切到对比页"。这正是演示不能跨页的直接原因。
         *   ⇒ 只有**右侧也确实是目标 b** 才算幂等。缺 `curB` 时必须真的去开对比。
         */
        if (p.a && cur && p.a === cur && (!p.b || p.b === curB)) return
        view.openCompareWith(p.b)
        return
      }
      default:
        throw new Error('未实现的动作：' + name)
    }
  }

  return {
    // ---- 标识 ----
    id: 'crystal',
    get title() { return t('crystal.title') },

    // ---- 契约必需 ----
    getSnapshot,
    applyActions,

    /**
     * 此刻能否受理动作。
     *
     * ★ 晶体模块的动作**全部落在三维视图上**（loadCrystal / setLayer / setView …），
     *   故"能否受理"等价于"视图是否可用"。
     *
     * ★ 刻意**不**写成 `!!getSnapshot().crystal` —— 那是"用户是否已打开某个晶体"，
     *   属于**内容**状态而非**能力**状态。两者的差别在具体场景里会显形：
     *   学生刚进首页、一个晶体都没打开时，`loadCrystal` 恰恰是最该被受理的动作；
     *   若用内容状态当闸门，中枢会在学生说"打开 NaCl"时回一句"当前没有可驱动的视图"。
     *   这个"用内容状态猜能力状态"的错，晶体线的 app.js 正是这么犯的
     *   （`!!(snap && snap.crystal && snap.crystal.id)`），接第二个模块时恒为假。
     */
    canApplyActions() {
      // 视图对象在构造时已校验存在；若它自报就绪状态则采信，否则视为可用。
      if (typeof view.isReady === 'function') return !!view.isReady()
      return true
    },
    /**
     * 把画面重置到**干净教学基线**（分镜在开新演示前调用）。
     *
     * ★★ 2026-12-05（用户："从已打开的对比页直接播下一条演示，会继承上一段的逐侧状态"）：
     *   演示必须自包含。上一条可能停在对比页、右侧八面体空隙开着、右侧原子缩到 0.55、
     *   左侧还隐藏着 Na⁺ —— 新演示的第 1 步旁白说"只留 Cl⁻、两边都没有空隙"时，
     *   若继承这些状态，首屏与旁白当场矛盾，而分镜仍记 ok。
     *   ⇒ 开新演示前由分镜调本方法，把画面摆回中性起点：
     *     原子 + 晶胞线框 + 坐标轴；化学键/空隙/点阵点/标签/裁剪/高亮/自动旋转全关；
     *     原子缩放 1、键粗 0.08、透明度 0；模型与晶胞显示、晶胞原点回初始；
     *     按元素显隐全部恢复可见；对比页**两侧都重置**（逐侧调用，不把左套到右）。
     *
     * ★ 为什么放在模块而不是中枢：哪些图层算"干净"、对比页怎么逐侧落、
     *   默认模型是什么，全是晶体模块的知识（与 restoreState 同一条理由）。
     * ★ 为什么直接调 `view.setProps` 而不走 applyActions：
     *   这不是一个"教学动作"，不该被练习守卫拦、也不该出现在动作气泡里；
     *   但它仍走适配器的 setProps（= 用户操作的同一条通路），控件与画面不会分叉。
     *
     * @returns {{ok:boolean, error?:string}}
     */
    resetBaseline() {
      const props = (view.getProps && view.getProps()) || {}
      /** 把某侧的显隐表全部置为可见：重置要求"所有元素都回来"，不能只清空当前记录 */
      const visibleAll = (vis) => {
        const out = {}
        for (const el of Object.keys(vis || {})) out[el] = true
        return out
      }
      const resetPatch = (vis) => Object.assign({}, baseLayerPatch(), {
        atomScale: 1.0,
        stickRadius: 0.08,
        opacity: 0,
        cellDisplayMode: 'conventional',
        atomVisibility: visibleAll(vis),
        // 晶胞原点是逐晶体、逐侧的默认画法（0 = 该侧第一项）
        equivalentIndex: 0,
        /**
         * 模型按初始：**两侧都用球棍**。
         * 对比页双晶体首次加载时会把右栏样式对齐到左栏（见 ComparePage._onAlignStyle），
         * 对齐后的初始画法就是球棍；这里若按 ComparePage 构造函数的 `rightModelType:'cpk'`
         * 重置，右侧会突然变成大球，第 1 步"两边的球排得一模一样"的旁白当场失真。
         * 单视图的初始模型同样是球棍，故两者统一。
         */
        modelType: 'ballStick',
      })
      try {
        const isCompare = props.mode === 'compare' || !!props.sides
        if (isCompare) {
          const sides = props.sides || {}
          for (const side of ['left', 'right']) {
            const sideSnap = sides[side] || {}
            view.setProps(resetPatch(sideSnap.atomVisibility), { side })
            if (typeof view.setAutoRotate === 'function') {
              view.setAutoRotate(false, undefined, { side })
            }
          }
          // 高亮是两侧共享的单一字段，最后统一清一次
          view.setProps({ highlightElements: null })
        } else {
          const patch = resetPatch(props.atomVisibility)
          patch.highlightElements = null
          view.setProps(patch)
          if (typeof view.setAutoRotate === 'function') view.setAutoRotate(false)
        }
        return { ok: true }
      } catch (e) {
        return { ok: false, error: (e && e.message) || String(e) }
      }
    },
    /**
     * 把视图整体回设到某份快照所描述的状态（分镜的「上一步」「回到演示前」用它）。
     *
     * ★ 为什么这个方法必须在**模块**里，而不是中枢里：
     *   原先它是中枢 app.js 的一段代码，里面逐个枚举了晶体的 13 个图层名
     *   （`ALL_LAYERS`）、5 个动作名与晶体专属的外观字段名——那是把模块的内部结构
     *   抄了一份进通用核。后果有两个：
     *     ① 中枢每接一个模块就要长一节（接 orbit 时要再加一段轨道专属的枚举）
     *     ② 枚举清单会**漏**。晶体线已踩过两次：视角静默不恢复、外观与按元素显隐
     *        整块漏掉。每次都表现为"回退后留下一个半新半旧的视图，比完全不回退更难察觉"。
     *   搬进模块后，还原用模块自己的词汇表（`LAYER_PROPS`），不存在"抄漏"的可能。
     *
     * ★ 实现走 `applyActions` 而不是直接改视图字段：
     *   这样与用户操作、与智能体操作共用同一条通路（校验、动作词汇表、订阅通知都一致），
     *   符合 DESIGN_PRINCIPLES 的 state-restore-must-share-user-path。
     *
     * ★ `bypassGuard: true`：还原是恢复**用户自己的**状态（快照里本就是他调好的图层），
     *   不是模型在泄题。不放行的话，用户原本开着的图层会被练习守卫挡回去，
     *   恢复就成了"半新半旧"——这正是本方法要根治的那类症状。
     *
     * @param {Object} state  getSnapshot() 曾经返回过的那个对象（或其子集）
     * @returns {{ok:boolean, error?:string}}
     */
    restoreState(state) {
      if (!state || typeof state !== 'object') return { ok: false, error: '没有可还原的状态' }

      /**
       * ★★ 2026-11-27（用户："对比模式下点「回到演示前」提示恢复未生效"）：
       *   对比页是**两块晶体**，图层/外观/显隐逐侧独立。用通用动作串还原只会把两侧
       *   都按左侧回设（对照关系没了），而且对比页只接受部分属性 ⇒ 整批失败、回退作废。
       *   ⇒ 页面提供逐侧状态（`compareSides`）时，走**逐侧回设**这条路。
       */
      const sides = state.compareSides
      if (sides && typeof view.applySideProps === 'function') {
        const props = (view.getProps && view.getProps()) || {}
        const curLeft = props.crystalId || ''
        const curRight = props.crystalIdB || ''
        const wantLeft = (sides.left && sides.left.crystalId) || ''
        const wantRight = (sides.right && sides.right.crystalId) || ''
        const samePair = (!wantLeft || wantLeft === curLeft) && (!wantRight || wantRight === curRight)
        if (samePair) {
          let failed = 0
          for (const s of ['left', 'right']) {
            const snapSide = sides[s]
            if (!snapSide) continue
            const patch = Object.assign({}, snapSide)
            delete patch.crystalId
            try { view.applySideProps(s, patch) } catch (e) { failed++ }
            /**
             * ★ 逐侧恢复"转到指定角度 / 自动旋转"：它们不在 applySideProps 的
             *   图层外观字段里（那是四元数状态），故显式调专用方法。
             *   快照缺这两项（旧版本快照）时跳过，保持现状。
             */
            try {
              if (snapSide.rotation && typeof view.setRotation === 'function') {
                /**
                 * ★★ 2026-12-05（实测：「上一步」跨页前先开了自动旋转，退回后左侧角度
                 *   回到 0°、右侧却停在 18.4°）：快照里的逐侧角度字段是
                 *   `{ thetaDeg, phiDeg }`（`sideSnapshot()` 的口径），而 `setRotation`
                 *   认的是 `{ theta, phi }`。原样传进去两个参数都是 undefined ⇒
                 *   画布保持当前角度，**逐侧角度永远回不去**，且不报错。
                 *   左侧之所以看起来对了，只是因为末尾 `setViewState(viewState)` 顺手
                 *   把左侧（主口径）的角度设了回去；右侧没有 viewState 可回 ⇒ 留下旧角。
                 */
                view.setRotation({ theta: snapSide.rotation.thetaDeg, phi: snapSide.rotation.phiDeg }, { side: s })
              }
              if (typeof snapSide.autoRotate === 'boolean' && typeof view.setAutoRotate === 'function') {
                view.setAutoRotate(snapSide.autoRotate, snapSide.autoRotateSpeed, { side: s })
              }
              /**
               * ★ 完整相机状态（轨道角 / 缩放 / 平移 / 视锥）逐侧回设。
               *   没有它时右侧相机会停在"退回去之前"的角度与缩放（左侧有顶层 viewState
               *   兜底、右侧没有）。旧快照没有 `viewState` ⇒ 跳过，保留上面的角度回设。
               */
              if (snapSide.viewState && typeof view.setSideViewState === 'function') {
                view.setSideViewState(s, snapSide.viewState)
              }
            } catch (e) { /* 角度回不去不影响其它字段的回退 */ }
          }
          if (state.viewState && typeof view.setViewState === 'function') {
            try { view.setViewState(state.viewState) } catch (e) { /* 视角回不去不该让整次回退失败 */ }
          }
          /**
           * ★ 高亮是**两侧共享**的状态（不在 compareSides 里），显式回设；
           *   只在快照带了这个字段时做，旧快照保持现状。
           */
          if (Object.prototype.hasOwnProperty.call(state, 'highlightElements')) {
            try { view.setProps({ highlightElements: state.highlightElements || null }) } catch (e) { /* 高亮回不去不致命 */ }
          }
          return failed === 2 ? { ok: false, error: tr('还原失败') } : { ok: true }
        }
        // 连"哪一对晶体"都变了：先把这一对换回来（页面按路由重建，图层回默认）
        if (wantRight && wantRight !== curRight) {
          try { view.openCompareWith(wantRight); return { ok: true } } catch (e) {
            return { ok: false, error: (e && e.message) || tr('还原失败') }
          }
        }
        return { ok: false, error: tr('对比页暂不支持只换左侧晶体——请重新打开这一组对比') }
      }

      /**
       * ★★ 2026-11-27（用户："从晶体库开始演示，结束后点「回到演示前」提示恢复未生效"）：
       *   快照里**没有晶体** ⇒ 这一轮演示是从库页/门户开始的，那里根本没有三维视图。
       *   "回到演示前" 此时只意味着**回到那一页**（路由由面板按 snap.route 完成），
       *   没有视图状态可还原。若继续下发 13 个 setLayer，必然因"没有可驱动的视图"整批失败。
       */
      if (!state.crystal || !state.crystal.id) return { ok: true }

      const actions = []
      // ① 晶体本身
      if (state.crystal && state.crystal.id && crystalIds.has(state.crystal.id)) {
        actions.push({ action: 'loadCrystal', params: { crystalId: state.crystal.id } })
      }
      // ② 图层：快照里只列"开着的"，其余一律关。
      //    用 LAYER_PROPS（模块自己的词汇表）遍历，而不是中枢抄来的一份清单。
      const on = new Set(state.layersOn || [])
      for (const friendly of Object.keys(LAYER_PROPS)) {
        actions.push({ action: 'setLayer', params: { layer: friendly, visible: on.has(friendly) } })
      }
      // ③ 外观（可逆的标量）
      const appearance = {}
      for (const k of ['atomScale', 'stickRadius', 'opacity']) {
        if (typeof state[k] === 'number') appearance[k] = state[k]
      }
      if (Object.keys(appearance).length) actions.push({ action: 'setAppearance', params: appearance })
      // ④ 晶胞显示（惯用/原胞）
      if (state.cellDisplayMode) {
        actions.push({ action: 'setCellDisplayMode', params: { mode: state.cellDisplayMode } })
      }
      // ⑤ 按元素显隐：快照记的是"被隐藏的元素"。
      //    要还原就得知道**现在**隐藏了哪些（可能被用户改过），故取两边并集：
      //    快照里隐藏的 → 保持隐藏；现在隐藏、但快照里没隐藏的 → 显回来。
      //    （动作签名是单个元素 `{element, visible}`，故逐个下发。）
      if (Array.isArray(state.hiddenElements)) {
        const cur = (view.getProps && view.getProps().atomVisibility) || {}
        const hiddenThen = new Set(state.hiddenElements)
        const union = new Set([...Object.keys(cur).filter((k) => cur[k] === false), ...hiddenThen])
        for (const el of union) {
          actions.push({ action: 'setAtomVisibility', params: { element: el, visible: !hiddenThen.has(el) } })
        }
      }
      const r = applyActions(actions, { bypassGuard: true })
      if (!r.ok) return { ok: false, error: (r.failed[0] || {}).error || tr('还原失败') }
      /**
       * ★★ 2026-12-05：模型类型（球棍 / CPK）没有对应的教学动作（它不在 VOCAB 里），
       *   所以不能走上面的动作串，只能像高亮一样显式回设。
       *   缺了这一步，基线重置把模型改成初始值后，「回到演示前」会留下"模型被换过"的画面。
       */
      if (state.modelType) {
        try { view.setProps({ modelType: state.modelType }) } catch (e) { /* 模型回不去不影响其它字段 */ }
      }
      // ⑥ 视角：**完整**回设（四元数 / 平移 / 视锥）。
      //    只恢复角度与距离是不够的——正交取景的 frustumSize、拖拽平移量都在其中，
      //    少一项就会留下一个"角度转对了、但缩放与位置不对"的相机。
      if (state.viewState) {
        try {
          if (typeof view.setViewState === 'function') view.setViewState(state.viewState)
        } catch (e) { /* 视角还原失败不该让整个回退失败——图层已经回去了 */ }
      }
      // ⑦ 高亮（单视图）：与图层/显隐一样属于"上一步必须回去"的画面状态
      if (Object.prototype.hasOwnProperty.call(state, 'highlightElements')) {
        try { view.setProps({ highlightElements: state.highlightElements || null }) } catch (e) { /* 忽略 */ }
      }
      return { ok: true }
    },
    /**
     * 感知层的模块配置（见契约的 `perception` 字段）。
     *
     * ★ 键必须是**快照里真实存在的字段名**。第一版曾写成 `crystalId`，
     *   而快照字段叫 `crystal`（对象）——于是"用户换了晶体"不被识别成一次切换，
     *   痕迹里只剩一堆原始字段名。**字段名对不上不报错**，只是痕迹变得不可读，
     *   这类错很难发现；现由 assertModuleContract({ snapshotFields }) 在开发期守住。
     *
     * ★ 用 getter 现建：`fieldLabels` 是**给模型读的**痕迹标签（"用户切了晶体"），
     *   在装配那一刻定死会让切语言后的痕迹仍是旧语言。中枢每次激活模块都读一次它。
     */
    get perception() {
      return trDeep({
      fieldLabels: {
        crystal: '切换晶体',
        layersOn: '切换图层',
        cellDisplayMode: '切换晶胞显示',
        view: '调整视角',
        hiddenElements: '按元素显隐',
        atomScale: '调整原子缩放',
        stickRadius: '调整键粗细',
        opacity: '调整透明度',
      },
      // ★ 停留时长此前是**空数组**——机制在、恒为空，于是"在同一个晶体上反复切图层
      //   却始终没打开空隙"这类教学信号完全丢失。填上真正有教学意义的**少数几个**：
      //   不是全填，因为 dwellMs 会为每个变化字段保留最近 6 次的时长，全填等于白撑大快照。
      dwellFields: ['crystal', 'layersOn', 'cellDisplayMode', 'opacity'],
      formatCompact: (snap) => {
        const s = (snap && snap.state) || {}
        const it = (snap && snap.interaction) || {}
        // ★ 这两行是**拼出来的**（模块名/图层清单/计数都是变量），扫描替换够不着，
        //   所以走带占位符的键。见 packages/i18n 顶部"两张表"的说明。
        return [
          t('crystal.perception.state', {
            module: (s.module || 'crystal'),
            crystal: (s.crystal ? ' · ' + tr(s.crystal.name || s.crystal.id) : ''),
            layers: ((s.layersOn || []).join(',') || t('crystal.common.none')),
          }),
          t('crystal.perception.interaction', {
            idle: Math.round((it.idleMs || 0) / 1000),
            toggles: JSON.stringify(it.toggleCounts || {}),
            recent: ((it.recentActions || []).join('→') || t('crystal.common.none')),
          }),
          // ★ 外观也要让模型看见：透明度被调到 90% 时，下一步任何"讲解"都看不清。
          t('crystal.perception.appearance', {
            scale: (typeof s.atomScale === 'number' ? s.atomScale.toFixed(2) : '—'),
            opacity: (typeof s.opacity === 'number' ? Math.round(s.opacity * 100) + '%' : '—'),
          }),
        ].join('\n')
      },
      })
    },
    /**
     * 模块自己的**预置演示脚本**（零 token：不经过模型，直接进分镜队列）。
     * 中枢据此提供 listDemos / playDemo / replayDemo / reviseDemo 四个工具。
     * 见契约的 demos 字段说明——脚本属模块、播放属中枢。
     */
    demos: {
      // ★ 演示脚本的标题与旁白是**模块自己的内容**，既要进模型上下文（listDemos /
      //   playDemo 的工具结果），也要显示在面板上。统一在这里过语言：脚本保持中文原文，
      //   取用时按当前语言翻（`trDeep` 查不到的原样返回，不会误伤 id/步骤号）。
      list: () => trDeep(DEMO_SCRIPTS),
      byId: (id) => trDeep(demoById(id)),
      /** 清单（给模型看的：只有 id/标题/知识点/步数，**不含每步动作**——渐进式披露） */
      manifest: () => trDeep(demoManifest()),
    },

    /**
     * 回设完整视角状态（"回到演示前"用）。
     * ★ 不走 applyActions：视角不是一个"动作"，也没有"答案相关性"，
     *   因此既不必过校验与夹紧，也不该被练习守卫拦。
     */
    setViewState: (s) => (view.setViewState ? view.setViewState(s) : false),

    // ---- 契约可选 ----
    onAction(cb) {
      if (typeof cb !== 'function') return () => {}
      subscribers.add(cb)
      bindDom()
      return () => subscribers.delete(cb)
    },
    sceneVocabulary: {
      vocabulary: VOCAB,
      /** 按需拉取（**不进常驻上下文**）—— 对应工具 listSceneActions */
      list: () => trDeep(listActions()),
      /** 图层教学说明（**给模型**，也作界面悬浮说明）——取用时过语言（见下 getter） */
      get layerNotes() { return trDeep(LAYER_NOTES) },
    },
    /**
     * **可见状态语义**（契约可选项）：中枢在演示入队前用它做「旁白 ↔ 状态」对账
     * （`packages/agent-core/core/step-audit.js`）。
     *
     * 为什么放在模块而不是中枢：什么算"看得见的变化"是晶体模块的知识（图层联动、
     * 空隙总开关、相机复位…）。中枢只负责"逐步模拟、剪空步、查承诺"这套与学科
     * 无关的流程；状态模型由模块注入，接第二个模块时中枢一行都不用改。
     * ★ 状态原语与「去看结构」的护栏同源（`modules/crystal/scene-state.js`）。
     */
    sceneSemantics: createSceneSemantics(),
    /** 模块自己的小参数（声明式 schema，可直接喂给 ui-kit 的 settings-popup） */
    settings: [
      { key: 'atomScale', label: '原子缩放', type: 'range', min: APPEARANCE_RANGES.atomScale[0], max: APPEARANCE_RANGES.atomScale[1], step: 0.1, unit: '×', hint: '讲密堆积时调小一点更容易看清层序' },
      { key: 'stickRadius', label: '键粗细', type: 'range', min: APPEARANCE_RANGES.stickRadius[0], max: APPEARANCE_RANGES.stickRadius[1], step: 0.01, hint: '分子晶体的化学键' },
      { key: 'opacity', label: '原子透明度', type: 'range', min: APPEARANCE_RANGES.opacity[0], max: APPEARANCE_RANGES.opacity[1], step: 0.05, hint: '调高能看到内部结构' },
      { key: 'cellDisplayMode', label: '晶胞显示', type: 'select', options: CELL_MODES.map((m) => [m, m === 'primitive' ? '原胞' : '惯用晶胞']) },
    ],
    exportViewPNG() {
      const c = view.canvas || (view.getContainer && view.getContainer() && view.getContainer().querySelector && view.getContainer().querySelector('canvas'))
      if (!c || typeof c.toDataURL !== 'function') return null
      try { return c.toDataURL('image/png') } catch (e) { return null }
    },

    // ---- 供工具层使用（不属于契约）----
    /** 动作校验（工具层可直接用，避免重复实现） */
    validate: (name, params) => trDeep(validateAction(name, params, {
      crystalIds,
      currentCrystalId: (view.getProps && view.getProps().crystalId) || '',
    })),
    /** 可用晶体 id 列表（对应工具 listCrystals 的数据源） */
    crystalIds: () => [...crystalIds],
    /**
     * 契约的 `listIds` —— id 的**取值域**，供中枢校验模型给的 id 是否真实存在
     * （CLAUDE.md §一.2：数值一律程序算，模型不得口算或编造）。
     * ★ 与 crystalIds() 是同一个东西。保留两个名字是过渡期的刻意选择：
     *   crystalIds() 已被 tools.js 与既有测试引用；listIds 是契约里的正式名字
     *   （它此前是一处**隐形契约**——被 navigateTo 与 tools.js 悄悄依赖，却没写进契约）。
     *   待引用点都改用契约名后，crystalIds() 即可删除。
     */
    listIds: () => [...crystalIds],

    /**
     * 本模块声明的前端路由（契约的可选值 `routes`）。
     *
     * ★ 为什么必须由模块声明：`navigateTo` 原先在中枢里**硬编码了晶体语义**——
     *   target 只有 home/crystal/compare，参数写死叫 crystalId。
     *   接第二个模块时，那个工具要么失效、要么把学生带到**错误的路由**上去
     *   （实测：在对称性下它拿到 `water` 会去跳 `#/viewer/water`，那是晶体的路由）。
     *
     * ★ 现在中枢从各模块的声明**派生** schema 与跳转，不必知道任何模块的路由长什么样。
     *   `params` 里 `kind:'id'` 的参数会用**该模块自己的** `listIds()` 校验——
     *   模块的 id 空间只有模块自己知道。
     */
    // ★ getter：中枢按各模块的声明**派生**导航工具的 schema（label / desc 都是
    //   给模型看的），每次重建注册表都读一次它 —— 切语言后派生的那份就是新语言。
    get routes() {
      return trDeep([
      {
        target: 'crystal',
        label: '打开某个晶体的视图',
        params: { crystalId: { kind: 'id', desc: '晶体 id（来自 listCrystals）' } },
        hash: (p) => '#/viewer/' + encodeURIComponent(p.crystalId),
      },
      {
        target: 'compare',
        label: '并排对比两个晶体',
        params: {
          crystalId: { kind: 'id', desc: '第一个晶体 id' },
          otherCrystalId: { kind: 'id', desc: '第二个晶体 id（不能与第一个相同）' },
        },
        // 跨参数的约束由**模块自己**表达：中枢不知道"两个晶体相同"为什么没意义
        validate: (p) => (p.crystalId === p.otherCrystalId ? tr('两个对象相同，没有可对比的内容') : null),
        hash: (p) => `#/compare/${encodeURIComponent(p.crystalId)}?b=${encodeURIComponent(p.otherCrystalId)}`,
      },
      ])
    },
    /** 晶体元信息查询（对应工具 getCrystalDetail） */
    detailOf: (id) => byId.get(id) || null,
    /** 视角取值说明（供提示词与设置面板） */
    viewDirections: VIEW_DIRECTIONS,
  }
}

function round(v) {
  return typeof v === 'number' ? +v.toFixed(4) : v
}

export default createCrystalFacade
