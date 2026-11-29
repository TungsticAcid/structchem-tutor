/**
 * 「实际用于建模的显示模型」的唯一裁决点。
 *
 * ★★ 为什么要单独一件事（2026-12-03，用户：「晶胞裁剪要在 CPK 模型下使用」）：
 *   裁剪显示的是「落在本晶胞里的那部分球」。球棍模型里球被缩小到真实半径的
 *   `BALL_STICK_FACTOR`（0.3）倍、又插着杆子：
 *     · 顶点球切完只剩 1/8 个**小球**（≈ 真实 1/8 的 1/3 大），看着像薄片；
 *     · 面心球切完只剩一个小圆片，更像薄片；
 *     · 杆子被胞面截断，还会留下断头。
 *   只有 CPK 的真实半径才切得出「顶点占 1/8、面心占 1/2」这种能讲清
 *   「八个顶点合成一个」的形状。
 *
 * ★ 裁决定义必须**唯一**：建模（scene-builder）、面板高亮（layer-control）、
 *   对比页的模型选择（compare.js）都读这一个函数 —— 三处各写一遍
 *   `partialAtoms ? 'cpk' : modelType` 迟早会有一处漏改，而漏改的表现正是
 *   「画面已经是 CPK，面板还高亮球棍」。
 *
 * ★ 它**不修改**用户选的模型：用户的选择原样留在状态里，
 *   关掉裁剪后 `resolveEffectiveModelType(false, 'ballStick')` 自然回到球棍。
 *
 * @param {boolean} partialAtoms 是否开着「晶胞裁剪」
 * @param {string} [modelType] 用户选的模型（'ballStick' | 'cpk'）
 * @returns {'cpk'|'ballStick'} 这一次真正用于建模/显示的模型
 */
export function resolveEffectiveModelType(partialAtoms, modelType) {
  if (partialAtoms) return 'cpk'
  return modelType === 'cpk' ? 'cpk' : 'ballStick'
}

export default resolveEffectiveModelType
