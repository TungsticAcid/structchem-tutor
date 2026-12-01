/**
 * calc.js — 通用计算的**纯函数**实现（供中枢工具 calc / solve 使用）
 *
 * ---------------------------------------------------------------------------
 * 为什么需要它（真机评测的直接结论）
 * ---------------------------------------------------------------------------
 * 2026-12-01 的 30 题评测里，m1q3（一维势箱）与 m3q7（热中子波长）两道题的思考原话是：
 *   「硬性禁令：一切数值必须来自 queryCrystal 或知识条目，禁止口算……工具没有计算能力」，
 * 之后整轮预算都耗在"到底能不能口算"的自我辩论上，正文一个字没有。
 *   ⇒ 提示词里"数值一律程序算"是对的（防幻觉），但**只说了禁止、没给出路**。
 * 本文件就是那条出路：模型把算式交给 calc，把矩阵交给 solve，数值由程序算。
 *
 * ---------------------------------------------------------------------------
 * 安全边界（**绝不 eval**）
 * ---------------------------------------------------------------------------
 * 求值器是自己写的词法 + 递归下降：
 *   · 只认数字、+ - * / ^、括号、逗号、白名单函数名与白名单常数名；
 *   · 任何别的东西（`process`、`.`、`[`、`=`、引号、分号……）在**词法阶段**就被拒；
 *   · 不构造 Function、不访问全局对象、不做属性访问 —— 即使表达式是恶意串，
 *     能发生的最坏情况是"返回一条语法错误"。
 * ★ 这条不是洁癖：工具参数是**模型生成的文本**，等价于不可信输入。用 eval 求值
 *   等于把任意代码执行权交给一段可能被提示注入的字符串。
 *
 * ★ 中文文案一律走 t()（本区字典在 packages/agent-core/i18n.js）：
 *   出错信息会作为 tool 结果回灌进**模型上下文**，不是 DOM，扫描替换够不着。
 */
import '../i18n.js'
import { t } from '../../i18n/index.js'

/**
 * 内置常数（CODATA 2018 值，SI）。
 * ★ 用**名字**而不是让模型背数字：m3q7 的 h、m_n、k 全在这里，
 *   模型只需要写 `h/sqrt(mn*k*373)`。
 * ★ `e` 是自然常数（exp/log 的底），基本电荷叫 `qe` —— 两者都用 e 会撞名，
 *   而"e 到底是 2.718 还是 1.6e-19"是模型最容易被扣分的地方。
 */
export const CALC_CONSTANTS = Object.freeze({
  pi: Math.PI,
  e: Math.E,
  h: 6.62607015e-34,        // J·s
  hbar: 1.054571817e-34,    // J·s
  me: 9.1093837015e-31,     // kg
  mn: 1.67492749804e-27,    // kg
  k: 1.380649e-23,          // J/K
  NA: 6.02214076e23,        // 1/mol
  c: 2.99792458e8,          // m/s
  qe: 1.602176634e-19,      // C
  eV: 1.602176634e-19,      // J（1 eV 的焦耳值）
  a0: 5.29177210903e-11,    // m
  R: 8.314462618,           // J/(mol·K)
})

/**
 * 白名单函数。
 * ★ 只收一元函数：多元函数（pow/min/max）会让"函数名 vs 常数名"的边界变模糊，
 *   而幂已经由 `^` 表达，min/max 在化学题里几乎用不到。
 */
const FUNCS = Object.freeze({
  sqrt: Math.sqrt,
  abs: Math.abs,
  exp: Math.exp,
  log: Math.log,          // 自然对数（与 Math.log 一致；log10 另有其名）
  ln: Math.log,
  log10: Math.log10,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
})

/** 表达式长度上限：正常算式几十个字符，600 足够；更长多半是模型写错了 */
const MAX_EXPR_LEN = 600
/** 括号/函数嵌套上限：防止畸形表达式把递归下降压爆栈 */
const MAX_DEPTH = 32
/** solve 支持的矩阵阶数上限：2×2/3×3 覆盖久期行列式，8×8 已远超手算范围 */
const MAX_MATRIX_N = 8

