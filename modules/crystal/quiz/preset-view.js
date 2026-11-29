/**
 * preset-view.js — 预置观察状态：把「题目」与「三维结构」绑起来
 *
 * 每道题携带一个 `presetView`，学生在反馈卡上点「去看结构」时跳回三维视图，
 * 并**预置好能回答这道题的观察状态**。这是"练习—结构双向闭环"的实现，
 * 也是赛事要求"区别于纯问答型大模型"的硬指标之一。
 *
 * ★ 出题时**绝不**下发这些动作（`constraints.js` 的 quiz 节点禁令：出题时乱动画面
 *   会打断学生思考）。`presetView` 是**数据**，只在学生主动点击时才变成动作序列。
 *
 * ★ 三个必须由程序兜住的陷阱 —— 它们都会让"预置"静默失效（画面没变或变成别的样子，
 *   而不报错）。三处都在本项目实测或复现过：
 *
 *   ① **空隙总开关**：只开 `octahedral` 而不开 `interstices`，画面里**一个空隙都不显示**
 *      （`viewer.js` 的 `_updateVisibility` 里 octahedral 的可见性依赖总开关）。
 *      实测复现：`applyActions([{setLayer octahedral:true}])` 后 `page._state.showOctahedral`
 *      为 true，而 `showInterstices` 仍为 false → 画面上什么也没有。
 *      故凡是开 `octahedral`/`tetrahedral`，**必须自动在数组首位补上总开关**。
 *
 *   ② **`latticePoints` 的副作用**：打开它会强制关掉 `showAtoms` 与 `showAtomLabels`
 *      （只看点阵点才能讲清点阵型式）。若模板同时声明了 `atoms` 与 `latticePoints`，
 *      **后处理的赢**，结果取决于动作顺序——不可预期。故此处定死规则：
 *      出现 `latticePoints` 时**忽略模板里的 atoms/atomLabels**，并记一条 note 说明原因。
 *
 *   ③ **`setView` 会重置缩放与平移**（`ViewerCanvas.setView` 内部走
 *      `_resetViewParams(theta, phi, DEFAULT_RADIUS)`）。故若预置同时想改外观，
 *      必须**排在 setView 之后**，不能寄望于"顺序无关"。
 */

import { t, tr } from '../i18n-live.js'
import { layersPhrase, LAYER_PROPS, VIEW_LABELS } from '../actions.js'
import { STACKING_BY_CRYSTAL } from './data/crystal-facts.js'

/** 合法的视角取值（`ViewerCanvas.setView` 只认这四个） */
const VIEW_DIRECTIONS = ['top', 'front', 'side', 'iso']

/**
 * ★★ 2026-12-06（用户实测："「去看结构」第 2 步旁白说要转一下，画面完全没变"）：
 *
 * 根因不是某个动作写错，而是**整类"预置观察状态"从来没有和当前画面对过账**：
 *   · `buildQuestionView` 最后一步固定 `setView({direction:'iso'})`；
 *   · 查看页的默认视角**本来就是 iso**（`ViewerCanvas._captureHomeView`），
 *     于是这一步永远空转，而旁白还在说"慢慢转一下"。
 *   · `buildPresetView` 同样会下发"已经开着"的图层 / "已经在"的视角。
 *
 * 这里补的是一道**通用护栏**：先按当前快照模拟，只保留真的会改变画面的动作；
 * 一步里全被剪掉就整步不生成。视角这一步还多一条：
 *   - 目标方向与当前不同 → 保留 `setView`（并换成"换到 X 方向"的旁白）；
 *   - 已经在该方向 → **改成 `setRotation` 转到另一个角度**，而不是静默空转。
 *     `setRotation` 不重置缩放/平移，所以它仍应排在最后（与 setView 同一纪律）。
 *
 * ★ 为什么以 `rotation.thetaDeg/phiDeg` 为基准挑角度：`getSnapshot()` 直接给出
 *   晶体自身旋转（见 facade 的说明），不必从四元数反算；在当前 theta 上加 35°、
 *   phi 固定 22°，既保证与当前不同，又不会把晶体转到"看不见关键位置"的背面。
 */
const ROTATE_BY_DEG = 35
const ROTATE_TILT_DEG = 22
/** 判定"已经是这个预置视角"的容差（弧度，约 1.1°） */
const VIEW_EPS = 0.02

