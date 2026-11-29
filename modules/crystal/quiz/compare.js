/**
 * compare.js — 「对比题」：把**两块晶体**的差异做成一道「分别是什么」型选择题
 *
 * 为什么单独一个文件，而不是塞进 `index.js`：
 *   出题引擎（index.js）负责的是"题目怎么入库、怎么脱敏、怎么判分"，它对**题型**
 *   一无所知；`templates.js`（数据题）与 `concept.js`（概念题）各管一种构造方式。
 *   对比题是第三种构造方式——它的题干与选项都由**两块晶体的数据**拼出来，
 *   与"单晶体 + 计算模板"不同，故分出来，免得 index.js 继续长。
 *
 * ★ 为什么答案可以由程序算定（这是它敢出的唯一理由）：
 *   题干问的是"两块晶体在某维度上分别是什么"，两边的值**直接取自晶体数据文件**；
 *   正确项就是把两个值按 A/B 原样写下来。程序不生成知识，只做**配对与呈现**，
 *   因此答案物理上不可能算错——与通道 A 的数值题同一条底线。
 *
 * ★ 维度优先级（latticeType > coordination > spaceGroup > structuralUnit >
 *   crystalSystem）是教学判断：点阵型式与配位数是学生最容易混、也最能看出
 *   "两块晶体到底差在哪"的两个维度；晶系往往相同（都是 cubic），排在最后只是兜底。
 *
 * ★ 干扰项的三个方向都对应真实错法（不是随机凑数）：
 *   · 互换          → 把两块晶体的值记反了（最常见）；
 *   · 都说成 a 的值 → 只记住第一块，第二块照抄（"混同"）；
 *   · 都说成 b 的值 → 只记住第二块，反过来把 b 的值安在 a 头上。
 *   四选项互不相同由**构造**保证（两边的值不同才会有这道题），另有去重/换说法的兜底。
 */

import { t } from '../i18n-live.js'
import { buildPresetView } from './preset-view.js'

/**
 * 可出题的维度（顺序即优先级）。
 *
 * `field` 是晶体数据里的字段名；`kp` 按需求映射到知识点，用于：
 *   · 题目的 `kp`（掌握度、推荐、过滤器都靠它）
 *   · `buildPresetView`（"去看结构"时该打开哪几层）
 */
export const COMPARE_DIMENSIONS = [
  { field: 'latticeType', labelKey: 'crystal.t.compareQuiz.dim.latticeType', kp: 'crystal:C1' },
  { field: 'coordination', labelKey: 'crystal.t.compareQuiz.dim.coordination', kp: 'crystal:C4' },
  { field: 'spaceGroup', labelKey: 'crystal.t.compareQuiz.dim.spaceGroup', kp: 'crystal:C6' },
  { field: 'structuralUnit', labelKey: 'crystal.t.compareQuiz.dim.structuralUnit', kp: 'crystal:C1' },
  { field: 'crystalSystem', labelKey: 'crystal.t.compareQuiz.dim.crystalSystem', kp: 'crystal:C1' },
]

/**
 * 选项的几种说法。
 * ★ 为什么要有多种：自校验要求四个选项互不相同；正常情况（两边的值不同）下
 *   四种组合天然不同，但**换一种说法**是"去重"的合法出路——比丢掉一个选项
 *   （只剩 3 个，自校验直接不过）更稳。三种说法的语义完全一致，只是标点不同。
 */
const OPTION_KEYS = [
  'crystal.t.compareQuiz.option',
  'crystal.t.compareQuiz.optionPlain',
  'crystal.t.compareQuiz.optionColon',
]

/** 取某个维度的值：数据缺失统一成空串，避免 undefined 进题干/选项 */
function valueOf(data, field) {
  const v = data && data[field]
  return v == null ? '' : String(v).trim()
}

/** 去空白比较：只有"真的不同"才值得出题（两个值只差空格不算差异） */
function normalized(v) {
  return String(v == null ? '' : v).replace(/\s+/g, '')
}

/**
 * 与 templates.js / concept.js 同款的线性同余洗牌。
 * ★ 种子可复现：同一道题的选项顺序要能由种子唯一确定，重放/排查时才有意义。
 *   答案下标**由洗牌后的 order 反查得到**（正确项洗牌前恒在下标 0），
 *   不允许"洗牌后凭印象重填答案"——那是这类代码最常见的错。
 */
