/**
 * 五个规范 tag 组 —— 组名、颜色、两种顺序、tagger 类别映射的唯一来源。
 *
 * 读写两侧要的顺序**不一样，而且都是有意的**：
 *
 * * **显示顺序**（`TAG_GROUPS` 的行序）：详情页 tag 列表按它排 —— 画师、作品、角色、
 *   通用、meta，即 Danbooru 的展示顺序（`queries/post-detail.ts` 的 `ORDER BY`）。
 * * **优先级顺序**（`priority`）：导入时一个标签同时出现在多个 `tag_string_*` 里，先列的
 *   组赢（worker 侧 `_build_tag_to_group` 的 `setdefault`）。承自已删除的
 *   `server/commands.py::CANONICAL_TAG_GROUPS`，逐字相同 —— `character` 排在
 *   `copyright` 前面，和显示顺序相反。
 *
 * 两者都从这一张表派生，加组只加一行。
 */

interface TagGroupSpec {
  name: string
  /** 前端 tag 徽章的颜色。`meta` 没有专属颜色，取黑色兜底（Python 时代就是这个值）。 */
  color: string
  /** 导入冲突时的优先级，小的赢。 */
  priority: number
}

/** 按**显示顺序**排列。 */
const TAG_GROUPS = [
  { name: 'artist', color: '#f30000', priority: 0 },
  { name: 'copyright', color: '#00b300', priority: 2 },
  { name: 'character', color: '#8243ca', priority: 1 },
  { name: 'general', color: '#006192', priority: 3 },
  { name: 'meta', color: '#000000', priority: 4 },
] as const satisfies readonly TagGroupSpec[]

export type TagGroupName = (typeof TAG_GROUPS)[number]['name']

/**
 * 规范组名，**按优先级排序**。两件事都靠它：
 *
 * * **组必须存在**。两个导入器都拿 `ensureCanonicalTagGroups` 的结果当映射用
 *   （danbooru 侧 `for t, gid in type_to_group_id.items(): tag_string_{t}`，
 *   gallery-dl 侧 `type_to_group_id.get(group_name)`），组不在这张表里 = 那一类
 *   标签**根本不会被读**。少了 `meta` 的后果是每次 danbooru 导入静默丢掉
 *   `highres` / `absurdres` / `commentary` / `bad_id`，而读侧还在按它排序
 *   （`post-detail.ts`）和过滤（`filters.ts`）。
 * * **顺序即优先级**。JS 的对象和 Python 的 dict 都保插入顺序，JSON 也是，所以
 *   `ensureCanonicalTagGroups` 返回的键序一路传到 worker 都还在。
 */
export const CANONICAL_TAG_GROUPS: readonly TagGroupName[] = [...TAG_GROUPS]
  .sort((a, b) => a.priority - b.priority)
  .map(g => g.name)

export const TAG_GROUP_COLORS: Readonly<Record<TagGroupName, string>> = Object.fromEntries(
  TAG_GROUPS.map(g => [g.name, g.color]),
) as Record<TagGroupName, string>

/**
 * 按显示顺序排 tag 的 SQL 表达式：`groupNameExpr` 是组名列（可能为 NULL），规范组依
 * 显示顺序得 0..4，无组 / 非规范组排最后。组名是上面的常量，直接内联。
 */
export function tagGroupDisplayRankSql(groupNameExpr: string): string {
  const whens = TAG_GROUPS.map((g, i) => `WHEN '${g.name}' THEN ${i}`).join(' ')
  return `CASE COALESCE(${groupNameExpr}, '') ${whens} ELSE ${TAG_GROUPS.length} END`
}

/**
 * 模型的标签类别 → 库里的 tag 组名。
 *
 * 只有一条不是恒等映射：PixAI 管画师叫 `style`，Danbooru 和这个库叫 `artist`。剩下四
 * 条写出来是为了让这张表同时充当**白名单** —— 不在表里的类别（未来模型多出来的一类）
 * 被显式丢掉并算作一次异常，而不是悄悄落进一个不存在的组、或者 `groups[undefined]`
 * 解出 `undefined` 之后把标签写成无组。
 */
export const TAGGER_CATEGORY_GROUP: Readonly<Record<string, TagGroupName>> = {
  general: 'general',
  character: 'character',
  copyright: 'copyright',
  style: 'artist',
  meta: 'meta',
}
