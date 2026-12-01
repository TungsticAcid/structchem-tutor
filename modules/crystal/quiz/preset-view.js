import { t, tr } from '../i18n-live.js'
import { layersPhrase, LAYER_PROPS, VIEW_LABELS } from '../actions.js'
import { STACKING_BY_CRYSTAL } from './data/crystal-facts.js'
/**
 * ★★ 2026-12-01：状态模型已搬进 `modules/crystal/scene-state.js`。
 *
 * 为什么搬：智能体演示入队前的对账（`packages/agent-core/core/step-audit.js`）
 * 要用和这里**同一套**"什么算可见变化"的判据。两份实现迟早漂移，而漂移的表现
 * 恰好是最难发现的那种——"去看结构"拦住了空步，智能体现场编排的演示却照样空转。
 * 本文件保留原来的导出名（`stateFromSnapshot` / `filterActionsForCurrent`），
 * 只把状态原语 re-export 出去，调用方不必改。
 */
import {
  VIEW_DIRECTIONS, VIEW_ANGLES, VIEW_EPS,
  stateFromSnapshot, cloneState, layerSignature, loadCrystalChanges, applyLoadCrystal,
  changedLayerPatch, applyLayerPatch, viewChanges, applySetView,
  rotationSame, nextRotation, applySetRotation, finiteOr, normalizeDeg,
} from '../scene-state.js'

export { stateFromSnapshot }

/**
 * `buildQuestionView` 在没有当前快照（出题时构造）时的目标角度。
 * ★ 与 scene-state.js 里 `nextRotation` 用的是同一组数：35° / 22° ——
 *   那里是"在当前 theta 上加 35°"，这里是"从 0 起用 35°"；两处必须一致，
 *   否则"出题时的题境视图"与"有快照时的题境视图"会长得不一样。
 */
const ROTATE_BY_DEG = 35
const ROTATE_TILT_DEG = 22

function round1(n) {
  return Math.round(n * 10) / 10
}

/** 转到指定角度的旁白（不再说"慢慢转"——那是自动旋转的措辞） */
function rotationSpeech(target) {
  return t('crystal.t.quiz-preset-view.9', {
    p1: round1(target.theta),
    p2: round1(target.phi),
  })
}

/** 换到某个预置视角的旁白（说清"换到哪个方向"，不承诺"慢慢转"） */
function viewSpeech(direction) {
  return t('crystal.t.quiz-preset-view.10', {
    p1: tr(VIEW_LABELS[direction] || direction),
  })
}

/**
 * 一步被剪过动作之后，旁白必须跟着改：
 *   · 只剩 loadCrystal → "先把晶体调出来，我们对着它看"
 *   · 还有 setLayers   → 按**保留下来的**图层重新生成"打开/关闭…"
 *   · 只剩图层          → 同上（不再声称"先把晶体调出来"）
 */
function speechForKept(kept, fallback) {
  const hasLoad = kept.some((a) => a.action === 'loadCrystal')
  const layerAct = kept.find((a) => a.action === 'setLayers' || a.action === 'setLayer')
  if (!hasLoad && !layerAct) return fallback
  let layers = null
  if (layerAct && layerAct.action === 'setLayers') layers = layerAct.params.layers || {}
  if (layerAct && layerAct.action === 'setLayer') layers = { [layerAct.params.layer]: layerAct.params.visible !== false }
  // ★ 到这里保留下来的图层键**都真的会改变画面**，所以"关闭…"也可以说了
  const phrase = layers ? layersPhrase(layers) : ''
  if (hasLoad && phrase) return t('crystal.t.quiz-preset-view.6', { p1: phrase })
  if (hasLoad) return t('crystal.t.quiz-preset-view.7')
  if (phrase) return t('crystal.t.quiz-preset-view.11', { p1: phrase })
  return fallback
}