/** 计算器的可预期错误（带 i18n 键 + 变量），与程序缺陷区分开 */
class CalcError extends Error {
  constructor(key, vars) {
    super(key)
    this.key = key
    this.vars = vars || {}
  }
}

/**
 * 把模型常用的 Unicode 写法归一到 ASCII。
 * ★ 这一步是**体验**而不是宽容：模型经常把 `×`、`−`、`π` 直接写进表达式，
 *   不归一的话报"不认识的字符"，它只会换个写法再试一轮（白烧一次工具调用）。
 *   ★ 但除法 `÷` 与空格不在这里处理——空格交给词法器，避免把变量名粘在一起。
 */
function normalizeExpr(src) {
  return String(src)
    .replace(/[×·]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/[−–—]/g, '-')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/[，]/g, ',')
    .replace(/π/g, 'pi')
}

/** 词法分析：只产出 {t:'num'|'name'|'+'|...}，遇到白名单外的字符立刻报错 */
function tokenize(src) {
  const out = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) { i++; continue }
    if (/[0-9.]/.test(ch)) {
      // 单独的 `.` 不是数字（`process.exit` 这类串会走到这里）——按非法字符拒绝，
      // 而不是让 Number('.') 变成 NaN 之后报"不是合法数字"（后者对模型没有指导意义）
      if (ch === '.' && !/[0-9]/.test(src[i + 1] || '')) {
        throw new CalcError('agent.calc.err.char', { char: ch })
      }
      let j = i
      while (j < src.length && /[0-9.]/.test(src[j])) j++
      // 科学计数法：1.2e-3 / 6.02E23（e 后面必须有数字，否则 e 是自然常数）
      if (src[j] === 'e' || src[j] === 'E') {
        let k = j + 1
        if (src[k] === '+' || src[k] === '-') k++
        let d = k
        while (d < src.length && /[0-9]/.test(src[d])) d++
        if (d > k) j = d
      }
      const text = src.slice(i, j)
      const v = Number(text)
      if (!Number.isFinite(v)) throw new CalcError('agent.calc.err.number', { text })
      out.push({ t: 'num', v })
      i = j
      continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++
      out.push({ t: 'name', v: src.slice(i, j) })
      i = j
      continue
    }
    if ('+-*/^(),'.includes(ch)) { out.push({ t: ch }); i++; continue }
    throw new CalcError('agent.calc.err.char', { char: ch })
  }
  return out
}

/** 常数名查找：先精确，再忽略大小写（`PI` / `Na` 这类写法很常见） */
function constantOf(name) {
  if (Object.prototype.hasOwnProperty.call(CALC_CONSTANTS, name)) return CALC_CONSTANTS[name]
  const lower = String(name).toLowerCase()
  for (const key of Object.keys(CALC_CONSTANTS)) {
    if (key.toLowerCase() === lower) return CALC_CONSTANTS[key]
  }
  return undefined
}

/**
 * 递归下降求值（边解析边算，不留 AST）。
 *
 * 文法（优先级从低到高）：
 *   expr    := term (('+'|'-') term)*
 *   term    := unary (('*'|'/') unary)*
 *   unary   := ('+'|'-') unary | power
 *   power   := atom ('^' unary)?        ← 右结合，且允许 2^-3
 *   atom    := number | name | name '(' args ')' | '(' expr ')'
 * ★ `-2^2` 按数学惯例是 −(2²) = −4：unary 比 power 松一层。
 */
