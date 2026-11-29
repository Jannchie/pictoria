/**
 * 标注的取值词表 —— 唯一的定义处。路由用 `z.enum(…)` 校验请求、仓储用派生的类型收参数，
 * 两边不再各写一份。
 *
 * 有 CHECK 约束的那几组（winner、content flag、队列 kind）和迁移逐字一致，
 * `annotation-vocab.test.ts` 读迁移 SQL 钉住；dimension / strategy 在库里不 CHECK
 * （0011 的注释：留扩展），这里就是全部的合法值。
 *
 * 单独成文件也是为了依赖方向：`annotations.ts` 与 `annotation-queues.ts` 都要
 * `MutableKind`，放在任一边都会让两者互相 import。
 */

/** 评分维度。 */
export const VALID_DIMENSIONS = ['color', 'finish', 'composition', 'overall'] as const
export type Dimension = typeof VALID_DIMENSIONS[number]

/** 绝对标注的候选采样策略（`Sampler.samplePostIds`）。 */
export const VALID_STRATEGIES = ['random', 'stratified'] as const
export type AbsoluteStrategy = typeof VALID_STRATEGIES[number]

/** 成对标注的采样策略（`Sampler.samplePairs`）。 */
export const VALID_PAIRWISE_STRATEGIES = ['random', 'similar', 'close'] as const
export type PairwiseStrategy = typeof VALID_PAIRWISE_STRATEGIES[number]

/** pairwise 判决（`pairwise_annotations.winner` 的 CHECK）。 */
export const VALID_WINNERS = ['a', 'b', 'tie', 'skip'] as const
export type Winner = typeof VALID_WINNERS[number]

/** 内容标记（`content_flag_events.flag` 的 CHECK）。`'none'` 本身就是撤回。 */
export const VALID_CONTENT_FLAGS = ['love', 'hate', 'none'] as const
export type ContentFlag = typeof VALID_CONTENT_FLAGS[number]

/**
 * 评分者可以撤回或更正的事件种类，也是队列的 kind（`annotation_queues.kind` 的 CHECK），
 * 代码级白名单 —— 这些值会变成表名和列名，绝不能来自调用方输入。
 *
 * 准入规则是"有消费者按一行一事件读这条流"，这才让错误的行有代价。content flag
 * 不在此列：除了 `latestContentFlag` 没人读它，而且 `'none'` 本身就是它的撤回 ——
 * 多一个事件，而不是删掉一个。
 */
export const MUTABLE_KINDS = ['absolute', 'pairwise', 'listwise'] as const
export type MutableKind = typeof MUTABLE_KINDS[number]