/**
 * 通用护栏：按当前快照剪掉"与当前状态相同"的动作。
 *
 * ★ 视角步骤是唯一不直接丢弃的：`setView` 与当前方向相同就换成 `setRotation`，
 *   因为这一步的教学意图是"换个角度看看"，丢弃它等于演示少了一只脚；
 *   换成的角度由当前 theta 决定，保证**一定看得见变化**。
 *
 * @param {Array} actions 形如 `[{action,params,speech}]` 或 `[{actions:[...],speech}]`
 * @param {Object|null} snapshot `facade.getSnapshot()` 或等价对象；null/无效时原样返回
 * @returns {{actions: Array, skipped: number, replaced: number}}
 */
export function filterActionsForCurrent(actions, snapshot) {
  const raw = Array.isArray(actions) ? actions : []
  let st = stateFromSnapshot(snapshot)
  if (!st) return { actions: raw.slice(), skipped: 0, replaced: 0 }

  const out = []
  let skipped = 0
  let replaced = 0
  for (const step of raw) {
    const group = (step && Array.isArray(step.actions) && step.actions.length) ? step.actions : [step]
    const kept = []
    for (const a of group) {
      if (!a || !a.action) { kept.push(a); continue }
      const p = a.params || {}
      if (a.action === 'loadCrystal') {
        if (!loadCrystalChanges(st, p.crystalId)) { skipped++; continue }
        applyLoadCrystal(st, p.crystalId)
        kept.push(a)
        continue
      }
      if (a.action === 'setLayers') {
        const patch = changedLayerPatch(st, p.layers)
        if (!Object.keys(patch).length) { skipped++; continue }
        const trial = cloneState(st)
        if (!applyLayerPatch(trial, patch)) { skipped++; continue }
        st = trial
        kept.push({ action: 'setLayers', params: { layers: patch } })
        continue
      }
      if (a.action === 'setLayer') {
        const patch = changedLayerPatch(st, { [p.layer]: p.visible !== false })
        if (!Object.keys(patch).length) { skipped++; continue }
        const trial = cloneState(st)
        if (!applyLayerPatch(trial, patch)) { skipped++; continue }
        st = trial
        kept.push({ action: 'setLayer', params: { layer: p.layer, visible: patch[p.layer] } })
        continue
      }
      if (a.action === 'setView') {
        if (VIEW_DIRECTIONS.includes(p.direction) && viewChanges(st, p.direction)) {
          applySetView(st, p.direction)
          kept.push({ action: 'setView', params: { direction: p.direction }, speech: viewSpeech(p.direction) })
        } else {
          // ★ 不再发空操作：转到另一个确定不同的角度
          const target = nextRotation(st)
          applySetRotation(st, target)
          kept.push({ action: 'setRotation', params: target, speech: rotationSpeech(target) })
          replaced++
        }
        continue
      }
      if (a.action === 'setRotation') {
        const requested = {
          theta: normalizeDeg(finiteOr(p.theta, 0)),
          phi: Math.min(180, Math.max(0, finiteOr(p.phi, 0))),
        }
        let target = requested
        if (rotationSame(st.rotation, requested)) {
          target = nextRotation(st)
          replaced++
        }
        applySetRotation(st, target)
        kept.push({ action: 'setRotation', params: target, speech: rotationSpeech(target) })
        continue
      }
      if (a.action === 'setAppearance') {
        const patch = {}
        for (const [k, v] of Object.entries(p)) {
          if (k === 'side') continue
          const cur = k === 'opacity' ? st.opacity : (k === 'atomScale' ? st.atomScale : st.stickRadius)
          if (typeof v === 'number' && Math.abs(v - cur) > 1e-6) patch[k] = v
        }
        if (!Object.keys(patch).length) { skipped++; continue }
        if (patch.opacity != null) st.opacity = patch.opacity
        if (patch.atomScale != null) st.atomScale = patch.atomScale
        if (patch.stickRadius != null) st.stickRadius = patch.stickRadius
        kept.push({ action: 'setAppearance', params: patch })
        continue
      }
      if (a.action === 'setAtomVisibility') {
        const hidden = new Set(st.hiddenElements)
        if (p.visible === false) hidden.add(p.element); else hidden.delete(p.element)
        const next = [...hidden].sort()
        if (next.join('|') === st.hiddenElements.slice().sort().join('|')) { skipped++; continue }
        st.hiddenElements = next
        kept.push(a)
        continue
      }
      if (a.action === 'highlightAtoms') {
        const next = [...new Set(p.elements || [])].sort()
        const cur = st.highlight.slice().sort()
        if (next.join('|') === cur.join('|')) { skipped++; continue }
        st.highlight = next
        kept.push(a)
        continue
      }
      if (a.action === 'setCellDisplayMode') {
        if ((p.mode || 'conventional') === st.cellDisplayMode) { skipped++; continue }
        st.cellDisplayMode = p.mode
        kept.push(a)
        continue
      }
      if (a.action === 'setAutoRotate') {
        if (!!p.on === st.autoRotate) { skipped++; continue }
        st.autoRotate = !!p.on
        kept.push(a)
        continue
      }
      if (a.action === 'resetView') {
        const home = VIEW_ANGLES.iso
        const same = st.view && Math.abs(st.view.theta - home.theta) <= VIEW_EPS
          && Math.abs(st.view.phi - home.phi) <= VIEW_EPS
          && st.rotation.thetaDeg < 0.5 && st.rotation.phiDeg < 0.5
        if (same) { skipped++; continue }
        st.view = { ...home }
        st.rotation = { thetaDeg: 0, phiDeg: 0 }
        kept.push(a)
        continue
      }
      // 其余动作（openCompareView / setEquivalentOrigin 等）没有可靠的快照字段：
      // 宁可保留，也不要在没有依据时把演示剪掉。
      kept.push(a)
    }
    if (!kept.length) continue
    const speech = speechForKept(kept, step && step.speech)
    if (kept.length === 1 && !(step && Array.isArray(step.actions))) {
      out.push({ ...step, ...kept[0], speech: kept[0].speech || speech })
    } else {
      out.push({ actions: kept, speech, holdMs: step && step.holdMs })
    }
  }
  return { actions: out, skipped, replaced }
}