function makeParser(tokens) {
  let i = 0
  let depth = 0

  const peek = (type) => {
    const tok = tokens[i]
    return !!tok && tok.t === type
  }
  const eat = (type) => {
    if (!peek(type)) return false
    i++
    return true
  }
  const expect = (type) => {
    if (!eat(type)) throw new CalcError('agent.calc.err.syntax', { pos: i })
  }
  const enter = () => {
    if (++depth > MAX_DEPTH) throw new CalcError('agent.calc.err.depth')
  }
  const leave = () => { depth-- }

  function atom() {
    const tok = tokens[i]
    if (!tok) throw new CalcError('agent.calc.err.syntax', { pos: i })
    if (tok.t === 'num') { i++; return tok.v }
    if (tok.t === 'name') {
      i++
      if (peek('(')) {
        const fn = FUNCS[tok.v]
        if (typeof fn !== 'function') {
          throw new CalcError('agent.calc.err.unknownName', {
            name: tok.v,
            funcs: Object.keys(FUNCS).join('/'),
            consts: Object.keys(CALC_CONSTANTS).join('/'),
          })
        }
        enter()
        i++                          // 吃掉 '('
        const args = []
        if (!peek(')')) {
          do { args.push(expression()) } while (eat(','))
        }
        expect(')')
        leave()
        if (args.length !== 1) {
          throw new CalcError('agent.calc.err.arity', { name: tok.v, n: 1, got: args.length })
        }
        return fn(args[0])
      }
      const c = constantOf(tok.v)
      if (c === undefined) {
        throw new CalcError('agent.calc.err.unknownName', {
          name: tok.v,
          funcs: Object.keys(FUNCS).join('/'),
          consts: Object.keys(CALC_CONSTANTS).join('/'),
        })
      }
      return c
    }
    if (tok.t === '(') {
      enter()
      i++
      const v = expression()
      expect(')')
      leave()
      return v
    }
    throw new CalcError('agent.calc.err.syntax', { pos: i })
  }

  function power() {
    let base = atom()
    if (eat('^')) {
      // 右结合：2^3^2 = 2^(3^2)
      const exp = unary()
      base = Math.pow(base, exp)
    }
    return base
  }

  function unary() {
    if (eat('-')) return -unary()
    if (eat('+')) return unary()
    return power()
  }

  function term() {
    let v = unary()
    for (;;) {
      if (eat('*')) { v *= unary(); continue }
      if (peek('/')) {
        i++
        const d = unary()
        if (d === 0) throw new CalcError('agent.calc.err.divZero')
        v /= d
        continue
      }
      return v
    }
  }

  function expression() {
    let v = term()
    for (;;) {
      if (eat('+')) { v += term(); continue }
      if (eat('-')) { v -= term(); continue }
      return v
    }
  }

  return {
    run() {
      const v = expression()
      // 还有剩余 token ⇒ 表达式没写完（例如 1+2) 或漏了乘号 2pi）
      if (i < tokens.length) throw new CalcError('agent.calc.err.syntax', { pos: i })
      return v
    },
  }
}

/** 保留 12 位有效数字：够任何教学题用，又能把 -0.9999999999999998 收成 -1 */
function tidy(x) {
  if (!Number.isFinite(x)) return x
  return Number(x.toPrecision(12))
}

/**
 * 安全求值一个数学表达式。
 *
 * @param {string} expr
 * @returns {{value:number}|{error:string}} 出错时**不抛异常**（工具层约定：错误作为结果回灌）
 */
export function evaluateExpression(expr) {
  try {
    if (typeof expr !== 'string' || !expr.trim()) return { error: t('agent.calc.err.empty') }
    if (expr.length > MAX_EXPR_LEN) {
      return { error: t('agent.calc.err.tooLong', { max: MAX_EXPR_LEN }) }
    }
    const tokens = tokenize(normalizeExpr(expr))
    if (!tokens.length) return { error: t('agent.calc.err.empty') }
    const value = makeParser(tokens).run()
    if (!Number.isFinite(value)) return { error: t('agent.calc.err.notFinite') }
    return { value: tidy(value) }
  } catch (err) {
    if (err instanceof CalcError) return { error: t(err.key, err.vars) }
    // 兜底：不让实现缺陷变成"工具抛异常"（界面会报成整轮失败）
    return { error: t('agent.calc.err.unknown', { msg: (err && err.message) || String(err) }) }
  }
}

