/**
 * characterTableTools.js — 特征标表的**查询层**（给智能体工具用）
 *
 * ---------------------------------------------------------------------------
 * 为什么要有这一层（而不是让模型背表）
 * ---------------------------------------------------------------------------
 * `characterTables.js` 里本来就有 44 张真表，但它是**数据**：模型拿不到它，
 * 只能凭记忆回答"BF₃ 的 E′ 是不是红外活性""CH₄ 的 4 个 σ 键约化成什么"。
 * 2026-12-01 的 30 题评测里模块二 #4/#5/#8/#9/#10 五题全靠模型背表——本次背对了，
 * 但这是不可依赖的运气（而且它自己在回答里写"特征标表数值不在知识库正文里"）。
 *
 * 本文件把那张数据表变成三个**可验证**的答案：
 *   · characterTableFor(group)           —— 群阶、共轭类、不可约表示与基函数
 *   · reduceRepresentation(group, chars) —— n_i = (1/h)Σ g·χ·χ_i 约化
 *   · selectionRuleFor(group, mode)      —— 红外 / 拉曼活性（含互斥规则是否适用）
 *
 * ★ 这一层刻意**不 import i18n**（与 engine/ 下其它文件一致）：返回的是数据与
 *   错误**类别**，文案由 tools.js 组装。这样它可以在 Node 里被纯数据断言，
 *   也不会因为字典没注册而让"算得对"这件事跟着坏掉。
 *
 * ★ 两个必须说清的数值细节：
 *   ① **群阶 h 从共轭类的大小求和**，不是 Σd²。因为本仓的表把某些复共轭的一维
 *      表示合并成了实二维 E（C3、C4、T…），那些群的 Σd² 会**大于**真实群阶
 *      （C3：1+4=5，而 h=3）。类大小写在类名前面（`2C3`、`3σv`），没有数字就是 1。
 *   ② 约化公式用的分母是 **Σ g·χ_i²（该不可约表示自身的模方）**，标准表里它
 *      恒等于 h，所以结果与教材的 (1/h)Σ g·χ·χ_i 完全一致；而 ① 里那种合并行
 *      的模方是 2h —— 用 h 硬除会把 E 的重数算成 2 倍。这一条在 C3 上会当场
 *      显形，故按模方归一，并在回执里把 valid 一并给出。
 */

import { CHARACTER_TABLES } from './characterTables.js'

/** 有限群的类名 → 类大小（'2C3' → 2，'σv' → 1） */
function classSize(label) {
  if (String(label).includes('∞')) return null
  const m = /^(\d+)/.exec(String(label).trim())
  return m ? Number(m[1]) : 1
}

/** 群符号归一：去空格/下划线，下标数字转普通数字（D₃h → D3h，T_d → Td） */
const SUBSCRIPTS = {
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4',
  '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
}
function normalizeSymbol(s) {
  return String(s == null ? '' : s)
    .replace(/[₀-₉]/g, (c) => SUBSCRIPTS[c] || c)
    .replace(/[_\s{}]/g, '')
    .trim()
}

/**
 * 查表（容忍大小写与常见写法）。
 * @returns {{key:string, table:Object}|null}
 */
function findTable(group) {
  const raw = normalizeSymbol(group)
  if (!raw) return null
  if (CHARACTER_TABLES[raw]) return { key: raw, table: CHARACTER_TABLES[raw] }
  const lower = raw.toLowerCase()
  for (const key of Object.keys(CHARACTER_TABLES)) {
    if (key.toLowerCase() === lower) return { key, table: CHARACTER_TABLES[key] }
  }
  return null
}

/** 拆分基函数串：**按顶层逗号切**，括号里的逗号不算（'(x,y)' 是一个整体） */
function splitTop(s) {
  const out = []
  let depth = 0
  let cur = ''
  for (const ch of String(s || '')) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  if (cur.trim()) out.push(cur)
  return out.map((x) => x.trim()).filter(Boolean)
}

