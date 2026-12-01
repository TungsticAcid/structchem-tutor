/**
 * args-repair.js — 工具参数被输出上限截断时，把**完整的前缀**抢救出来
 *
 * ---------------------------------------------------------------------------
 * 它解决的问题（评测与重跑各命中 2–3 次，占演示题的 1/4）
 * ---------------------------------------------------------------------------
 * 正文与工具参数**共用 maxTokens**。`applySceneActions` 一次收整条 JSON，
 * 一旦在某个 `"params"` 中间被截断，`JSON.parse` 整条失败，回执只有
 * 「参数不是合法 JSON：Unterminated string … position 2243」——模型没有定位信息，
 * 只能**整条重发**；而重发会开一条**新演示**，学生已经看过、确认过的那几步全丢。
 *
 * 实测原文：
 *   · m1q9：`Unterminated string in JSON at position 2243 (line 1 column 2244)`
 *   · m3q3：`Expected ',' or '}' after property value in JSON at position 454`
 *   · m3q4：`Unterminated string in JSON at position 615` → 重发 1695 字版本才成功
 *
 * ---------------------------------------------------------------------------
 * 做法：按容器边界回溯，而不是按"看起来像 JSON"的启发式
 * ---------------------------------------------------------------------------
 * 只认 `{"actions":[ … ]}` 这种形状（本工具的参数就是这个形状）。逐字符扫，
 * 用栈记 `{` `[` 的闭合，字符串里的括号一律不算结构 —— 于是：
 *   · 已经闭合的顶层元素（= 完整的 step）逐个留下；
 *   · 最后一个没闭合的元素 = 被截断的那一步，**只用来算"第 k 步第 m 个动作"**，
 *     不尝试拼装（它的 speech 可能还在后面，拼出来的步骤旁白是残句）。
 * 回执据此告诉模型"只补发剩余部分即可"，而不是整条重发。
 *
 * ★ 只在**解析确实失败**且形状对得上时调用；救不出任何完整步骤就返回 null，
 *   调用方仍然回原来那条 JSON 错误（绝不把残缺动作当成合法动作下发）。
 */

/**
 * ★★ 2026-12-02（复评 4 题「参数截断」的真因）：
 *   那 4 题**不是**输出被上限截断 —— 原文在 position 402/485/422 处就断了，
 *   而字符串本身还有几百字。断点处是**中文正文里夹了未转义的英文双引号**：
 *     `左边 n=1（0 个节点，最"胖"）`
 *     `这就是"每个电子的 m 有 5 种取值"的图形版本`
 *     `一个球的半径和晶格常数就这样被"相切"锁死了`
 *   JSON 的字符串在第一个 `"` 就结束了，后面的中文成了非法 token ⇒ 整条解析失败，
 *   而 `recoverTruncatedActions` 只认「容器没闭合」，对"闭合了但里面少转义"只能返回 null。
 *   ⇒ 先做一次**只补引号、不动结构**的修复：在字符串内部遇到的 `"`，若它后面紧跟的
 *     不是 `, } ] :`（即不是结构分隔符），那它就是正文里的引号，转义掉。
 *   合法 JSON 永远不会走到这里（调用方只在 parse 失败后调用），所以不会改坏正常参数。
 *
 * @param {string} raw
 * @returns {{text:string, fixed:number, unterminated:boolean}}
 */
export function escapeStrayQuotes(raw) {
  const s = typeof raw === 'string' ? raw : ''
  let out = ''
  let inStr = false
  let esc = false
  let fixed = 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (!inStr) {
      if (c === '"') inStr = true
      out += c
      continue
    }
    if (esc) { out += c; esc = false; continue }
    if (c === '\\') { out += c; esc = true; continue }
    if (c === '"') {
      let j = i + 1
      while (j < s.length && /\s/.test(s[j])) j++
      const next = j < s.length ? s[j] : ''
      /**
       * 结构分隔符四选一。注意**没有 `{`/`[`**：合法 JSON 里闭合引号后不可能
       * 直接跟容器开头（那只可能是漏了逗号，属于另一类错误，不在这里猜）。
       */
      if (next === ',' || next === '}' || next === ']' || next === ':' || next === '') {
        inStr = false
        out += c
      } else {
        out += '\\"'
        fixed++
      }
      continue
    }
    out += c
  }
  return { text: out, fixed, unterminated: inStr }
}

/**
 * 解析失败后的「引号修复」尝试：成功返回解析结果与修复处数，失败返回 null。
 * ★ 只有在**严格解析已经失败**时调用；合法参数不会经过这里。
 */