/**
 * 实对称矩阵本征值 / 本征向量（Jacobi 旋转）。
 *
 * ★ 为什么是 Jacobi 而不是解析解：2×2 的解析解只有两行，但 3×3 的久期行列式
 *   要解三次方程，写出来又长又容易在数值上翻车；Jacobi 对实对称矩阵**无条件收敛**，
 *   代码不到 30 行，2..8 阶共用一套，模型看到的 results 口径也一致。
 * ★ 返回值按能量**从低到高**排序（化学惯例：E₁ 是最低的那条），
 *   vectors 与 values 一一对应、**每个本征向量一行**；整体符号任意（±v 等价）。
 *
 * @param {number[][]} matrix 实对称方阵
 * @returns {{values:number[], vectors:number[][]}|{error:string}}
 */
export function eigenSymmetric(matrix) {
  try {
    if (!Array.isArray(matrix) || matrix.length === 0 || !Array.isArray(matrix[0])) {
      return { error: t('agent.calc.err.matrixNotArray') }
    }
    const n = matrix.length
    if (n < 2 || n > MAX_MATRIX_N) {
      return { error: t('agent.calc.err.matrixSize', { max: MAX_MATRIX_N }) }
    }
    const a = []
    for (let r = 0; r < n; r++) {
      const row = matrix[r]
      if (!Array.isArray(row) || row.length !== n) {
        return { error: t('agent.calc.err.matrixNotSquare') }
      }
      const out = []
      for (let c = 0; c < n; c++) {
        const v = row[c]
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          return { error: t('agent.calc.err.matrixNotNumber', { i: r + 1, j: c + 1 }) }
        }
        out.push(v)
      }
      a.push(out)
    }
    // 对称性：本工具只服务于久期行列式（Hückel 的 H 一定对称），
    // 非对称矩阵走 Jacobi 会给出似是而非的结果，宁可如实拒绝。
    for (let r = 0; r < n; r++) {
      for (let c = r + 1; c < n; c++) {
        if (Math.abs(a[r][c] - a[c][r]) > 1e-9) {
          return { error: t('agent.calc.err.matrixNotSymmetric', { i: r + 1, j: c + 1 }) }
        }
      }
    }

    // V 记录累积的旋转（列向量即本征向量）
    const v = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => (r === c ? 1 : 0)))
    for (let sweep = 0; sweep < 100; sweep++) {
      let off = 0
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q]
      if (off < 1e-24) break
      for (let p = 0; p < n; p++) {
        for (let q = p + 1; q < n; q++) {
          if (Math.abs(a[p][q]) < 1e-15) continue
          const theta = (a[q][q] - a[p][p]) / (2 * a[p][q])
          const sgn = theta >= 0 ? 1 : -1
          const tt = sgn / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
          const cs = 1 / Math.sqrt(tt * tt + 1)
          const sn = tt * cs
          for (let k = 0; k < n; k++) {
            const akp = a[k][p]
            const akq = a[k][q]
            a[k][p] = cs * akp - sn * akq
            a[k][q] = sn * akp + cs * akq
          }
          for (let k = 0; k < n; k++) {
            const apk = a[p][k]
            const aqk = a[q][k]
            a[p][k] = cs * apk - sn * aqk
            a[q][k] = sn * apk + cs * aqk
          }
          for (let k = 0; k < n; k++) {
            const vkp = v[k][p]
            const vkq = v[k][q]
            v[k][p] = cs * vkp - sn * vkq
            v[k][q] = sn * vkp + cs * vkq
          }
        }
      }
    }
    const order = Array.from({ length: n }, (_, k) => k).sort((x, y) => a[x][x] - a[y][y])
    const values = order.map((k) => tidy(a[k][k]))
    const vectors = order.map((k) => Array.from({ length: n }, (_, r) => tidy(v[r][k])))
    return { values, vectors }
  } catch (err) {
    return { error: t('agent.calc.err.eigen', { msg: (err && err.message) || String(err) }) }
  }
}