/**
 * 供测试：按顺序模拟每一步，判断**每一步**是否至少改变一个可见状态。
 * （与 `filterActionsForCurrent` 共用同一套状态模型，作为"以后改模板时别绕过护栏"的回归断言）
 */
export function stepsAreEffectful(snapshot, steps) {
  let st = stateFromSnapshot(snapshot)
  if (!st) return false
  for (const step of steps || []) {
    const group = (step && Array.isArray(step.actions) && step.actions.length) ? step.actions : [step]
    const before = JSON.stringify({
      crystalId: st.crystalId,
      layers: layerSignature(st),
      opacity: st.opacity,
      atomScale: st.atomScale,
      stickRadius: st.stickRadius,
      cellDisplayMode: st.cellDisplayMode,
      hidden: st.hiddenElements.slice().sort(),
      highlight: st.highlight.slice().sort(),
      view: st.view,
      rotation: st.rotation,
      autoRotate: st.autoRotate,
    })
    for (const a of group) {
      if (!a || !a.action) continue
      const p = a.params || {}
      if (a.action === 'loadCrystal') applyLoadCrystal(st, p.crystalId)
      else if (a.action === 'setLayers') applyLayerPatch(st, p.layers || {})
      else if (a.action === 'setLayer') applyLayerPatch(st, { [p.layer]: p.visible !== false })
      else if (a.action === 'setView') applySetView(st, p.direction)
      else if (a.action === 'setRotation') applySetRotation(st, p)
      else if (a.action === 'setAppearance') {
        if (p.opacity != null) st.opacity = p.opacity
        if (p.atomScale != null) st.atomScale = p.atomScale
        if (p.stickRadius != null) st.stickRadius = p.stickRadius
      } else if (a.action === 'setAtomVisibility') {
        const hidden = new Set(st.hiddenElements)
        if (p.visible === false) hidden.add(p.element); else hidden.delete(p.element)
        st.hiddenElements = [...hidden]
      } else if (a.action === 'highlightAtoms') st.highlight = [...new Set(p.elements || [])]
      else if (a.action === 'setCellDisplayMode') st.cellDisplayMode = p.mode
      else if (a.action === 'setAutoRotate') st.autoRotate = !!p.on
      else if (a.action === 'resetView') {
        st.view = { ...VIEW_ANGLES.iso }
        st.rotation = { thetaDeg: 0, phiDeg: 0 }
      }
    }
    const after = JSON.stringify({
      crystalId: st.crystalId,
      layers: layerSignature(st),
      opacity: st.opacity,
      atomScale: st.atomScale,
      stickRadius: st.stickRadius,
      cellDisplayMode: st.cellDisplayMode,
      hidden: st.hiddenElements.slice().sort(),
      highlight: st.highlight.slice().sort(),
      view: st.view,
      rotation: st.rotation,
      autoRotate: st.autoRotate,
    })
    if (before === after) return false
  }
  return true
}

