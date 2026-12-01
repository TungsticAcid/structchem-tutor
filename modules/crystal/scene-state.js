/**
 * scene-state.js — 晶体模块的「可见状态模型」：快照 → 状态 → 动作（纯函数）
 *
 * ---------------------------------------------------------------------------
 * 这一层是给**演示入队前的对账**用的（见 packages/agent-core/core/step-audit.js）
 * ---------------------------------------------------------------------------
 * 对账需要回答三个问题，而且必须**在动作真正下发之前**回答：
 *   ① 当前画面到底是什么状态？（从 `facade.getSnapshot()` 读）
 *   ② 某个动作会把它改成什么？（在内存里模拟）
 *   ③ 改完之后**看得见的东西**变了吗？（可见状态签名）
 *
 * 这三件事晶体模块早就写过一份——`quiz/preset-view.js` 里的
 * `stateFromSnapshot` / `filterActionsForCurrent`（当初为「去看结构」的空步修的）。
 * 本文件把它**原样搬出来**并补上"给通用守卫用"的出口，preset-view 反过来 import
 * 这里，于是同一套状态模型只有一个真源（两份必然漂移：改了一处、另一处静默失效）。
 *
 * ★ 刻意不 import 任何 DOM / three / i18n：它会被 Node 测试直接 import。
 * ★ 动作词汇与图层的映射仍以 `actions.js` 的 `LAYER_PROPS` 为准（别在这里抄一份）。
 */
import { LAYER_PROPS } from './actions.js'

/** 合法的视角取值（`ViewerCanvas.setView` 只认这四个） */
export const VIEW_DIRECTIONS = ['top', 'front', 'side', 'iso']

/**
 * ★★ 2026-12-06（用户实测："「去看结构」第 2 步旁白说要转一下，画面完全没变"）：
 * 根因不是某个动作写错，而是**整类"预置观察状态"从来没有和当前画面对过账**：
 *   · `buildQuestionView` 最后一步固定 `setView({direction:'iso'})`；
 *   · 查看页的默认视角**本来就是 iso**（`ViewerCanvas._captureHomeView`），
 *     于是这一步永远空转，而旁白还在说"慢慢转一下"。
 * 这里补的是一道**通用护栏**：先按当前快照模拟，只保留真的会改变画面的动作。
 */
const ROTATE_BY_DEG = 35
const ROTATE_TILT_DEG = 22
/** 判定"已经是这个预置视角"的容差（弧度，约 1.1°） */
export const VIEW_EPS = 0.02

/** 预置视角对应的相机轨道角（与 `ViewerCanvas.setView` 一一对应） */
export const VIEW_ANGLES = {
  top: { theta: 0, phi: 0.05 },
  front: { theta: 0, phi: Math.PI / 2 },
  side: { theta: Math.PI / 2, phi: Math.PI / 2 },
  iso: { theta: Math.PI / 4, phi: Math.atan(Math.sqrt(2)) },
}

/** `loadCrystal` 之后的干净教学基线（见 facade.baseLayerPatch） */
export const BASELINE_LAYERS = ['atoms', 'wireframe', 'axes']

/** 数值兜底：非法/缺失时用默认值（快照可能来自旧版本或测试桩） */
export function finiteOr(v, d) {
  return (typeof v === 'number' && Number.isFinite(v)) ? v : d
}