export function repairJsonArguments(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try { JSON.parse(raw); return null } catch (e) { /* 继续尝试修复 */ }
  const { text, fixed } = escapeStrayQuotes(raw)
  if (!fixed) return null
  try {
    const value = JSON.parse(text)
    if (!value || typeof value !== 'object') return null
    return { args: value, fixed }
  } catch (e) {
    return null
  }
}

/**
 * 从 `openIdx`（指向 `{` 或 `[`）开始扫描一个完整的容器，返回其后的下标；
 * 没闭合（被截断）返回 -1。
 */
function scanContainer(text, openIdx) {
  const stack = []
  let inStr = false
  let esc = false
  for (let j = openIdx; j < text.length; j++) {
    const c = text[j]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; continue }
    if (c === '{') { stack.push('}'); continue }
    if (c === '[') { stack.push(']'); continue }
    if (c === '}' || c === ']') {
      if (stack.pop() !== c) return -1
      if (!stack.length) return j + 1
    }
  }
  return -1
}

/** 读数组里的元素：返回完整元素的源码片段、"被截断的尾巴"、数组是否正常闭合 */
function readArrayElements(text, openIdx) {
  const elems = []
  let i = openIdx + 1
  let partial = ''
  while (i < text.length) {
    while (i < text.length && (text[i] === ',' || /\s/.test(text[i]))) i++
    if (i >= text.length) break
    if (text[i] === ']') return { elems, partial: '', closed: true }
    const start = i
    const end = scanContainer(text, i)
    if (end < 0) { partial = text.slice(start); break }
    elems.push(text.slice(start, end))
    i = end
  }
  return { elems, partial, closed: false }
}

/**
 * 数一个残缺的 step 里**已经完整**的动作数（只用于定位"第 m 个动作"）。
 * 既认分组形状 `actions:[{…},{…}]`，也认单动作形状 `{"action":…,"params":{…}`。
 */
function completeActionsInPartial(partial) {
  if (!partial) return 0
  const key = partial.indexOf('"actions"')
  if (key >= 0) {
    const arr = partial.indexOf('[', key + 9)
    if (arr >= 0) return readArrayElements(partial, arr).elems.length
  }
  return 0
}

/**
 * 抢救被截断的 `applySceneActions` 参数。
 *
 * @param {string} raw 模型给的原始参数字符串
 * @returns {{actions: Array, truncatedAt: {step:number, action:number}|null}|null}
 *   `step` / `action` 都是 **1 起**的人类序号（回执里直接说"第 k 步第 m 个动作"）。
 *   `truncatedAt:null` 表示"只在收尾的 `]}` 处断掉，所有步骤都完整"。
 */
export function recoverTruncatedActions(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null
  // 合法 JSON 不走抢救：这是"避免把正常参数当成截断"的判据（且不只靠调用方自律）
  try { JSON.parse(raw); return null } catch (e) { /* 确实不合法，继续 */ }
  const key = raw.indexOf('"actions"')
  if (key < 0) return null
  const arrStart = raw.indexOf('[', key + 9)
  if (arrStart < 0) return null
  const { elems, partial, closed } = readArrayElements(raw, arrStart)
  if (!elems.length) return null
  /**
   * 完整元素也可能夹着未转义的引号（见 escapeStrayQuotes 的说明）。
   * 先严格解析；失败再只补引号重试一次 —— 仍失败才真的放弃。
   */
  const joined = '[' + elems.join(',') + ']'
  let actions = null
  try { actions = JSON.parse(joined) } catch (e) {
    const rep = escapeStrayQuotes(joined)
    if (rep.fixed) {
      try { actions = JSON.parse(rep.text) } catch (e2) { actions = null }
    }
  }
  if (!Array.isArray(actions) || !actions.length) return null
  /**
   * ★ `closed` 不再直接判死：数组已闭合 = **里面的 step 全都完整**，即便外层对象的
   *   收尾符丢了（`…}]` 少一个 `}`），把完整步骤入队也是安全的 —— 这正是
   *   「JSON 断在半路时先抢救出完整 step」的定义。`truncatedAt:null` 表示
   *   "断在收尾括号，没有残缺的步骤"，回执文案会据此说"无需补发"。
   */
  const truncatedAt = partial
    ? { step: elems.length + 1, action: completeActionsInPartial(partial) + 1 }
    : null
  return { actions, truncatedAt, closed }
}

export default { recoverTruncatedActions, repairJsonArguments, escapeStrayQuotes }
