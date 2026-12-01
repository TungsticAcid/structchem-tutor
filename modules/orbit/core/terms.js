/**
 * terms.js —— 电子组态 → 原子谱项（term symbols）的**纯计算**层
 *
 * ---------------------------------------------------------------------------
 * 为什么必须用程序算（而不是手写一张表）
 * ---------------------------------------------------------------------------
 * 2026-12-01 的 30 题复评里，m1q6（d²/p³ 谱项）把"CG 级数给出的全串"当成了
 * "Pauli 削减后的谱项"，d² 只给 L=4,2,0、p³ 只给 L=2,1 —— 整题结论反了。
 * 根因不是它记不住某一行表，而是**没有可核对的程序**：手写表只能覆盖背过的组态，
 * 而"等价电子要按 (L,S) 配对削减"这条规则一旦漏了，答案看起来仍然自洽
 * （它还用态数配平说服了自己）。
 *
 * 本文件的做法就是教科书里的标准算法，两步都可由程序验证：
 *   ① **枚举 microstate**：从 2(2l+1) 个自旋轨道（m_l, m_s）里取 n 个不同者
 *      （电子不可区分 + Pauli 禁戒 = 组合数 C(2(2l+1), n)），按 (M_L, M_S) 计数；
 *   ② **最大 M_L/M_S 递推扣除**：只要 (M_L, M_S) 上还有剩余 microstate，就存在一个
 *      L=M_L、S=M_S 的谱项；把该谱项覆盖的 (2S+1)(2L+1) 个格点各减 1，重复到表空。
 * 每一步的态数都对得上组合数 —— 这正是"能用程序核对"与"凭记忆自洽"的分界。
 *
 * ★ 刻意**不 import i18n**（与 core/ 下其它纯计算文件一致）：错误以**类别码**返回，
 *   文案由 tools.js 组装。这样本文件可在 Node 里做纯数据断言，也不会因为字典没注册
 *   而让"算得对"这件事跟着坏掉。
 */

/** l = 0..3 的字母；本模块只承诺 s/p/d/f（更大的 l 谱项字母与教材约定不一致，不擅自扩展） */
export const ORBITALS = ['s', 'p', 'd', 'f']

/** 谱项字母（L = 0,1,2,...）。跳过 J（IUPAC 不用 J 作谱项字母）。 */
const TERM_LETTERS = 'SPDFGHIKLMNOQRTUVWXYZ'

const SUPERS = {
  0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴',
  5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹',
}

/** 数字 → Unicode 上标（谱项的多重度写作 ²S+1 的上标） */
export function superscript(n) {
  return String(n).split('').map((c) => SUPERS[c] || c).join('')
}

const SUPER_IN = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
  '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
}

/** 组合数 C(n, k)（n ≤ 14 在本文件范围内，Number 足够） */
function binomial(n, k) {
  if (k < 0 || k > n) return 0
  let r = 1
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i
  return Math.round(r)
}

/**
 * 解析输入组态。
 *
 * 接受：
 *   · 字符串 `"d2"` / `"p3"` / `"f2"`（也接受 `"3d2"`、`"d²"`、`"d^2"`、空格）
 *   · 对象 `{l: 2, n: 2}`（l 必须是 0..3 的整数）
 *
 * @returns {{l:number,n:number}|{error:string,l?:number,n?:number}}
 */
export function parseConfiguration(config) {
  if (config && typeof config === 'object' && !Array.isArray(config)) {
    // 允许把字符串塞进对象再传一层（工具参数常见写法）
    if (config.config != null && config.l == null && config.n == null) {
      return parseConfiguration(config.config)
    }
    const l = Number(config.l)
    const n = Number(config.n)
    if (!Number.isInteger(l)) return { error: 'badConfig' }
    if (!Number.isInteger(n)) return { error: 'badConfig' }
    return { l, n }
  }
  if (typeof config !== 'string') return { error: 'badConfig' }
  let s = config.trim().toLowerCase()
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => SUPER_IN[c] || c)
    .replace(/[−–—]/g, '-')
    .replace(/[\s_^{}]/g, '')
  // 可选的母量子数前缀（3d2 → d2）；本工具只关心等价电子数，n 只作标识
  const m = /^([1-9][0-9]*)?([spdf])([0-9]+)$/.exec(s)
  if (!m) return { error: 'badConfig' }
  const l = ORBITALS.indexOf(m[2])
  const n = Number(m[3])
  if (!Number.isInteger(n)) return { error: 'badConfig' }
  return { l, n }
}

/**
 * 枚举 microstate 并按 (M_L, M_S) 计数。
 *
 * ★ 用 DP 而不是真的列出所有组合：f7 的组合数是 C(14,7)=3432（可接受），
 *   但 f 壳层最大 14 个电子、i 壳层会到千万级；DP 的规模只与 n、m_l 范围有关，
 *   与组合数无关，所以这里不需要为"大组态"另设上限。
 *
 * @param {number} l
 * @param {number} n
 * @returns {Map<string, number>} key = `${M_L},${M_S2}`，值 = 该格点的 microstate 数
 */
