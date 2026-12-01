/**
 * orbitalCombination.js —— 两中心轨道组合（ψ_A ± ψ_B）的**逐操作特征标**与不可约表示
 *
 * ---------------------------------------------------------------------------
 * 为什么要有这一层
 * ---------------------------------------------------------------------------
 * 2026-12-01 的 30 题复评里，m2q4（C₂ᵥ 中两个 O 的 2p_x 组成 ψ_A − ψ_B）把答案
 * 判成了 B₁（教材 A₂）。它的约化 Γ=(2,0,0,−2)=A₂⊕B₁ 是对的，错的只有最后一步：
 * 只算了"两个中心互换"，漏了 C₂ 绕 z 转 180° 使 **p_x → −p_x**。
 *
 * 这类错误靠"再背一条结论"是防不住的，因为符号来自**两个独立来源的乘积**：
 *   ① 中心上的轨道在操作下变成 ±它自己（p_x 在 C₂ 下翻号）；
 *   ② 操作把 A、B 两个中心互换（反对称组合再翻一次号）。
 * 本文件把这两步都算出来并逐操作列出，最后与 `getCharacterTable` 的特征标行
 * 逐项比对，得到不可约表示 —— 不是查表，也不是让模型心算。
 *
 * ---------------------------------------------------------------------------
 * 约定（必须写清，否则"同一道题"会因取向不同得到不同 species）
 * ---------------------------------------------------------------------------
 * · 坐标：z 轴是主轴；分子平面为 yz 面（与教材里 H₂O / NO₂ 的 C₂ᵥ 约定一致）；
 *   p_x 垂直于分子平面，p_y 在平面内、垂直于主轴，p_z 沿主轴。
 * · 两个等价中心 A、B 位于 **y 轴**上（±y），即 A–B 连线在分子平面内。
 *   可用 `axis` 参数改成 x / z；群操作若把 A 映到 A、B 之外的位置，则这对中心
 *   在该群里根本不成其为二元轨道，如实报错（而不是硬套一个 species）。
 * · 只支持"两个中心上放**同一种**轨道"（a 与 b 必须相同）；不同轨道之间的组合
 *   不是这套置换论证能处理的，如实拒绝。
 * · 支持的点群：C1 / Ci / Cs / C2 / C2h / C2v / D2 / D2h（都是阿贝尔群，
 *   每个不可约表示一维，单条 p/d 轨道有确定的 species）。非阿贝尔群里 p_x、p_y
 *   简并成 E，单条轨道没有确定的不可约表示 —— 那种情况应改用 `reduceRep`。
 *
 * ★ 与 engine/ 下其它文件一致：本文件**不 import i18n**，错误只返回类别码，
 *   文案由 tools.js 组装。这样可在 Node 里做纯数据断言。
 */
import { characterTableFor, reduceRepresentation } from './characterTableTools.js'

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1]
const diag = (a, b, c) => [a, 0, 0, 0, b, 0, 0, 0, c]

/**
 * 群操作的**标准取向**代表元（每类一个）。
 * ★ 顺序必须与 `characterTables.js` 里该群的 classes 顺序**逐项一致** ——
 *   否则特征标会对错列，而结果仍会"匹配"到某个不可约表示（静默错位）。
 */