/**
 * 题境视图（**中性**）：出题时**可以**下发的演示——建立题境，但**不揭示答案**。
 *
 * ★ 为什么必须与 `buildPresetView` 分开：
 *   `buildPresetView` 按知识点打开的图层**就是答案本身**——C6（空间群）打开对称元素、
 *   C5（空隙）打开空隙子层、C1（点阵型式）打开点阵点。它本来是给"答后复盘"用的
 *   （学生点「去看结构」，此刻看答案天经地义）。
 *   但这份数据此前**也发给了模型**，于是模型可以在出题后把它编排成演示下发：
 *   学生点「下一步」，画面一步步打开对称元素 / 空隙 / 点阵点——**答案在演示里漏了出去**
 *   （实测反馈："出题时的演示在'下一步'里泄露了答案"）。
 *
 *   所以拆成两个：
 *     · `buildQuestionView`（本函数）—— **中性**，只切晶体 + 开通用基础层 + 复位视角。
 *       无论题目问什么，它给的都是同一套画面，因此**可以安全地下发给模型**，
 *       让"出题时也有演示"（题境感）而不泄露任何信息。
 *     · `buildPresetView`（本文件另一个函数）—— **揭示答案**，标记 `revealsAnswer: true`，
 *       **只在前端本地保存**，答后（或点「去看结构」/「看答案」）才可用。
 *
 * @param {string} kp 知识点 id（本函数不按知识点区分图层——按知识点区分就是泄露）
 * @param {Object} ctx
 * @param {string} ctx.crystalId
 * @param {Object} [ctx.current] 当前画面快照（`facade.getSnapshot()`）：给了就按"已就位"剪动作
 * @returns {{crystalId, revealsAnswer: false, actions: Array, note: string}}
 */
export function buildQuestionView(kp, ctx = {}) {
  const crystalId = ctx.crystalId || 'fcc'
  const current = ctx.current || ctx.snapshot || null
  const st0 = stateFromSnapshot(current)
  /**
   * ★★ 2026-12-06：最后一步改成 `setRotation`（不再是固定的 `setView iso`）。
   *
   *   原先固定 iso，而查看页默认视角就是 iso ⇒ 这一步**永远空转**，
   *   旁白却写着"慢慢转一下"。现在：
   *     · 有当前快照 → 在当前 theta 上 +35°、phi 定 22°（一定与当前不同）；
   *     · 没有快照（出题时构造）→ 用 35°/22°；`loadCrystal` 会把自身旋转归零，
   *       所以它对任何默认画面也一定看得见变化。
   *   phi 固定在 18–25° 这个区间：既能看出立体感，又不会俯视到看不出晶胞。
   */
  const target = st0
    ? nextRotation(st0)
    : { theta: ROTATE_BY_DEG, phi: ROTATE_TILT_DEG }
  const layers = { atoms: true, wireframe: true, latticePoints: false, interstices: false, symmetry: false }
  const onPhrase = layersPhrase(layers, { onlyOn: true })
  const raw = [
    {
      // ★ 与 buildPresetView 同一条纪律：切晶体与设图层合成一步。
      //   分成两步时，第二步通常只是把本来就开着的开关再"打开"一次——
      //   学生点一下「下一步」画面一动不动（用户反馈的正是这种"像卡住了"）。
      actions: [
        { action: 'loadCrystal', params: { crystalId } },
        { action: 'setLayers', params: { layers } },
      ],
      speech: onPhrase
        ? t('crystal.t.quiz-preset-view.6', { p1: onPhrase })
        : t('crystal.t.quiz-preset-view.7'),
    },
    {
      action: 'setRotation',
      params: target,
      speech: rotationSpeech(target),
    },
  ]
  const actions = st0 ? filterActionsForCurrent(raw, current).actions : raw
  return {
    crystalId,
    revealsAnswer: false,
    actions,
    note: '题境视图：中性，不含任何与答案相关的图层或视角',
  }
}

