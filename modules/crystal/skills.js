/**
 * skills.js（晶体）—— **学科专属**教学法技能
 *
 * ★★ 2026-12-05（用户："把「数原子/讲空隙」做成技能（skill）而不是提示词段落"）：
 *
 *   原先这段流程写在 `shell.prompt.roleCrystal` 里（一大段"五步 + 并排 + 裁剪"）。
 *   三个问题：
 *     ① 它**每轮都进上下文**（约 500 字），而真正用到它的只有"数原子/讲空隙"那几轮；
 *     ② 写成长段落时，模型容易只挑其中一句执行（实测：排了 5 步同屏交替，漏掉并排 Cu）；
 *     ③ 段落无法被"按需拉取"，也就没法在清单里**先告诉模型"有这么一套步骤"**。
 *
 *   ⇒ 改成技能：清单（name/desc/when）常驻、正文由 `loadSkill('crystal-count-atoms')`
 *     按需拉取；模型拿到的是**一条一步**的清单，比长段落更难漏。
 *
 *   为什么放晶体模块而不是 packages/skills/common：它含学科内容（NaCl/Cu/八面体空隙/
 *   晶胞裁剪），按 CLAUDE.md §二，学科专属教学法放各模块目录。
 *
 * ★ 文案仍走 `t()`（中英在 modules/crystal/i18n-keys.js），字段用 getter：
 *   `catalog.load()` 返回条目本身，取值那一刻才按当前语言取文案。
 */
import { t } from '../../packages/i18n/index.js'
// ★ 导入字典本身就是"接线"：不导入，`t()` 会把键名原样返回，而且**不报错**
//   （这正是 common/skills 里那条注释警告的同一种静默失败）。
import './i18n.js'

/** 步骤条数（与 i18n-keys 里的 .step1… 一一对应；数组字段由它决定长度） */
const STEPS = 7

/** 造一个技能条目：name 不翻译，其余字段都是 getter */
function makeSkill(name) {
  const skill = { name }
  const scalar = ['title', 'desc', 'when', 'exit']
  for (const f of scalar) {
    Object.defineProperty(skill, f, {
      enumerable: true,
      get: () => t(`crystal.t.skill.${name}.${f}`),
    })
  }
  for (const [field, prefix] of [['steps', 'step'], ['cautions', 'caution']]) {
    const n = field === 'steps' ? STEPS : 2
    Object.defineProperty(skill, field, {
      enumerable: true,
      get: () => Array.from({ length: n }, (_, i) => t(`crystal.t.skill.${name}.${prefix}${i + 1}`)),
    })
  }
  return skill
}

export const CRYSTAL_SKILLS = [makeSkill('countAtoms')]

/**
 * 把晶体技能装进目录（`createCatalog({key:'name'})` 的返回值）。
 * ★ 重复 register 是幂等的（同名覆盖），宿主与测试都可以放心调。
 */
export function registerCrystalSkills(catalog) {
  if (!catalog || typeof catalog.register !== 'function') return 0
  return catalog.register(CRYSTAL_SKILLS)
}

export default CRYSTAL_SKILLS