const GROUP_OPS = {
  C1: [
    { label: 'E', matrix: I },
  ],
  Ci: [
    { label: 'E', matrix: I },
    { label: 'i', matrix: diag(-1, -1, -1) },
  ],
  Cs: [
    { label: 'E', matrix: I },
    { label: 'σh', matrix: diag(1, 1, -1) },      // 镜面 = xy 面（z → −z）
  ],
  C2: [
    { label: 'E', matrix: I },
    { label: 'C2', matrix: diag(-1, -1, 1) },      // 主轴 = z
  ],
  C2h: [
    { label: 'E', matrix: I },
    { label: 'C2', matrix: diag(-1, -1, 1) },
    { label: 'i', matrix: diag(-1, -1, -1) },
    { label: 'σh', matrix: diag(1, 1, -1) },
  ],
  C2v: [
    { label: 'E', matrix: I },
    { label: 'C2', matrix: diag(-1, -1, 1) },
    { label: 'σv(xz)', matrix: diag(1, -1, 1) },   // 垂直于分子平面
    { label: 'σv(yz)', matrix: diag(-1, 1, 1) },   // 分子平面
  ],
  D2: [
    { label: 'E', matrix: I },
    { label: 'C2(z)', matrix: diag(-1, -1, 1) },
    { label: 'C2(y)', matrix: diag(-1, 1, -1) },
    { label: 'C2(x)', matrix: diag(1, -1, -1) },
  ],
  D2h: [
    { label: 'E', matrix: I },
    { label: 'C2(z)', matrix: diag(-1, -1, 1) },
    { label: 'C2(y)', matrix: diag(-1, 1, -1) },
    { label: 'C2(x)', matrix: diag(1, -1, -1) },
    { label: 'i', matrix: diag(-1, -1, -1) },
    { label: 'σ(xy)', matrix: diag(1, 1, -1) },
    { label: 'σ(xz)', matrix: diag(1, -1, 1) },
    { label: 'σ(yz)', matrix: diag(-1, 1, 1) },
  ],
}

/**
 * 轨道 → 多项式（单色项 [x^a y^b z^c, 系数]）。
 * ★ 用**多项式**而不是写死"每个操作下的符号"：符号由操作矩阵作用在坐标上算出来，
 *   这样 d_z² = 2z² − x² − y² 这类组合的符号不需要另抄一份表。
 */
const ORBITALS = {
  s: [[[0, 0, 0], 1]],
  p_x: [[[1, 0, 0], 1]],
  p_y: [[[0, 1, 0], 1]],
  p_z: [[[0, 0, 1], 1]],
  d_z2: [[[2, 0, 0], -1], [[0, 2, 0], -1], [[0, 0, 2], 2]],
  'd_x2-y2': [[[2, 0, 0], 1], [[0, 2, 0], -1]],
  d_xy: [[[1, 1, 0], 1]],
  d_xz: [[[1, 0, 1], 1]],
  d_yz: [[[0, 1, 1], 1]],
}

const ORBITAL_ALIASES = {
  s: 's',
  px: 'p_x', py: 'p_y', pz: 'p_z',
  dz2: 'd_z2',
  'dx2-y2': 'd_x2-y2', dx2y2: 'd_x2-y2',
  dxy: 'd_xy', dxz: 'd_xz', dyz: 'd_yz',
}

const AXES = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
}

const SUPPORTED = Object.keys(GROUP_OPS)

const SUBSCRIPTS = {
  0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄',
  5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉',
}

/** 数字 → Unicode 下标（A2 → A₂；工具回执里给人看的一行结论用） */
export function subscript(n) {
  return String(n).split('').map((c) => SUBSCRIPTS[c] || c).join('')
}

/** 归一化轨道记号：'p_x' / 'px' / 'P_X' / 'd_z²' 都收 */
export function normalizeOrbital(label) {
  if (typeof label !== 'string') return null
  const s = label.trim().toLowerCase()
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => String('⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c)))
    .replace(/[−–—]/g, '-')
    .replace(/[\s_^{}]/g, '')
  return ORBITAL_ALIASES[s] || null
}

/** 3×3 矩阵乘 3 维向量（行优先，与 operations.js 同一约定） */
function apply(m, v) {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ]
}

function near(a, b) {
  return Math.abs(a - b) < 1e-9
}

/**
 * 单中心轨道在一个群操作下的符号。
 * 对本文支持的阿贝尔群（操作矩阵都是带符号的对角阵），
 * f → d_x^a·d_y^b·d_z^c · f；若多项式各项符号不一致，说明该轨道不是一维
 * （与同 l 的其它轨道简并），如实报错而不是硬给一个 species。
 */
function orbitalSign(orbital, matrix) {
  let sign = null
  for (const [exp, coeff] of ORBITALS[orbital]) {
    const s = Math.pow(matrix[0], exp[0])
      * Math.pow(matrix[4], exp[1])
      * Math.pow(matrix[8], exp[2])
    if (sign == null) sign = s
    else if (!near(sign, s)) return { error: 'degenerateOrbital', sign: null }
  }
  return { sign: sign == null ? 1 : Math.round(sign) }
}