/**
 * 按知识点生成预设观察状态。
 *
 * 依据《出题引擎技术设计》§8.2 的规则表，但**把"该开哪些图层"翻译成了具体动作**，
 * 并落实上面三个陷阱的兜底。
 *
 * @param {string} kp 知识点 id（'crystal:C5' 或裸 'C5'）
 * @param {Object} ctx
 * @param {string} ctx.crystalId
 * @param {string} [ctx.modelType='ballStick']
 * @param {string[]} [ctx.highlight] 需要突出的元素（P4 前用按元素显隐近似）
 * @param {string} [ctx.viewPreset]
 * @param {Object} [ctx.current] 当前画面快照（`facade.getSnapshot()`）：
 *        给了就剪掉与当前状态相同的动作；一步全被剪掉则整步不生成
 * @returns {{crystalId, modelType, actions: Array, note: string}}
 */
export function buildPresetView(kp, ctx = {}) {
  const key = String(kp).includes(':') ? String(kp).split(':')[1] : String(kp)
  const crystalId = ctx.crystalId || 'fcc'
  const modelType = ctx.modelType || 'ballStick'
  const notes = []
  const current = ctx.current || ctx.snapshot || null

  /** 要开的图层（顺序无关，最后由 normalizeLayers 统一排序） */
  const layers = {}
  let view = ctx.viewPreset || 'iso'

  switch (key) {
    case 'C1':   // 点阵型式：突出点阵点分布
      layers.latticePoints = true
      layers.wireframe = true
      notes.push('点阵型式题用点阵点图层，故自动隐藏原子（latticePoints 的固有行为）')
      break

    case 'C2':   // 结构基元：原子与点阵点同屏对照
      layers.atoms = true
      layers.wireframe = true
      layers.auxiliaryBody = false
      break

    case 'C3':   // 堆积方式：CPK 看密置层，隐去化学键
      layers.atoms = true
      layers.bonds = false
      layers.auxiliaryFace = !!ctx.showFaceDiagonal
      view = ctx.viewPreset || 'front'
      break

    case 'C4':   // 配位环境：球棍 + 键，看配位多面体
      layers.atoms = true
      layers.bonds = true
      layers.auxiliaryBody = true
      break

    case 'C5':   // 空隙分布：★ 必须同时开总开关与空隙子层
      layers.interstices = true
      layers.octahedral = ctx.intersticeKind !== 'tetrahedral'
      layers.tetrahedral = ctx.intersticeKind === 'tetrahedral'
      layers.wireframe = true
      break

    case 'C6':   // 空间群与对称元素
      layers.symmetry = true
      layers.wireframe = true
      break

    case 'C7':   // 晶胞参数：晶胞线框 + 原子
      layers.wireframe = true
      layers.atoms = true
      break

    case 'C8':   // 结构—性能关联：两物对照（本函数只处理单个晶体，对照由调用方组织）
      layers.atoms = true
      layers.bonds = true
      break

    default:
      layers.atoms = true
      layers.wireframe = true
  }

  // ---- 陷阱 ②：latticePoints 会强制关 atoms/atomLabels，此处顺从该行为而非与之冲突 ----
  if (layers.latticePoints && (layers.atoms || layers.atomLabels)) {
    delete layers.atoms
    delete layers.atomLabels
    notes.push('已忽略模板中的 atoms/atomLabels——打开点阵点会强制隐藏它们')
  }

  // ---- 陷阱 ①：空隙子层必须有总开关兜底 ----
  if ((layers.octahedral || layers.tetrahedral) && !layers.interstices) {
    layers.interstices = true
    notes.push('已自动补上空隙总开关——只开子层不显示任何空隙')
  }

  const raw = toActions({ crystalId, modelType, layers, view, highlight: ctx.highlight, notes })
  /**
   * ★★ 2026-12-06：有当前快照时**先对账再生成**。
   *   否则会下发"已经开着的图层 / 已经在的视角"——学生点「下一步」画面一动不动，
   *   而旁白还在描述一个没有发生的变化（本轮用户实测的缺陷）。
   */
  const actions = current ? filterActionsForCurrent(raw, current).actions : raw
  // ★ `revealsAnswer: true` 是**结构性标记**：本视图按知识点打开"指向答案"的图层
  //   （C6 开对称元素、C5 开空隙…），因此**只能**在答后使用。
  //   `toModelView()` 会据此确保它**不进**发给模型的回执（见 quiz/index.js）。
  return { crystalId, modelType, revealsAnswer: true, actions, note: notes.join('；') }
}

