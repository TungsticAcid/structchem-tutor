/**
 * scene-semantics.js — 轨道模块的「可见状态模型」（给演示对账用）
 *
 * ---------------------------------------------------------------------------
 * 为什么要模块自己给一份
 * ---------------------------------------------------------------------------
 * 中枢的演示守卫（`packages/agent-core/core/step-audit.js`）要知道三件事：
 * 从快照读出的可见状态、某个动作会把它改成什么、改完"看得见的东西"变没变。
 * 这三件事**是学科/模块知识**：轨道的"打开径向 R 曲线"、晶体的"打开点阵型式"、
 * 对称性的"只留主轴"完全不是一套字段。所以中枢只实现流程，状态模型由模块注入
 * （`facade.sceneSemantics`，契约的可选项）。
 *
 * ★ 保守优先：快照里读不到的状态（图表标记、叠加态的具体分量、浮动窗焦点…）
 *   一律按"会改变画面"处理。宁可留一个可能冗余的动作，也不要在没有依据时把
 *   学生要看的演示剪掉 —— 剪错的代价是"演示少了一步"，而模型完全无从察觉。
 * ★ 纯函数、无 DOM / three / i18n：Node 测试直接 import。
 */

/** 参与"可见状态"的字段（都是 `facade.getSnapshot()` 里真实存在的顶层标量） */
const STATE_FIELDS = [
  'n', 'l', 'm', 'nuclearCharge', 'viewTarget', 'wavefunction', 'render',
  'psiCriterion', 'levelFraction', 'pointCount', 'plane', 'sectionMode',
  'angularWhich', 'autoRotate', 'axesVisible', 'isSuperposition', 'relPhase',
  'chartTerm', 'orbitalModel', 'orbitalSet', 'orbitalShown',
]

/** 只有数值/字符串的浅拷贝 + 径向曲线数组的规范化 */
function normalize(state) {
  const out = {}
  for (const k of STATE_FIELDS) out[k] = state[k]
  out.radial = (state.radial || []).slice().sort().join('|')
  return out
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * 快照 → 可见状态。null = 没有可对照的当前状态（调用方保留原动作）。
 */
export function stateFromSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return null
  if (snapshot.module && snapshot.module !== 'orbit') return null
  // 页面没挂上（`attached:false`）时快照只有 EMPTY_SNAPSHOT：没有可对账的画面
  if (snapshot.attached === false) return null
  return normalize(snapshot)
}

/** 两个状态在画面上是否一样（签名） */
export function signature(state) {
  return JSON.stringify(state)
}

/**
 * 模拟一个动作。不改入参，返回 `{ state, changed }`。
 *
 * 只有**能从快照确认**的动作才判"没变"；其余（含本文件不认识的）一律"会变"。
 */
export function applyAction(state, action) {
  const p = (action && action.params) || {}
  const name = action && action.action
  const cur = state
  const toggle = (key, value) => {
    if (value === undefined) return null
    if (cur[key] === undefined) return null
    return { state: { ...cur, [key]: value }, changed: cur[key] !== value }
  }
  switch (name) {
    case 'setQuantumNumbers': {
      const next = { ...cur }
      let changed = false
      for (const k of ['n', 'l', 'm']) {
        if (p[k] === undefined) continue
        if (cur[k] === undefined) return { state: cur, changed: true }
        if (cur[k] !== p[k]) { next[k] = p[k]; changed = true }
      }
      return { state: next, changed }
    }
    case 'setNuclearCharge': return toggle('nuclearCharge', p.z) || { state: cur, changed: true }
    case 'setWavefunctionMode': return toggle('wavefunction', p.mode) || { state: cur, changed: true }
    case 'setRenderMode': return toggle('render', p.mode) || { state: cur, changed: true }
    case 'setPsiCriterion': return toggle('psiCriterion', p.criterion) || { state: cur, changed: true }
    case 'setIsosurfaceLevel': return toggle('levelFraction', p.fraction) || { state: cur, changed: true }
    case 'setParticleCount': return toggle('pointCount', p.count) || { state: cur, changed: true }
    case 'setAngularView': return toggle('angularWhich', p.which) || { state: cur, changed: true }
    case 'setViewTarget': return toggle('viewTarget', p.target) || { state: cur, changed: true }
    case 'setSectionPlane': return toggle('plane', p.plane) || { state: cur, changed: true }
    case 'setSectionMode': return toggle('sectionMode', p.mode) || { state: cur, changed: true }
    case 'showRadial': {
      if (!Array.isArray(p.which)) return { state: cur, changed: true }
      const next = p.which.slice().sort().join('|')
      if (cur.radial === undefined) return { state: cur, changed: true }
      return { state: { ...cur, radial: next }, changed: next !== cur.radial }
    }
    case 'setAutoRotate': return toggle('autoRotate', !!p.on) || { state: cur, changed: true }
    case 'setAxesVisible': return toggle('axesVisible', p.visible !== false) || { state: cur, changed: true }
    case 'setChartTerm': {
      const want = (p.term === 'super' || p.term == null) ? 'super' : p.term
      if (cur.chartTerm === undefined) return { state: cur, changed: true }
      return { state: { ...cur, chartTerm: want }, changed: cur.chartTerm !== want }
    }
    case 'setRelPhase': return toggle('relPhase', p.phase) || { state: cur, changed: true }
    /**
     * 叠加态：快照只给 `isSuperposition`（有没有），不给具体分量表。
     * ⇒ 从"有"到"有"的变化（换一组分量）**证明不了**，交给下面的默认分支"会变"。
     */
    case 'clearSuperposition':
      if (cur.isSuperposition === false) return { state: cur, changed: false }
      return { state: { ...cur, isSuperposition: false }, changed: true }
    default:
      // setRadialMarks / setFormulaHighlight / focusChart / resetCamera / resetSectionView /
      // setSuperposition / animateIsosurfaceLevel / restoreState / recomputeOnly / 未知动作
      return { state: cur, changed: true }
  }
}

/**
 * 承诺规则（旁白说了 ⇒ 必须有对应动作）。
 * ★ 轨道的说法五花八门（"标出峰位""把 R 曲线打开"），这里只收**高信号**一类：
 *   高亮/标出。误报会逼模型改本来正确的演示，比漏报更伤 —— 所以不把"播放/演示"
 *   这类几乎每句都有的词收进来（轨道模块也没有一个笼统的"播放"动作）。
 */
export const ORBIT_PROMISE_RULES = [
  {
    id: 'highlight',
    pattern: /高亮|点亮|标出|标亮|突出|highlight|mark/i,
    needs: ['setRadialMarks', 'setFormulaHighlight'],
  },
]

export function createSceneSemantics() {
  return {
    stateFromSnapshot,
    signature,
    applyAction,
    promiseRules: ORBIT_PROMISE_RULES,
  }
}

export default {
  stateFromSnapshot, signature, applyAction, createSceneSemantics, ORBIT_PROMISE_RULES,
}