export function countMicrostates(l, n) {
  const orbitals = []
  for (let ml = -l; ml <= l; ml++) {
    orbitals.push([ml, 1]) // m_s = +1/2（用 ms2 = 2m_s 表示）
    orbitals.push([ml, -1]) // m_s = -1/2
  }
  const width = 2 * n * l + 1
  const off = n * l
  // dp[k][mL + off][nUp]
  const dp = Array.from({ length: n + 1 },
    () => Array.from({ length: width }, () => new Array(n + 1).fill(0)))
  dp[0][off][0] = 1
  for (const [ml, up] of orbitals) {
    // 倒序 k：每个自旋轨道最多选一次
    for (let k = n - 1; k >= 0; k--) {
      const row = dp[k]
      const next = dp[k + 1]
      for (let mi = 0; mi < width; mi++) {
        const mL = mi - off
        const nmL = mL + ml
        if (nmL < -n * l || nmL > n * l) continue
        const dst = nmL + off
        for (let u = 0; u <= k; u++) {
          const v = row[mi][u]
          if (!v) continue
          next[dst][u + (up > 0 ? 1 : 0)] += v
        }
      }
    }
  }
  const out = new Map()
  for (let mi = 0; mi < width; mi++) {
    const mL = mi - off
    for (let u = 0; u <= n; u++) {
      const c = dp[n][mi][u]
      if (!c) continue
      const ms2 = 2 * u - n
      out.set(mL + ',' + ms2, c)
    }
  }
  return out
}

/**
 * 从 (M_L, M_S) 计数表递推扣除谱项。
 *
 * 算法（标准"最大 M_L / 最大 M_S"法）：
 *   1. 找 M_S 最大（ms2 最大）且在该 M_S 下 M_L 最大的非空格点 (M_L, M_S)；
 *   2. 该格点必属于一个新谱项 S=M_S、L=M_L；
 *   3. 一个 ^{(2S+1)}L 谱项恰好占据 |M_L'|≤L、|M_S'|≤S 的全部格点，
 *      逐格减 1；减完继续，直到表空。
 *
 * @param {number} l
 * @param {number} n
 * @returns {Array<{S:number,L:number}>}
 */
export function extractTerms(l, n) {
  const N = countMicrostates(l, n)
  const get = (mL, ms2) => N.get(mL + ',' + ms2) || 0
  const terms = []
  const maxL = n * l
  const maxS2 = n // M_S 最大为 n/2 ⇒ ms2 最大为 n
  for (let guard = 0; guard < 4 * (maxL + 1) * (maxS2 + 1) + 8; guard++) {
    let best = null
    for (let ms2 = maxS2; ms2 >= -maxS2; ms2 -= 2) {
      for (let mL = maxL; mL >= -maxL; mL--) {
        if (get(mL, ms2) > 0) { best = { mL, ms2 }; break }
      }
      if (best) break
    }
    if (!best) break
    const S = best.ms2 / 2
    const L = best.mL
    terms.push({ S, L })
    // 扣掉该谱项覆盖的全部 microstate 格点：M_L ∈ [-L,L]，M_S ∈ [-S,S]
    // ★ 格点是**以 0 为中心**的：一个 ^{(2S+1)}L 谱项的 M_L 取 -L..L、M_S 取 -S..S，
    //   与"最高格点"无关。写成 best.mL + dml 会把区间平移到 [0,2L]，扣错位置
    //   （实测症状：谱项不断被重复提取、态数越加越大）。
    for (let mLp = -L; mLp <= L; mLp++) {
      for (let ms2p = -best.ms2; ms2p <= best.ms2; ms2p += 2) {
        const key = mLp + ',' + ms2p
        N.set(key, (N.get(key) || 0) - 1)
      }
    }
  }
  return terms
}

/** S 与 L → 谱项标签（ASCII，供程序比对） */
export function termLabel(S, L) {
  const mult = 2 * S + 1
  const letter = TERM_LETTERS[L] || ('L' + L)
  return mult + letter
}

/**
 * 完整谱项表。
 *
 * @param {string|Object} config 电子组态（"d2" / "p3" / {l:2,n:2}）
 * @returns {Object|{error:string,...}}
 */
export function termSymbols(config) {
  const parsed = parseConfiguration(config)
  if (parsed.error) return parsed
  const { l, n } = parsed
  if (!Number.isInteger(l) || l < 0 || l >= ORBITALS.length) {
    return { error: 'badL', l }
  }
  if (!Number.isInteger(n) || n < 0) return { error: 'badN', n }
  const capacity = 2 * (2 * l + 1)
  if (n > capacity) {
    return { error: 'tooManyElectrons', l, n, capacity, orbital: ORBITALS[l] }
  }

  const raw = extractTerms(l, n)
  // 洪特规则排序：先最大 S，同 S 内再最大 L（基态 = 第一项）
  raw.sort((a, b) => (b.S - a.S) || (b.L - a.L))

  const terms = raw.map((t, i) => {
    const multiplicity = 2 * t.S + 1
    const degeneracy = multiplicity * (2 * t.L + 1)
    return {
      index: i + 1,
      label: termLabel(t.S, t.L),
      term: superscript(multiplicity) + (TERM_LETTERS[t.L] || ('L' + t.L)),
      S: t.S,
      L: t.L,
      multiplicity,
      degeneracy,
      microstates: degeneracy,
    }
  })

  const stateCount = terms.reduce((a, t) => a + t.degeneracy, 0)
  const microstates = binomial(capacity, n)
  const checks = {
    capacity,
    electrons: n,
    microstates,
    degeneracySum: stateCount,
    allMicrostatesAccountedFor: stateCount === microstates,
  }
  const ground = terms.length ? terms[0] : null

  return {
    config: ORBITALS[l] + superscript(n),
    orbital: ORBITALS[l],
    l,
    n,
    microstates,
    termCount: terms.length,
    terms,
    ground,
    checks,
    // 便于模型/测试直接消费的扁平串（如 "3F,3P,1G,1D,1S"）
    labels: terms.map((t) => t.label),
    symbols: terms.map((t) => t.term),
  }
}

export default { termSymbols, parseConfiguration, countMicrostates, extractTerms }