/**
 * 把"要开哪些图层"翻译成**有序的动作序列**。
 *
 * ★ 顺序是有讲究的，三处都对应真实的时序依赖：
 *   1. 先 `loadCrystal`（换晶体）
 *   2. 再 `setLayers`（一次批量开关，比连续 setLayer 少占演示步数）
 *      —— 且 `setLayers` 内部按 LAYER_PROPS 声明序处理，总开关自然先于子层
 *   3. 再 `setAppearance` / `setAtomVisibility`（外观与显隐）
 *   4. **最后** `setView` —— 因为它会重置缩放与平移（陷阱 ③）
 */
function toActions({ crystalId, modelType, layers, view, highlight, notes }) {
  const actions = []

  // modelType 要经 setAppearance 之外的通道：actions.js 里 modelType 不在 VOCAB 中，
  // 故此处用 setAppearance 携带不了它——改由调用方在需要时用 setLayers + 说明处理。
  // （保持动作词汇表最小：模型能做的动作就是界面能做的动作。）
  void modelType

  /**
   * ★★ 2026-12-02（用户："这个应该是第一步打开这个晶体时就该做好的吧……
   *   现在这样看起来第二步像啥也没做"）：
   *
   *   原先"换晶体"与"设图层"是**两步**。第二步通常只是把几个开关补到默认状态
   *   （原子、晶胞线框本来就开着），于是点一下「下一步」画面**一动不动**——
   *   学生看到的是"演示卡住了"，而不是"状态已就位"。
   *   ⇒ 合成**一步**（storyboard 支持一步多动作）：第一下就把"晶体 + 该看的图层"
   *     摆好；第二下换视角，那一下一定看得见变化。
   *
   *   ★ 旁白只讲"打开哪几个图层"（layersPhrase 的 onlyOn）：
   *     原先还讲"关闭辅助体"——学生既不知道体对角线是什么，也不知道它本来就没开。
   */
  const layerOn = layersPhrase(layers, { onlyOn: true })   // '打开原子图层、晶胞线框图层'
  const hasLayers = !!(layers && Object.keys(layers).length)
  const setup = [{ action: 'loadCrystal', params: { crystalId } }]
  if (hasLayers) setup.push({ action: 'setLayers', params: { layers } })
  actions.push(setup.length > 1
    ? { actions: setup, speech: layerOn ? t('crystal.t.quiz-preset-view.6', { p1: layerOn }) : t('crystal.t.quiz-preset-view.7') }
    : { action: 'loadCrystal', params: { crystalId }, speech: t('crystal.t.quiz-preset-view.7') })

  // 高亮：P4 前 `highlightAtoms` 尚未实现，用"隐藏其他元素"近似达到突出目标的效果。
  // ★ 不静默丢弃：面板会看到这条 note，从而知道"为什么没有真正的高亮"。
  if (highlight && highlight.length) {
    notes.push(t('crystal.t.quiz-preset-view.1', { p1: (highlight.join('/')) }))
  }

  if (view && VIEW_DIRECTIONS.includes(view)) {
    actions.push({
      action: 'setView',
      params: { direction: view },
      /**
       * ★★ 2026-12-06：旁白必须**与动作对应**。
       *   原先这里写死 `.8`「慢慢转一下，换个角度…」——那是给自动旋转的话术，
       *   而 `setView` 是"直接换到某个预置方向"，并非慢慢转；更糟的是
       *   当当前视角本来就是 iso 时它连方向都没换（见 filterActionsForCurrent：
       *   这种空操作会被换成真正的 setRotation，旁白也随之替换为 `.9`）。
       */
      speech: viewSpeech(view),
    })
    notes.push('setView 会重置缩放与平移，故它排在动作序列末位')
  }

  return actions
}