/** 角度归一到 [0,360) */
export function normalizeDeg(deg) {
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
  // 快照来自别的模块（用户在门户/另一个模块页）⇒ 这一份状态模型不适用
  if (snapshot.module && snapshot.module !== 'crystal') return null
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

export function cloneState(st) {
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
export function layerSignature(st) {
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
export function loadCrystalChanges(st, crystalId) {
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
export function applyLoadCrystal(st, crystalId) {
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
export function changedLayerPatch(st, layers) {
  const patch = {}
  for (const k of Object.keys(LAYER_PROPS)) {
    if (!layers || !Object.prototype.hasOwnProperty.call(layers, k)) continue
    const want = layers[k] !== false
    if (st.layers.has(k) !== want) patch[k] = want
  }
  return patch
}

/** `resetLayers` 的目标：干净教学基线（见 facade.baseLayerPatch） */
function resetLayersPatch(st) {
  const patch = {}
  for (const k of Object.keys(LAYER_PROPS)) {
    const want = BASELINE_LAYERS.indexOf(k) >= 0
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
export function applyLayerPatch(st, patch) {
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
export function viewChanges(st, direction) {
  const target = VIEW_ANGLES[direction]
  if (!target) return true
  if (!st.view) return true
  return Math.abs(st.view.theta - target.theta) > VIEW_EPS
    || Math.abs(st.view.phi - target.phi) > VIEW_EPS
}

export function applySetView(st, direction) {
  const target = VIEW_ANGLES[direction]
  st.view = { theta: target.theta, phi: target.phi }
  // `ViewerCanvas.setView` 会把晶体自身旋转归零（见该方法的说明）
  st.rotation = { thetaDeg: 0, phiDeg: 0 }
}

export function rotationSame(a, b) {
  return angleClose(a.thetaDeg, b.theta, 1.5)
    && Math.abs(a.phiDeg - b.phi) <= 1.5
}

/** 在当前晶体自身旋转上加 35°、phi 固定 22°，得到一个"一定不同"的角度 */
export function nextRotation(st) {
  const base = st && st.rotation ? st.rotation.thetaDeg : 0
  const phi = ROTATE_TILT_DEG
  let theta = round1(normalizeDeg(base + ROTATE_BY_DEG))
  // 理论上加 35° 不会回到原点；这里仍兜一层，防止 359.9° 之类的舍入
  if (angleClose(theta, base, 0.5) && Math.abs(phi - st.rotation.phiDeg) < 0.5) {
    theta = round1(normalizeDeg(theta + ROTATE_BY_DEG))
  }
  return { theta, phi }
}

export function applySetRotation(st, target) {
  st.rotation = {
    thetaDeg: normalizeDeg(finiteOr(target.theta, 0)),
    phiDeg: Math.min(180, Math.max(0, finiteOr(target.phi, 0))),
  }
}

/**
 * 可见状态签名：两个状态的签名相同 ⇒ 画面上看不出任何差别。
 *
 * ★ 判据用的是**存储的图层集合**（`st.layers`），不是 `layerSignature` 的"当前真正可见"。
 *   差别只有一处，但会影响正确性：`octahedral` 这类**空隙子层**在总开关
 *   （`interstices`）关着时不可见 —— 若按"可见"判，单独打开它就成了空步、会被剪掉；
 *   可它的状态**已经变了**，后面一步打开总开关时本该一起显示出来。
 *   剪掉它，演示的意图就被静默改写了（而且没有任何报错）。
 *   ⇒ 剪步的判据是"**存储状态**没变"（图层已开/已关、显隐已同、视角已同），
 *     这正好覆盖了实测里的空步（m3q2 第 2 步：两种离子早已不可见）；
 *     而"存储变了但眼下看不见"的情况宁可保留（代价只是少省一次点击）。
 */
export function stateSignature(st) {
  return JSON.stringify({
    crystalId: st.crystalId,
    layers: [...st.layers].sort().join('|'),
    opacity: Math.round(st.opacity * 1000) / 1000,
    atomScale: Math.round(st.atomScale * 1000) / 1000,
    stickRadius: Math.round(st.stickRadius * 1000) / 1000,
    cellDisplayMode: st.cellDisplayMode,
    hidden: st.hiddenElements.slice().sort(),
    highlight: st.highlight.slice().sort(),
    view: st.view,
    rotation: st.rotation,
    autoRotate: st.autoRotate,
  })
}

/**
 * 模拟**一个**动作：不改传入的 state，返回新 state 与"是否改变了可见状态"。
 *
 * ★ 不认识的动作用 `changed:true`（保守保留）：`openCompareView` 换的是页面、
 *   `setEquivalentOrigin` 改的是"谁在顶点"（快照里没有这个字段）、`navigateTo`
 *   换的是路由——它们都**一定**会让学生看到变化，只是快照证明不了。
 *   在没有依据时把演示剪掉，比留一个可能冗余的动作代价大得多。
 *
 * @param {Object} state  `stateFromSnapshot` 的返回值
 * @param {Object} action `{action, params}`
 * @returns {{state:Object, changed:boolean}}
 */
export function applyActionToState(state, action) {
  const st = cloneState(state)
  const name = action && action.action
  const p = (action && action.params) || {}
  const before = stateSignature(st)
  switch (name) {
    case 'loadCrystal':
      if (!loadCrystalChanges(st, p.crystalId)) return { state: st, changed: false }
      applyLoadCrystal(st, p.crystalId)
      break
    case 'setLayers': {
      /**
       * ★★ 2026-12-02（用历史 m3q9 参数回放时发现）：形状错的 `setLayers`
       *   （`params:{auxiliaryBody:true}` 而不是 `{layers:{…}}`）会让
       *   `changedLayerPatch` 得到空 patch ⇒ 这一步被判成"与当前画面相同"、
       *   **在入队前就被剪掉**，于是 `validate` 里那条可照抄的形状提示永远发不出去，
       *   模型只看到"已跳过 1 步"，不知道写错了。
       *   ⇒ 参数形状认不出来时，必须保守地当成"会改变画面"（保持旧纪律：
       *     没依据时宁可留一个冗余动作，也不要把学生的演示剪掉）。
       */
      const L = p.layers
      if (!L || typeof L !== 'object' || Array.isArray(L)) return { state: st, changed: true }
      const patch = changedLayerPatch(st, L)
      if (!Object.keys(patch).length) return { state: st, changed: false }
      // ★ 不按 applyLayerPatch 的"可见"返回值提前返回：子层可以单独预置（见 stateSignature）
      applyLayerPatch(st, patch)
      break
    }
    case 'setLayer': {
      if (typeof p.layer !== 'string' || !Object.prototype.hasOwnProperty.call(LAYER_PROPS, p.layer)) {
        return { state: st, changed: true }
      }
      const patch = changedLayerPatch(st, { [p.layer]: p.visible !== false })
      if (!Object.keys(patch).length) return { state: st, changed: false }
      applyLayerPatch(st, patch)
      break
    }
    case 'resetLayers': {
      const patch = resetLayersPatch(st)
      if (!Object.keys(patch).length) return { state: st, changed: false }
      applyLayerPatch(st, patch)
      break
    }
    case 'setView':
      if (!VIEW_DIRECTIONS.includes(p.direction) || !viewChanges(st, p.direction)) {
        return { state: st, changed: false }
      }
      applySetView(st, p.direction)
      break
    case 'setRotation': {
      const requested = {
        theta: normalizeDeg(finiteOr(p.theta, 0)),
        phi: Math.min(180, Math.max(0, finiteOr(p.phi, 0))),
      }
      if (rotationSame(st.rotation, requested)) return { state: st, changed: false }
      applySetRotation(st, requested)
      break
    }
    case 'resetView': {
      const home = VIEW_ANGLES.iso
      const same = st.view && Math.abs(st.view.theta - home.theta) <= VIEW_EPS
        && Math.abs(st.view.phi - home.phi) <= VIEW_EPS
        && st.rotation.thetaDeg < 0.5 && st.rotation.phiDeg < 0.5
      if (same) return { state: st, changed: false }
      st.view = { ...home }
      st.rotation = { thetaDeg: 0, phiDeg: 0 }
      break
    }
    case 'setAppearance': {
      let any = false
      if (p.opacity != null && Math.abs(p.opacity - st.opacity) > 1e-6) { st.opacity = p.opacity; any = true }
      if (p.atomScale != null && Math.abs(p.atomScale - st.atomScale) > 1e-6) { st.atomScale = p.atomScale; any = true }
      if (p.stickRadius != null && Math.abs(p.stickRadius - st.stickRadius) > 1e-6) { st.stickRadius = p.stickRadius; any = true }
      if (!any) return { state: st, changed: false }
      break
    }
    case 'setAtomVisibility': {
      const hidden = new Set(st.hiddenElements)
      if (p.visible === false) hidden.add(p.element); else hidden.delete(p.element)
      const next = [...hidden].sort()
      if (next.join('|') === st.hiddenElements.slice().sort().join('|')) return { state: st, changed: false }
      st.hiddenElements = next
      break
    }
    case 'highlightAtoms': {
      const next = [...new Set(p.elements || [])].sort()
      if (next.join('|') === st.highlight.slice().sort().join('|')) return { state: st, changed: false }
      st.highlight = next
      break
    }
    case 'setCellDisplayMode':
      if ((p.mode || 'conventional') === st.cellDisplayMode) return { state: st, changed: false }
      st.cellDisplayMode = p.mode || 'conventional'
      break
    case 'setAutoRotate':
      if (!!p.on === st.autoRotate) return { state: st, changed: false }
      st.autoRotate = !!p.on
      break
    default:
      // 见函数头：快照证明不了的动作用"会变"处理
      return { state: st, changed: true }
  }
  return { state: st, changed: stateSignature(st) !== before }
}

/* -------------------------------------------------------------------------- */
/* 承诺规则：旁白说了什么 ⇒ 这一步必须有哪个动作                                 */
/* -------------------------------------------------------------------------- */

/** 这一步是否打开（而不是关闭）了这些图层之一 */
function opensLayer(acts, keys) {
  return acts.some((a) => {
    const p = a.params || {}
    if (a.action === 'setLayer') return keys.indexOf(p.layer) >= 0 && p.visible !== false
    if (a.action === 'setLayers') {
      const L = p.layers || {}
      return keys.some((k) => L[k] === true)
    }
    return false
  })
}

/** 这一步是否关掉了某个东西（图层/元素显隐/整批重置） */
function turnsSomethingOff(acts) {
  return acts.some((a) => {
    const p = a.params || {}
    if (a.action === 'resetLayers') return true
    if (a.action === 'setAtomVisibility') return p.visible === false
    if (a.action === 'highlightAtoms') return !(p.elements && p.elements.length)
    if (a.action === 'setLayer') return p.visible === false
    if (a.action === 'setLayers') return Object.values(p.layers || {}).some((v) => v === false)
    return false
  })
}

/**
 * 晶体模块的承诺规则。
 *
 * ★ 只收**高信号**的几种说法：误报会让模型为了消警告去改本来正确的演示，
 *   所以宁可漏掉一些模糊措辞（如"对照"），也不把"空隙不是空的"这种陈述句
 *   当成"打开空隙"的承诺（后者要求**动作动词**与名词同时出现）。
 * ★ `critical:true` 的（并排/对比）进回执的 `missing`：m3q10 / m3q9 实测
 *   正文承诺"并排 Cu"而整批动作里没有 `openCompareView`，学生等了一整场也没看到。
 */
export const CRYSTAL_PROMISE_RULES = [
  {
    id: 'compare',
    pattern: /并排|对比|左右两|两栏|右栏|分屏|并列|side[- ]?by[- ]?side|compare/i,
    needs: ['openCompareView'],
    critical: true,
  },
  {
    id: 'interstice',
    // 必须"动作动词 + 空隙名词"同时出现：「把八面体空隙打开」「标出正八面体空隙」
    pattern: /(打开|开启|开|显示|亮出|露出|摆出|调出|标出|画出)[^。；;！？]{0,12}(空隙|八面体|四面体)|(空隙|八面体|四面体)[^。；;！？]{0,6}(打开|显示|亮出来|露出来|标出来)/,
    needs: ['setLayer', 'setLayers'],
    /**
     * ★★ 2026-12-01（重跑实测 p0 残留）：模型最后一步说"我把它的正八面体空隙标出来"，
     *   动作只有 `setLayer(octahedral:true)` —— 而**空隙子层还依赖总开关**
     *   （`interstices` 关着时，octahedral/tetrahedral 存着也不可见，见
     *   `modules/crystal/quiz/preset-view.js` 的陷阱 ①）。快照证明了这一点：
     *   `layersOn` 有 octahedral、`intersticesMasterOn` 为 false、画面上一颗空隙标记都没有。
     *   ⇒ 这条承诺的兑现条件不是"动作里出现过空隙图层"，而是"**总开关真的开着**"：
     *     要么这一步就打开总开关，要么它本来就开着（第二个参数是这一步之前的状态）。
     */
    satisfied: (acts, st) => opensLayer(acts, ['interstices'])
      || (!!(st && st.layers && st.layers.has('interstices'))
        && opensLayer(acts, ['octahedral', 'tetrahedral'])),
    /**
     * 缺的不是"再来一个 setLayer"，而是**总开关这个参数**。回执里必须写清楚，
     * 否则模型会照着「缺少 setLayer」再发一次 `setLayer(octahedral)`（空转）。
     * ★ 这里刻意写**动作 + 参数**而不是中文解释：它是模型要照着发的东西，
     *   而且能原样穿过 i18n（`interstices` 是图层名，不是给学生的文案）。
     */
    report: 'setLayer(layer="interstices", visible=true)',
  },
  {
    id: 'highlight',
    pattern: /点亮|高亮|标亮|突出显示|highlight/i,
    needs: ['highlightAtoms'],
  },
  {
    id: 'showAgain',
    pattern: /显回来|显示回来|恢复显示|重新显示|再显示|露出来|放回来|显出来|恢复可见/,
    needs: ['setAtomVisibility'],
    satisfied: (acts) => acts.some((a) => a.action === 'setAtomVisibility'
      && a.params && a.params.visible !== false),
  },
  {
    id: 'hide',
    pattern: /隐藏|隐去|藏起来|收掉|收起|撤掉|关掉|去掉|关起|盖住/,
    needs: ['setLayer', 'setLayers', 'setAtomVisibility', 'resetLayers'],
    satisfied: turnsSomethingOff,
  },
  {
    id: 'latticePoints',
    /**
     * ★★ 2026-12-01（重跑实测）：这条规则最初只匹配「点阵点/点阵型式」两个词，
     *   于是"再数一遍点阵点""面上多出了点阵点"这类**陈述句**也被当成"要打开点阵图层"，
     *   模型收到警告后真的去 `reviseDemo` 补了一个 `setLayer(latticePoints:true)`
     *   ——而那个图层本来就开着，补进去的是空动作。误报会**改变**本来正确的演示，
     *   所以这里改成和空隙规则同一条纪律：必须"动作动词 + 名词"同时出现。
     */
    pattern: /(打开|亮出|显示|调出|切到|摆出)[^。；;！？]{0,8}(点阵点|点阵型式)|(点阵点|点阵型式)[^。；;！？]{0,4}(打开|亮出来|显示出来)/,
    needs: ['setLayer', 'setLayers'],
    satisfied: (acts) => opensLayer(acts, ['latticePoints']),
  },
  {
    id: 'view',
    pattern: /(换成|切到|转到|改成|换到)[^。；;！？]{0,6}(俯视|正视|侧视|等轴|视角|方向)|(俯视|正视|侧视|等轴)[^。；;！？]{0,4}(看|观察)/,
    needs: ['setView', 'setRotation', 'resetView'],
  },
  {
    id: 'cellMode',
    pattern: /(换成|切到|改成|切换)[^。；;！？]{0,6}(原胞|惯用晶胞|惯用胞)/,
    needs: ['setCellDisplayMode'],
  },
]

/**
 * 给 `facade.sceneSemantics` 用的语义对象（由中枢的 step-audit 消费）。
 * @returns {{stateFromSnapshot:Function, signature:Function, applyAction:Function, promiseRules:Array}}
 */
export function createSceneSemantics() {
  return {
    stateFromSnapshot,
    signature: stateSignature,
    applyAction: applyActionToState,
    promiseRules: CRYSTAL_PROMISE_RULES,
  }
}

export default {
  stateFromSnapshot, stateSignature, applyActionToState, createSceneSemantics,
  CRYSTAL_PROMISE_RULES, VIEW_DIRECTIONS, VIEW_ANGLES, VIEW_EPS,
}
