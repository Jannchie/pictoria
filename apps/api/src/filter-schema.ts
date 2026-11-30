/**
 * `PostFilter` 及其带排序的变体 —— 这两个 schema 被 10 个端点共用，所以定义放这里
 * 一份，而不是在每个路由文件里重抄。字段名与 `@pictoria/db` 的 `PostFilter` 一一对应。
 *
 * 每个字段的 `description` hey-api 会转成 TS 上的 JSDoc，漏掉不影响类型，但编辑器里
 * 的悬停提示会空掉。
 */
import type { FilterableScorerKey, PostFilter, PostFilterWithOrder } from '@pictoria/db'
import { z } from '@hono/zod-openapi'
import { FILTERABLE_SCORERS, levelsField, ORDERABLE_COLUMNS } from '@pictoria/db'
import { DEFAULT_LANG } from './tag-i18n.js'

// 排序列来自 `@pictoria/db` 的同一份 `ORDERABLE_COLUMNS`，不在这里重抄：抄的那份
// 漂了不会有任何报错 —— `post-search.ts` 认的是 db 那份，多出来的列走到
// `sortable = false`，`ORDER BY` 整个消失，返回任意序，而 offset 分页在任意序上
// 翻页会重复和漏掉行。插入序即枚举取值序，别重排。
const ORDER_COLUMNS = [...ORDERABLE_COLUMNS] as [string, ...string[]]

type LevelsFieldName = `${FilterableScorerKey}ScoreLevels`
type LevelsFieldSchema = z.ZodOptional<z.ZodNullable<z.ZodDefault<z.ZodArray<z.ZodString>>>>

/**
 * 每个打分器一个 `<key>ScoreLevels` 字段，顺序与注册表一致；说明文案是注册项上的
 * `levelsDescription`。映射类型把字段名留给 `c.req.valid('json')` 的推断 ——
 * 裸 `Object.fromEntries` 会把它们抹成 `string` 索引。
 */
const levelsFields = Object.fromEntries(
  FILTERABLE_SCORERS.map(spec => [
    levelsField(spec),
    z.array(z.string()).default([]).nullable().optional().describe(spec.levelsDescription),
  ]),
) as Record<LevelsFieldName, LevelsFieldSchema>

const baseFilter = {
  rating: z.array(z.int()).default([]).nullable().optional().describe("Rating filter."),
  score: z.array(z.int()).default([]).nullable().optional().describe("Score filter."),
  tags: z.array(z.string()).default([]).nullable().optional().describe("Tag filter."),
  extension: z.array(z.string()).default([]).nullable().optional().describe("Extension filter."),
  folder: z.string().nullable().optional(),
  lab: z.tuple([z.number(), z.number(), z.number()]).nullable().optional().describe("LAB color filter."),
  ...levelsFields,
  onlyCanonical: z.boolean().default(true).optional().describe("When true (default), hide near-duplicate group *members* and return only canonical (representative) posts — those with canonical_post_id NULL. Set false to include members."),
}

export const PostFilterSchema = z.object(baseFilter).openapi('PostFilter')

export const PostFilterWithOrderSchema = z
  .object({
    ...baseFilter,
    orderBy: z.enum(ORDER_COLUMNS).nullable().optional().describe("Order column."),
    order: z.enum(['asc', 'desc', 'random']).default('desc').optional().describe("Order direction."),
    orderSeed: z.int().nullable().optional().describe("Seed for ``order='random'``. The same seed yields a stable shuffle, so offset pagination stays consistent across pages; a fresh seed reshuffles. Ignored unless ``order='random'``."),
    sortDirection: z.enum(['asc', 'desc']).nullable().optional().describe("Sort direction for ``orderBy`` when ``order='random'``. Ignored unless both ``order='random'`` and ``orderBy`` are set."),
  })
  .openapi('PostFilterWithOrder')

/** `PostFilter` 加上 tag 计数专用的三个字段。 */
export const TagCountRequestSchema = z
  .object({
    ...baseFilter,
    query: z.string().default('').optional().describe("Substring filter on tag names."),
    limit: z.int().default(50).optional().describe("Max tags returned, by descending count."),
    lang: z.string().default(DEFAULT_LANG).optional().describe("Locale for translated tag names (e.g. zh-Hans; en yields null)."),
  })
  .openapi('TagCountRequest')

/** `PostFilter` 加一个自然语言查询串。 */
export const TextSearchRequestSchema = z
  .object({
    ...baseFilter,
    query: z.string().default('').optional().describe("Natural-language search prompt."),
  })
  .openapi('TextSearchRequest')

// zod 推断出的请求体类型必须与 `@pictoria/db` 的 `PostFilter` / `PostFilterWithOrder`
// **完全相同**（不只是可赋值：可选字段两边任一侧多一个，单向赋值照样通过）。路由把
// `c.req.valid('json')` 直接交给 db 查询，不做 cast —— 任何一边加字段、改取值，
// 这两行就让 `tsc` 失败。
type Equal<X, Y> = (<T>() => T extends X ? 1 : 2) extends (<T>() => T extends Y ? 1 : 2) ? true : false
type Assert<T extends true> = T
type _PostFilterMatchesDb = Assert<Equal<z.infer<typeof PostFilterSchema>, PostFilter>>
type _PostFilterWithOrderMatchesDb = Assert<Equal<z.infer<typeof PostFilterWithOrderSchema>, PostFilterWithOrder>>
