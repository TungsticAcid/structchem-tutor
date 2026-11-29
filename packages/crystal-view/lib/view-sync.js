/**
 * view-sync.js — 对比页「联动」时，究竟该把哪些相机字段抄给另一侧？
 *
 * ★★ 2026-12-06（用户："对比模式两侧大小不一致，手动旋转后变糟"）：
 *   根因不是旋转算错了，而是 `viewstatechange` 同时承载了两类信息：
 *     · **姿态**：crystalQuat / thetaDeg / phiDeg / theta / phi / panOffset
 *     · **缩放**：frustumSize（正交相机的"可视高度"，它才是屏幕上的大小）
 *   对比页原先把整份 state 原样 `applyViewState` 给另一侧，于是"旋转一下"
 *   会顺带把被操作侧的 frustumSize 抄过去。两侧初始视景体本来不同（各自按
 *   自己的晶体拟合），这一抄就把另一侧的缩放**悄悄改写**了 —— 用户截图里
 *   "旋转后左大右小"就是这么来的。
 *
 *   ⇒ 联动必须按**事件种类**分流：
 *     · 旋转 / 平移 / 自动旋转 —— 只抄姿态，**绝不动缩放**；
 *     · 滚轮 / 手势缩放 —— 只抄视景体与平移，姿态本来就没变；
 *     · setView / resetView（整份视角）—— 全抄，双击复位才能两侧一起回去。
 *
 * ★ 为什么把这份规则抽成纯函数：对比页（apps/web）与独立 H5（packages/crystal-view）
 *   共用同一套规则；更重要的是它能在 Node 里直接被测试守住 —— "旋转不改变缩放"
 *   是这一轮的用户验收条件，不能只靠看浏览器截图。
 */

/** 姿态类字段：与"看的方向/转了多少"有关，与"看起来多大"无关 */
export const ORIENTATION_FIELDS = [
  'theta', 'phi', 'panOffset', 'target',
  'crystalQuat', 'thetaDeg', 'phiDeg',
  'autoRotate', 'autoRotateSpeed',
]

/**
 * 缩放类字段：`frustumSize` 是正交相机的竖直可视高度 —— 它才是屏幕尺寸。
 * `radius` 是相机到目标的距离（影响雾/裁剪深度，不影响正交投影大小），
 * 刻意**不**在这里抄：两侧晶体包围球不同，抄过去只会让相机距离漂移。
 */
export const ZOOM_FIELDS = ['frustumSize', 'panOffset', 'target']

/** 按 reason 取子集（不修改入参） */
function pickFields(state, fields) {
  const out = {}
  for (const k of fields) {
    if (state[k] !== undefined) out[k] = state[k]
  }
  return out
}

/**
 * 计算"联动时该抄给另一侧"的补丁。
 *
 * @param {Object} state  `ViewerCanvas.getViewState()` 的结果（已带 reason）
 * @param {string} reason 'rotate' | 'pan' | 'auto' | 'zoom' | 'view' | 'reset' | 其它
 * @returns {Object|null}  可直接喂 `applyViewState` 的补丁；入参无效时 null
 */
export function linkedViewPatch(state, reason) {
  if (!state || typeof state !== 'object') return null
  const r = String(reason || state.reason || '')
  if (r === 'zoom') return pickFields(state, ZOOM_FIELDS)
  // 'rotate' / 'pan' / 'auto'：只同步姿态。★ 这里绝不能带 frustumSize/radius，
  //   否则"旋转"会改缩放（用户报的正是这个）。
  if (r === 'rotate' || r === 'pan' || r === 'auto') return pickFields(state, ORIENTATION_FIELDS)
  // 'view' / 'reset' / 未知来源：整份视角一起回设（包括缩放）
  return state
}

/**
 * 两侧初始缩放应取的共同视景体。
 *
 * ★ 取**较大**的一个：宁可两侧都略远（完整可见），也不要一侧被裁掉。
 * ★ 返回 null 表示"无需修改"（任一侧还没有 frustumSize，或两者已经相同）。
 *
 * @param {number} a 左（或基准侧）的 frustumSize
 * @param {number} b 右（或随动侧）的 frustumSize
 * @returns {number|null}
 */
export function commonFrustumSize(a, b) {
  const fa = Number(a)
  const fb = Number(b)
  if (!Number.isFinite(fa) || !Number.isFinite(fb) || fa <= 0 || fb <= 0) return null
  if (Math.abs(fa - fb) < 1e-6) return null
  return Math.max(fa, fb)
}

export default { ORIENTATION_FIELDS, ZOOM_FIELDS, linkedViewPatch, commonFrustumSize }
