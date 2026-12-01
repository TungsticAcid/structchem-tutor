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
  const key = raw.indexOf('"actions"')
  if (key < 0) return null
  const arrStart = raw.indexOf('[', key + 9)
  if (arrStart < 0) return null
  const { elems, partial, closed } = readArrayElements(raw, arrStart)
  if (!elems.length) return null
  let actions
  try {
    actions = JSON.parse('[' + elems.join(',') + ']')
  } catch (e) {
    // 完整元素自己都解析不了（不是"截断"而是"写错"）⇒ 不猜，交给原来的错误回执
    return null
  }
  if (!Array.isArray(actions) || !actions.length) return null
  // 数组正常闭合 ⇒ 不是截断（可能是多余字符一类的语法错），不按下发处理
  if (closed) return null
  const truncatedAt = partial
    ? { step: elems.length + 1, action: completeActionsInPartial(partial) + 1 }
    : null
  return { actions, truncatedAt }
}

export default { recoverTruncatedActions }
