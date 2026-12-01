/**
 * scene-semantics.js — 点群模块的「可见状态模型」（给演示对账用）
 *
 * 中枢的演示守卫（`packages/agent-core/core/step-audit.js`）只实现流程：
 * 逐步模拟、剪掉零变化的步、查"说了没做"。**什么算可见变化**是模块知识，
 * 由这里注入（`facade.sceneSemantics`，契约的可选项）。
 *
 * ★ 保守优先：快照里没有的状态（原子选中后的高亮细节、动画进度…）一律按
 *   "会改变画面"处理。剪错一步的代价是演示少了一步，而模型完全无从察觉；
 *   留一个可能冗余的动作只是少省一次点击。
 * ★ 纯函数、无 DOM / i18n：Node 测试直接 import。
 */

/** 字段名来自 `facade.getSnapshot()` 的显示状态（顶层标量，见那里的说明） */
const STATE_FIELDS = [
  'exampleId', 'showSymmetry', 'showLabels', 'showAux', 'showAtomLabels',
  'hidden', 'selectedAtomKey', 'playingKey', 'language',
]

function normalize(snapshot) {
  const out = {}
  for (const k of STATE_FIELDS) out[k] = snapshot[k]
  // 快照里的 hiddenElements 是**排序后逗号连接**的字符串；这里按集合语义比较
  const hidden = String(snapshot.hiddenElements || '')
  out.hidden = hidden ? hidden.split(',').filter(Boolean).sort().join(',') : ''
  return out
}

/** 快照 → 可见状态；null = 没有可对照的状态（调用方保留原动作） */
export function stateFromSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return null
  if (snapshot.module && snapshot.module !== 'symmetry') return null
  return normalize(snapshot)
}

function signature(state) {
  return JSON.stringify(state)
}

/** 从一个逗号连接的 hidden 串里加/删一个 key */
function withKey(hidden, key, visible) {
  const set = new Set(String(hidden || '').split(',').filter(Boolean))
  if (visible) set.delete(key); else set.add(key)
  return [...set].sort().join(',')
}

/**
 * 模拟一个动作（不改入参）。
 *
 * @returns {{state:Object, changed:boolean}}
 */
export function applyAction(state, action) {
  const p = (action && action.params) || {}
  const name = action && action.action
  const cur = state
  const setField = (key, value, normalizeValue) => {
    if (value === undefined) return { state: cur, changed: true }
    const v = normalizeValue ? normalizeValue(value) : value
    return { state: { ...cur, [key]: v }, changed: cur[key] !== v }
  }
  switch (name) {
    case 'loadExample':
      return setField('exampleId', p.id)
    case 'setSymmetryVisible':
      return setField('showSymmetry', p.visible)
    case 'setLabelsVisible':
      return setField('showLabels', p.visible)
    case 'setAuxVisible':
      return setField('showAux', p.visible)
    case 'setAtomLabelsVisible':
      return setField('showAtomLabels', p.visible)
    case 'setElementVisible': {
      if (!p.key) return { state: cur, changed: true }
      const next = withKey(cur.hidden, p.key, p.visible)
      return { state: { ...cur, hidden: next }, changed: next !== cur.hidden }
    }
    case 'setAllElementsVisible': {
      // "全显"在 hidden 为空时确实是空操作；"全隐"需要知道全部 key（快照里没有）⇒ 按会变
      if (p.visible && cur.hidden === '') return { state: cur, changed: false }
      return { state: { ...cur, hidden: '' }, changed: true }
    }
    case 'playOperation':
      // 动画本身一定看得见（同一操作连播两次靠 playToken 递增，快照里也带着）
      return { state: { ...cur, playingKey: p.key }, changed: true }
    case 'stopAnimation':
      if (!cur.playingKey) return { state: cur, changed: false }
      return { state: { ...cur, playingKey: null }, changed: true }
    case 'selectAtom':
      return setField('selectedAtomKey', p.key === undefined ? null : p.key)
    case 'setLanguage':
      return setField('language', p.lang)
    default:
      return { state: cur, changed: true }
  }
}

/**
 * 承诺规则。
 * ★ 只收**高信号**说法：高亮/点亮、播放某个操作、"只留"某一类元素。
 *   误报会逼模型改本来正确的演示，比漏报更伤。
 */
export const SYMMETRY_PROMISE_RULES = [
  {
    id: 'highlight',
    pattern: /高亮|点亮|标亮|突出|highlight/i,
    needs: ['selectAtom'],
  },
  {
    id: 'playOperation',
    pattern: /播放[^。；;！？]{0,12}(操作|C[0-9₂₃₄]|σ|S[0-9]|反演|旋转|反映|轴|面)/,
    needs: ['playOperation'],
  },
  {
    id: 'onlyOne',
    pattern: /只留|只显示|只保留|仅显示|仅保留/,
    needs: ['setElementVisible', 'setAllElementsVisible', 'setSymmetryVisible'],
  },
]

export function createSceneSemantics() {
  return {
    stateFromSnapshot,
    signature,
    applyAction,
    promiseRules: SYMMETRY_PROMISE_RULES,
  }
}

export default {
  stateFromSnapshot, signature, applyAction, createSceneSemantics, SYMMETRY_PROMISE_RULES,
}