/** 预置视角对应的相机轨道角（与 `ViewerCanvas.setView` 一一对应） */
const VIEW_ANGLES = {
  top: { theta: 0, phi: 0.05 },
  front: { theta: 0, phi: Math.PI / 2 },
  side: { theta: Math.PI / 2, phi: Math.PI / 2 },
  iso: { theta: Math.PI / 4, phi: Math.atan(Math.sqrt(2)) },
}

/** `loadCrystal` 之后的干净教学基线（见 facade.baseLayerPatch） */
const BASELINE_LAYERS = ['atoms', 'wireframe', 'axes']

/** 数值兜底：非法/缺失时用默认值（快照可能来自旧版本或测试桩） */
function finiteOr(v, d) {
  return (typeof v === 'number' && Number.isFinite(v)) ? v : d
}

/** 角度归一到 [0,360) */
function normalizeDeg(deg) {
  return ((deg % 360) + 360) % 360
}

function round1(n) {
  return Math.round(n * 10) / 10
}

/** 两个角度（度）是否几乎相同（处理 359° 与 0°） */
function angleClose(a, b, tol = 1) {
  const d = Math.abs(normalizeDeg(a) - normalizeDeg(b))
  return Math.min(d, 360 - d) <= tol
}

/**
 * 从 `facade.getSnapshot()`（也接受测试里的等价小对象）提取"可见状态"。
 *
 * 只取**会改变画面**的字段：晶体、图层、外观、显隐/高亮、相机方向、晶体自身旋转。
 * 不取 `frustumSize`/`target` 这类复位也会重算的派生量。
 *
 * @returns {Object|null} null = 没有可对照的当前状态（调用方应保留原动作）
 */
export function stateFromSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return null
  const layers = new Set()
  if (Array.isArray(snapshot.layersOn)) {
    for (const l of snapshot.layersOn) {
      if (Object.prototype.hasOwnProperty.call(LAYER_PROPS, l)) layers.add(l)
    }
  } else {
    // 兼容"属性风格"的桩快照（showAtoms / showWireframe …）
    for (const [friendly, prop] of Object.entries(LAYER_PROPS)) {
      if (snapshot[prop]) layers.add(friendly)
    }
  }
  // 空隙总开关单独给：关掉它时 octahedral/tetrahedral 存着也不可见
  if (snapshot.intersticesMasterOn === true) layers.add('interstices')
  if (snapshot.intersticesMasterOn === false) layers.delete('interstices')

  const vs = (snapshot.view && typeof snapshot.view.theta === 'number')
    ? snapshot.view
    : ((snapshot.viewState && typeof snapshot.viewState.theta === 'number') ? snapshot.viewState : null)
  const rot = snapshot.rotation || {}
  const hidden = Array.isArray(snapshot.hiddenElements) ? snapshot.hiddenElements : []
  const hi = snapshot.highlightElements
  return {
    crystalId: String((snapshot.crystal && snapshot.crystal.id) || snapshot.crystalId || ''),
    layers,
    opacity: finiteOr(snapshot.opacity, 0),
    atomScale: finiteOr(snapshot.atomScale, 1),
    stickRadius: finiteOr(snapshot.stickRadius, 0.08),
    cellDisplayMode: snapshot.cellDisplayMode || 'conventional',
    hiddenElements: hidden.slice(),
    highlight: Array.isArray(hi) ? hi.slice() : (hi ? [hi] : []),
    view: vs ? { theta: vs.theta, phi: vs.phi } : null,
    rotation: {
      thetaDeg: normalizeDeg(finiteOr(rot.thetaDeg, 0)),
      phiDeg: Math.min(180, Math.max(0, finiteOr(rot.phiDeg, 0))),
    },
    autoRotate: !!snapshot.autoRotate,
  }
}

function cloneState(st) {
  return {
    ...st,
    layers: new Set(st.layers),
    hiddenElements: st.hiddenElements.slice(),
    highlight: st.highlight.slice(),
    view: st.view ? { ...st.view } : null,
    rotation: { ...st.rotation },
  }
}

/** 当前**真正看得见**的图层签名（子层受总开关约束；原子标签受原子约束） */
function layerSignature(st) {
  const out = []
  for (const k of Object.keys(LAYER_PROPS)) {
    if (!st.layers.has(k)) continue
    if ((k === 'octahedral' || k === 'tetrahedral') && !st.layers.has('interstices')) continue
    if (k === 'atomLabels' && !st.layers.has('atoms')) continue
    out.push(k)
  }
  return out.join('|')
}

const BASELINE_SIGNATURE = BASELINE_LAYERS.join('|')