function shuffleWithSeed(items, seed) {
  const out = items.slice()
  let s = (Number(seed) || 1) >>> 0
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0
    const j = s % (i + 1)
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

/**
 * 构造一道对比题。
 *
 * @param {Object}   opts
 * @param {string}   opts.a        第一块晶体 id
 * @param {string}   opts.b        第二块晶体 id
 * @param {Function} opts.loadData (id) => 晶体数据
 * @param {number}   [opts.seed]   洗牌种子
 * @returns {Object} 完整题目（**含答案与 presetView**，由引擎决定怎么脱敏/入库）或 { error }
 */
export function buildCompareQuestion(opts = {}) {
  const { a, b, loadData, seed } = opts
  if (typeof loadData !== 'function') {
    return { error: t('crystal.t.compareQuiz.noLoader') }
  }
  // ★ 具体报错：学生/模型能照着改的错，不要只说"参数不对"
  if (!a || !b) {
    return { error: t('crystal.t.compareQuiz.needTwo') }
  }
  if (String(a) === String(b)) {
    return { error: t('crystal.t.compareQuiz.same', { p1: a }) }
  }
  const A = loadData(a)
  const B = loadData(b)
  if (!A) return { error: t('crystal.t.compareQuiz.noData', { p1: a }) }
  if (!B) return { error: t('crystal.t.compareQuiz.noData', { p1: b }) }

  // ---- 挑一个**两边确实不同**的维度（按教学优先级）----
  const dim = COMPARE_DIMENSIONS.find(
    (d) => normalized(valueOf(A, d.field)) !== normalized(valueOf(B, d.field)),
  )
  if (!dim) {
    return { error: t('crystal.t.compareQuiz.noDiff') }
  }
  const av = valueOf(A, dim.field)
  const bv = valueOf(B, dim.field)
  const nameA = String(A.name || A.formula || a)
  const nameB = String(B.name || B.formula || b)
  const label = t(dim.labelKey)

  // ---- 题干：两块晶体 + 维度 ----
  const stem = t('crystal.t.compareQuiz.stem', { a: nameA, b: nameB, dim: label })

  /**
   * 四个**语义**候选（正确项固定在第 0 个，洗牌后再反查它的下标）。
   *
   * 注意 `va/vb` 是"选项上写的值"，不是"晶体真正的值"——干扰项正是靠对调它们造出来的。
   */
  const candidates = [
    { kind: 'correct', va: av, vb: bv },   // A 是 a 值，B 是 b 值
    { kind: 'swap', va: bv, vb: av },      // 互换：把两块的值记反
    { kind: 'sameA', va: av, vb: av },     // 混同：都说成 a 的值
    { kind: 'sameB', va: bv, vb: bv },     // 反过来的混同：把 b 的值说成 a 的值
  ]

  // ---- 选项去重（自校验第 ② 项的硬要求：四个选项必须互不相同）----
  const used = new Set()
  const raw = candidates.map((c, i) => {
    let text = null
    for (const key of OPTION_KEYS) {
      const cand = t(key, { a: c.va, b: c.vb, na: nameA, nb: nameB })
      if (!used.has(normalized(cand))) { text = cand; break }
    }
    if (text == null) {
      // 极端兜底：给一个带编号的说法，绝不允许"去重后只剩 3 个选项"
      let n = i + 1
      do {
        text = t('crystal.t.compareQuiz.optionFallback', { a: c.va, b: c.vb, n })
        n += 1
      } while (used.has(normalized(text)))
    }
    used.add(normalized(text))
    return { text, kind: c.kind }
  })

  // ---- 打乱并记录答案下标 ----
  const order = shuffleWithSeed(raw.map((_, i) => i), seed)
  const options = order.map((i) => ({
    text: raw[i].text,
    /**
     * 错因：对比题的四类错项都是"张冠李戴"，没有一条现成错因能准确覆盖所有维度，
     * 故**如实留空**——`check()` 会退回通用错因 `E-UNC`，给出"回结构上重看"的
     * 诊断，而不是硬套一条不对症的原因（错因错了，诊断动作就会指错方向）。
     */
    errorCause: null,
  }))
  const answerIndex = order.indexOf(0)

  // ---- 解析：程序生成一句话，讲清两边的值（不依赖模板措辞）----
  const explanation = t('crystal.t.compareQuiz.explain', {
    a: nameA, b: nameB, dim: label, av, bv,
  })

  // ---- 答后"去看结构"的预设观察状态（按维度对应的知识点开图层）----
  // ★ 它是**揭示答案**的（如 C1 开点阵点），只能留在题库里，绝不进给模型的回执
  //   （`toModelView` 会据此剥掉，见 quiz/index.js）。
  let presetView = null
  try { presetView = buildPresetView(dim.kp, { crystalId: a }) } catch (e) { presetView = null }

  return {
    kp: dim.kp,
    topic: 'compare',
    difficulty: 'core',
    stem,
    options,
    answerIndex,
    answerText: raw[0].text,
    // ★ 与概念题一致：答案文本也存进 answerValue。selfCheck 的**数值**量级/解析校验
    //   只对 `typeof answerValue === 'number'` 生效，文本答案天然跳过（见 selfcheck.js）。
    answerValue: raw[0].text,
    answerKind: 'compare',
    explanation,
    crystalId: a,
    presetView,
    source: 'compare',
    /** 供调试/测试核对：这道题实际考的是哪两块晶体的哪个维度 */
    compare: {
      a: { id: a, name: nameA, value: av },
      b: { id: b, name: nameB, value: bv },
      dimension: dim.field,
    },
  }
}

export default { buildCompareQuestion, COMPARE_DIMENSIONS }