/** 特征标向量 → 特征标表里的不可约表示（逐项比对，不猜） */
function matchIrrep(info, characters) {
  for (const ir of info.irreps) {
    const row = ir.characters.map(Number)
    if (row.length !== characters.length) continue
    if (row.every((v, i) => near(v, characters[i]))) return ir
  }
  return null
}

function signedText(n) {
  return (n < 0 ? '−' : '+') + Math.abs(n)
}

/**
 * 两个等价中心（A、B 在 `axis` 上，±方向）在一个操作下的交换符号：
 * 保持 → +1；互换 → −1；映到第三处 → null（该群没有这对二元轨道）。
 */
function swapSign(matrix, axisVec) {
  const p = apply(matrix, axisVec)
  if (near(p[0], axisVec[0]) && near(p[1], axisVec[1]) && near(p[2], axisVec[2])) return 1
  if (near(p[0], -axisVec[0]) && near(p[1], -axisVec[1]) && near(p[2], -axisVec[2])) return -1
  return null
}

/** 组合的字符：plus 时对称组合在交换下不变 ⇒ χ=χ_orb；minus 时交换再乘 −1 */
function combinationCharacters(orbChars, swapSigns, op) {
  return orbChars.map((c, i) => (op === 'minus' ? c * swapSigns[i] : c))
}

/** 求 (group, orbital, op) 的不可约表示标签；失败返回 null（供 alternatives 用） */
function pairIrrep(info, ops, orbital, axisVec, op) {
  const orbChars = []
  const swapSigns = []
  for (const g of ops) {
    const sg = orbitalSign(orbital, g.matrix)
    if (sg.error) return null
    const sw = swapSign(g.matrix, axisVec)
    if (sw == null) return null
    orbChars.push(sg.sign)
    swapSigns.push(sw)
  }
  const chars = combinationCharacters(orbChars, swapSigns, op)
  const ir = matchIrrep(info, chars)
  return ir ? ir.label : null
}

/**
 * 两中心组合的主入口。
 *
 * @param {Object} p
 * @param {string} p.group 点群符号（C2v / C₂ᵥ / c2v 都可）
 * @param {string} p.a     中心 A 上的轨道（p_x / p_y / p_z / s / d_z2 …）
 * @param {string} p.b     中心 B 上的轨道（必须与 a 相同）
 * @param {'plus'|'minus'} p.op  + 或 −
 * @param {'x'|'y'|'z'} [p.axis='y'] A–B 连线方向
 * @returns {Object|{error:string,...}}
 */