/**
 * 图层短语与"打开/关闭"的措辞，现在**统一由 `actions.js` 负责**
 * （`layerPhrase` / `layersPhrase`）——动作气泡与演示旁白共用同一套映射，
 * 免得两处各写一份、改一处另一处还是英文键名。
 *
 * ★ 参数名本身**不能改**：`vocab` 里必须是英文键，模型靠它调工具（见
 *   actions.js「这些英文名是动作参数值，会出现在给模型看的词汇表里」）。
 */

/**
 * 一步里可能有多个动作（`{ actions: [...] }`，见 storyboard 的 makeStep）。
 * 下面几处校验都要看**这一步做了什么**，而不是只看 `a.action`。
 */
function actsOf(step) {
  return (step && Array.isArray(step.actions) && step.actions.length) ? step.actions : [step]
}

/**
 * 对"堆积方式"类题目，附上密堆积方向所需的辅助线。
 * 与 `STACKING_BY_CRYSTAL` 联动，避免模板里各写一份。
 */
export function stackingHintFor(crystalId) {
  const st = STACKING_BY_CRYSTAL[crystalId]
  if (!st) return null
  if (st === 'A1' || st === 'A2' || st === 'A4') return { showFaceDiagonal: st !== 'A1', showBodyDiagonal: st !== 'A1' }
  return null
}

/** 供测试：把预设转成动作并做兜底校验 */
export function assertPresetInvariants(preset) {
  const problems = []
  const acts = preset.actions || []
  const all = acts.flatMap(actsOf)
  const layerAct = all.find((a) => a.action === 'setLayers')
  const L = (layerAct && layerAct.params && layerAct.params.layers) || {}
  // ① 空隙子层必须有总开关
  if ((L.octahedral || L.tetrahedral) && !L.interstices) {
    problems.push('开了空隙子层但没有总开关 —— 画面上一个空隙都不会显示')
  }
  // ② setView 必须在**最后一步**（它重置缩放平移）
  const viewIdx = acts.findIndex((a) => actsOf(a).some((x) => x.action === 'setView'))
  if (viewIdx >= 0 && viewIdx !== acts.length - 1) {
    problems.push('setView 不在末位 —— 它后面的动作会重置缩放与平移')
  }
  // ③ 首步必须**包含** loadCrystal（可以和 setLayers 合成一步，见 toActions 的说明）
  //   ★ 2026-12-06：按当前快照剪过动作的预置可能**整步**没有 loadCrystal
  //     （本来就在这块晶体上）——那时不该报错；但若序列里还留着 loadCrystal，
  //     它必须在首步，否则后续动作可能落到另一个晶体上。
  const hasLoad = all.some((a) => a.action === 'loadCrystal')
  if (acts.length && hasLoad && !actsOf(acts[0]).some((a) => a.action === 'loadCrystal')) {
    problems.push('首步不是 loadCrystal —— 后续动作可能落到另一个晶体上')
  }
  // ④ 每步都要有旁白（演示的硬要求）
  for (const [i, a] of acts.entries()) {
    if (!a.speech) problems.push(t('crystal.t.quiz-preset-view.5', { p1: (i + 1) }))
  }
  // ⑤ 旁白里不许出现图层**参数名**（用户反馈：atoms / wireframe 学生看不懂）
  const ids = Object.keys(LAYER_PROPS).join('|')
  const re = new RegExp('\\b(' + ids + ')\\b')
  for (const a of acts) {
    if (re.test(String(a.speech || ''))) problems.push('旁白里出现了图层参数名：' + a.speech)
  }
  return problems
}

export default {
  buildPresetView, buildQuestionView, stackingHintFor, assertPresetInvariants,
  filterActionsForCurrent, stateFromSnapshot, stepsAreEffectful, VIEW_DIRECTIONS,
}