/** 把一个基函数记号摊成单个函数名：'(x,y)' → ['x','y']；'x²+y²' → ['x²+y²'] */
function expandToken(tok) {
  const clean = String(tok).replace(/[()]/g, '').trim()
  return clean.split(',').map((x) => x.trim()).filter(Boolean)
}

/** 该不可约表示是否带 g / u 宇称（看标签末尾） */
function parityOf(label) {
  const s = String(label || '')
  if (/g$/.test(s)) return 'g'
  if (/u$/.test(s)) return 'u'
  return null
}

/**
 * 取一个点群的特征标表（结构化）。
 *
 * @param {string} group 群符号，如 'Td' / 'D3h' / 'C2v'
 * @returns {{group,order,classes,irreps,bases,coordinates,rotations,quadratic,
 *            quadraticByFunction,hasInversionCenter}|{error:'unknownGroup',available:string[]}}
 */
export function characterTableFor(group) {
  const found = findTable(group)
  if (!found) {
    return { error: 'unknownGroup', available: Object.keys(CHARACTER_TABLES).sort() }
  }
  const { key, table } = found
  const sizes = table.classes.map(classSize)
  const finite = sizes.every((n) => n != null)
  const order = finite ? sizes.reduce((a, b) => a + b, 0) : null
  const classes = table.classes.map((label, i) => ({ label, size: sizes[i] }))

  const irreps = table.irreps.map((ir) => ({
    label: ir.label,
    characters: ir.characters.map((c) => (typeof c === 'number' ? c : String(c))),
    dim: Number(ir.characters[0]),
    linear: ir.linear || '',
    quadratic: ir.quadratic || '',
    parity: parityOf(ir.label),
  }))

  // ---- 基函数：x/y/z 与 Rx/Ry/Rz 各属于哪个不可约表示 ----
  const coordinates = {}
  const rotations = {}
  for (const ir of irreps) {
    for (const tok of splitTop(ir.linear)) {
      for (const part of expandToken(tok)) {
        if (['x', 'y', 'z'].includes(part) && !coordinates[part]) coordinates[part] = ir.label
        if (['Rx', 'Ry', 'Rz'].includes(part) && !rotations[part]) rotations[part] = ir.label
      }
    }
  }
  // ---- 二次型：每个不可约表示带哪些二次函数 ----
  const quadratic = irreps
    .filter((ir) => ir.quadratic.trim())
    .map((ir) => {
      const functions = []
      for (const tok of splitTop(ir.quadratic)) for (const f of expandToken(tok)) functions.push(f)
      return { label: ir.label, functions }
    })
  const quadraticByFunction = {}
  for (const row of quadratic) {
    for (const f of row.functions) if (!quadraticByFunction[f]) quadraticByFunction[f] = row.label
  }

  const hasInversionCenter = table.classes.some((c) => String(c).trim() === 'i')

  return {
    group: key,
    order,
    classes,
    irreps,
    bases: irreps.map((ir) => ({
      label: ir.label,
      linear: ir.linear ? splitTop(ir.linear).flatMap(expandToken) : [],
      quadratic: ir.quadratic ? splitTop(ir.quadratic).flatMap(expandToken) : [],
    })),
    coordinates,
    rotations,
    quadratic,
    quadraticByFunction,
    hasInversionCenter,
  }
}

/**
 * 约化一个可约表示：n_i = (Σ_C g_C·χ(C)·χ_i(C)) / (Σ_C g_C·χ_i(C)²)。
 *
 * ★ 标准表里分母 = h，所以这条就是教材的 n_i = (1/h)Σ g·χ·χ_i；
 *   写成分母形式是为了兼容"复共轭合并成实 E"的那几张表（见文件头）。
 *
 * @param {string} group
 * @param {number[]} characters 与类的顺序一一对应的特征标（个数必须等于类数）
 * @returns {{group,order,decomposition,all,valid,totalDim}|{error:string,...}}
 */