export function combineOrbitals(p = {}) {
  const groupRaw = p.group
  if (groupRaw == null || String(groupRaw).trim() === '') return { error: 'noGroup' }
  const info = characterTableFor(groupRaw)
  if (info.error) {
    return { error: 'unknownGroup', group: String(groupRaw), available: info.available }
  }
  if (info.order == null) return { error: 'infiniteGroup', group: info.group }

  const ops = GROUP_OPS[info.group]
  if (!ops) {
    return { error: 'unsupportedGroup', group: info.group, supported: SUPPORTED }
  }
  // 防御：群操作表的类顺序必须与特征标表一致（不一致会静默错列）
  if (ops.length !== info.classes.length
    || ops.some((g, i) => g.label !== info.classes[i].label)) {
    return {
      error: 'internalClassMismatch',
      group: info.group,
      expected: info.classes.map((c) => c.label),
      got: ops.map((g) => g.label),
    }
  }

  const a = normalizeOrbital(p.a)
  const b = normalizeOrbital(p.b)
  if (!a || !b) {
    return {
      error: 'badOrbital',
      a: p.a == null ? null : String(p.a),
      b: p.b == null ? null : String(p.b),
      available: Object.keys(ORBITALS),
    }
  }
  if (a !== b) return { error: 'differentOrbitals', a, b }

  const op = p.op === 'minus' ? 'minus' : p.op === 'plus' ? 'plus' : null
  if (!op) return { error: 'badOp', op: p.op == null ? null : String(p.op) }

  const axisName = p.axis == null ? 'y' : String(p.axis).toLowerCase()
  const axisVec = AXES[axisName]
  if (!axisVec) return { error: 'badAxis', axis: String(p.axis), available: Object.keys(AXES) }

  const orbChars = []
  const swapSigns = []
  const steps = []
  for (let i = 0; i < ops.length; i++) {
    const g = ops[i]
    const sg = orbitalSign(a, g.matrix)
    if (sg.error) {
      return { error: 'degenerateOrbital', group: info.group, orbital: a, operation: g.label }
    }
    const sw = swapSign(g.matrix, axisVec)
    if (sw == null) {
      return {
        error: 'notTwoCenter', group: info.group, axis: axisName, operation: g.label,
      }
    }
    orbChars.push(sg.sign)
    swapSigns.push(sw)
    // 反对称组合在 A↔B 互换时多一个 −1；对称组合不受交换影响
    const combSign = op === 'minus' ? sg.sign * sw : sg.sign
    steps.push({
      op: g.label,
      classSize: info.classes[i].size,
      orbitalSign: sg.sign,
      orbitalImage: a + ' → ' + (sg.sign < 0 ? '−' : '') + a,
      swapsCenters: sw < 0,
      swapSign: op === 'minus' ? sw : 1,
      combinationSign: combSign,
      equation: 'χ = ' + signedText(sg.sign) + ' × ' + signedText(op === 'minus' ? sw : 1)
        + ' = ' + signedText(combSign),
    })
  }

  const characters = combinationCharacters(orbChars, swapSigns, op)
  const ir = matchIrrep(info, characters)
  if (!ir) {
    return {
      error: 'notIrrep', group: info.group, characters,
    }
  }
  const orbitalIrrep = matchIrrep(info, orbChars)

  // 两中心对（不加 ±）本身是一个二维表示：保持时 2χ_orb，互换时迹为 0
  const pairCharacters = orbChars.map((c, i) => (swapSigns[i] < 0 ? 0 : 2 * c))
  const red = reduceRepresentation(info.group, pairCharacters)
  if (red.error) {
    return {
      error: 'pairReductionFailed', group: info.group, pairCharacters,
      reason: red.error,
    }
  }
  const pairText = red.decomposition
    .map((x) => (x.n === 1 ? '' : String(x.n)) + x.label)
    .join(' + ')

  // 同一群、同一轴下几个常见单中心轨道的 ± 组合结果（题目只说"p 轨道"时用来对照）
  const alternatives = []
  for (const orb of ['s', 'p_x', 'p_y', 'p_z']) {
    const plus = pairIrrep(info, ops, orb, axisVec, 'plus')
    const minus = pairIrrep(info, ops, orb, axisVec, 'minus')
    if (plus && minus) alternatives.push({ orbital: orb, plus, minus })
  }
  // 教材约定：题面未指定取向时默认 p_x（x ⊥ 分子平面，NO₂/H₂O 的标准取向）
  const defaultOrbital = 'p_x'
  const defaultIrrep = pairIrrep(info, ops, defaultOrbital, axisVec, op)

  return {
    group: info.group,
    order: info.order,
    classes: info.classes.map((c) => c.label),
    a,
    b,
    op,
    axis: axisName,
    combo: 'ψ_A ' + (op === 'plus' ? '+' : '−') + ' ψ_B',
    orbitalIrrep: orbitalIrrep ? orbitalIrrep.label : null,
    orbitalCharacters: orbChars,
    pairCharacters,
    pairReduction: {
      text: pairText,
      decomposition: red.decomposition,
      totalDim: red.totalDim,
      valid: red.valid,
    },
    characters,
    irrep: ir.label,
    irrepCharacters: ir.characters.map(Number),
    steps,
    alternatives,
    defaultOrbital,
    defaultIrrep,
    checks: {
      // ψ_A±ψ_B 的维数应为 1（一维组合）
      combinationDim: characters[0],
      // 两中心对的总维数 = 2
      pairDim: pairCharacters[0],
      pairReducesToDim: red.totalDim,
      charsMatchIrrep: true,
    },
  }
}

export default { combineOrbitals, normalizeOrbital, subscript, SUPPORTED_GROUPS: SUPPORTED }