/** `loadCrystal` 会不会改变可见状态（同晶体 + 已是干净基线 ⇒ 不会） */
function loadCrystalChanges(st, crystalId) {
  if (st.crystalId !== crystalId) return true
  if (layerSignature(st) !== BASELINE_SIGNATURE) return true
  if (Math.abs(st.opacity) > 1e-6) return true
  if (Math.abs(st.atomScale - 1) > 1e-6) return true
  if (Math.abs(st.stickRadius - 0.08) > 1e-6) return true
  if (st.cellDisplayMode !== 'conventional') return true
  if (st.hiddenElements.length) return true
  if (st.highlight.length) return true
  return false
}

/** 模拟 `loadCrystal` 的实际效果（换晶体时相机回到 iso、自身旋转归零） */
function applyLoadCrystal(st, crystalId) {
  const changedCrystal = st.crystalId !== crystalId
  st.crystalId = crystalId
  st.layers = new Set(BASELINE_LAYERS)
  st.opacity = 0
  st.atomScale = 1
  st.stickRadius = 0.08
  st.cellDisplayMode = 'conventional'
  st.hiddenElements = []
  st.highlight = []
  if (changedCrystal) {
    st.view = { ...VIEW_ANGLES.iso }
    st.rotation = { thetaDeg: 0, phiDeg: 0 }
  }
}

/** 只保留**真的会改变存储状态**的图层键（避免把没变的开关也写进动作） */
function changedLayerPatch(st, layers) {
  const patch = {}
  for (const k of Object.keys(LAYER_PROPS)) {
    if (!layers || !Object.prototype.hasOwnProperty.call(layers, k)) continue
    const want = layers[k] !== false
    if (st.layers.has(k) !== want) patch[k] = want
  }
  return patch
}

/**
 * 模拟一次 `setLayers`（经适配器逐层走 `_onLayerChange`，含两处联动）：
 *   · 打开 latticePoints 会强制关掉 atoms/atomLabels；关掉它会把 atoms 打开；
 *   · 关掉 atoms 会连带关掉 atomLabels。
 * @returns {boolean} 这次 patch 是否改变了**可见**图层
 */
function applyLayerPatch(st, patch) {
  const before = layerSignature(st)
  for (const k of Object.keys(LAYER_PROPS)) {
    if (!Object.prototype.hasOwnProperty.call(patch, k)) continue
    const want = patch[k] !== false
    if (want) st.layers.add(k)
    else st.layers.delete(k)
    if (k === 'latticePoints') {
      if (want) {
        st.layers.delete('atoms')
        st.layers.delete('atomLabels')
      } else {
        st.layers.add('atoms')
      }
    }
    if (k === 'atoms' && !want) st.layers.delete('atomLabels')
  }
  return before !== layerSignature(st)
}

/** 当前相机是否已经在该预置方向上 */
function viewChanges(st, direction) {
  const target = VIEW_ANGLES[direction]
  if (!target) return true
  if (!st.view) return true
  return Math.abs(st.view.theta - target.theta) > VIEW_EPS
    || Math.abs(st.view.phi - target.phi) > VIEW_EPS
}

function applySetView(st, direction) {
  const target = VIEW_ANGLES[direction]
  st.view = { theta: target.theta, phi: target.phi }
  // `ViewerCanvas.setView` 会把晶体自身旋转归零（见该方法的说明）
  st.rotation = { thetaDeg: 0, phiDeg: 0 }
}

function rotationSame(a, b) {
  return angleClose(a.thetaDeg, b.theta, 1.5)
    && Math.abs(a.phiDeg - b.phi) <= 1.5
}

/** 在当前晶体自身旋转上加 35°、phi 固定 22°，得到一个"一定不同"的角度 */
function nextRotation(st) {
  const base = st && st.rotation ? st.rotation.thetaDeg : 0
  const phi = ROTATE_TILT_DEG
  let theta = round1(normalizeDeg(base + ROTATE_BY_DEG))
  // 理论上加 35° 不会回到原点；这里仍兜一层，防止 359.9° 之类的舍入
  if (angleClose(theta, base, 0.5) && Math.abs(phi - st.rotation.phiDeg) < 0.5) {
    theta = round1(normalizeDeg(theta + ROTATE_BY_DEG))
  }
  return { theta, phi }
}

function applySetRotation(st, target) {
  st.rotation = {
    thetaDeg: normalizeDeg(finiteOr(target.theta, 0)),
    phiDeg: Math.min(180, Math.max(0, finiteOr(target.phi, 0))),
  }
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