export function reduceRepresentation(group, characters) {
  const info = characterTableFor(group)
  if (info.error) return info
  if (info.order == null) {
    return { error: 'infiniteGroup', group: info.group }
  }
  if (!Array.isArray(characters)) {
    return { error: 'badCharacters', expected: info.classes.length }
  }
  if (characters.length !== info.classes.length) {
    return { error: 'badLength', expected: info.classes.length, got: characters.length, classes: info.classes.map((c) => c.label) }
  }
  const chi = []
  for (let i = 0; i < characters.length; i++) {
    const v = Number(characters[i])
    if (!Number.isFinite(v)) return { error: 'badCharacters', index: i + 1 }
    chi.push(v)
  }

  const sizes = info.classes.map((c) => c.size)
  const rows = info.irreps.map((ir) => {
    const row = ir.characters.map(Number)
    let num = 0
    let den = 0
    for (let i = 0; i < row.length; i++) {
      num += sizes[i] * chi[i] * row[i]
      den += sizes[i] * row[i] * row[i]
    }
    const n = den === 0 ? 0 : num / den
    return { label: ir.label, dim: ir.dim, n }
  })
  // 特征标若不是合法表示，n 会是非整数甚至负数 —— 不硬凑整数，如实标 valid:false
  const rounded = rows.map((r) => ({
    ...r,
    n: Math.abs(r.n - Math.round(r.n)) < 1e-6 ? Math.round(r.n) : Number(r.n.toPrecision(10)),
  }))
  const valid = rounded.every((r) => Number.isInteger(r.n) && r.n >= 0)
  const decomposition = rounded.filter((r) => r.n !== 0)
  const totalDim = decomposition.reduce((a, r) => a + r.n * r.dim, 0)
  return {
    group: info.group,
    order: info.order,
    decomposition,
    all: rounded,
    valid,
    totalDim,
  }
}

/** 线性基函数里是否有 x / y / z（注意 Rx/Ry/Rz 是**旋转**，不算电偶极） */
function hasDipoleBasis(ir) {
  for (const tok of splitTop(ir.linear)) {
    for (const part of expandToken(tok)) {
      if (part.startsWith('R')) continue
      if (['x', 'y', 'z'].includes(part)) return true
    }
  }
  return false
}

/** 二次型基函数是否非空（拉曼活性判据） */
function hasQuadraticBasis(ir) {
  return splitTop(ir.quadratic).length > 0
}

/**
 * 红外 / 拉曼选择定则。
 *
 * 判据（标准群论结论）：
 *   · 红外活性 ⇔ 该不可约表示的**线性基**含 x、y、z 之一（电偶极算符的分量）；
 *   · 拉曼活性 ⇔ 该不可约表示的**二次型基**非空（极化率张量的分量）；
 *   · 互斥规则只在**有对称中心 i** 的群里成立：g 振动只拉曼、u 振动只红外。
 *     无 i 的群（如 D3h、Td）里同一个不可约表示可以同时红外与拉曼活性，
 *     这不是"规则失效"，而是它本来就不适用于没有反演中心的分子。
 *
 * @param {string} group
 * @param {'ir'|'raman'} mode
 * @returns {{group,mode,active,inactive,hasInversionCenter,mutualExclusionApplies}|{error:string,...}}
 */
export function selectionRuleFor(group, mode) {
  const info = characterTableFor(group)
  if (info.error) return info
  const m = String(mode == null ? '' : mode).toLowerCase()
  if (m !== 'ir' && m !== 'raman') {
    return { error: 'badMode', got: String(mode == null ? '' : mode) }
  }
  const pick = m === 'ir' ? hasDipoleBasis : hasQuadraticBasis
  const active = []
  const inactive = []
  for (const ir of info.irreps) {
    const row = { label: ir.label, dim: ir.dim, parity: ir.parity }
    if (pick(ir)) active.push(row)
    else inactive.push(row)
  }
  return {
    group: info.group,
    mode: m,
    active,
    inactive,
    hasInversionCenter: info.hasInversionCenter,
    // ★ 互斥规则的适用条件是"有对称中心"，不是"有 σh"也不是"有 g/u 标签"
    mutualExclusionApplies: info.hasInversionCenter,
  }
}

export default { characterTableFor, reduceRepresentation, selectionRuleFor }
