/**
 * pictoria.sqlite 的 drizzle schema —— **手写，不是 `drizzle-kit pull` 生成的**。
 *
 * pull 在这个库上三重失败（详见 docs/refactor-monorepo-hono.md §4.8）：vec0 虚表
 * 让它静默返回 0 张表，view 让它直接中止，而生成列的表达式会在第一个右括号处被
 * 截断成语法错误的 SQL 却不报错。所以这里逐列对着 sqlite_master 的 DDL 抄。
 *
 * 改这个文件时记住：server/migrations/ 里的 SQL 才是真理 —— 这里只是把迁移全部跑完
 * 之后的结果表达成 TypeScript（`schema.test.ts` 逐列对拍两者）。
 */
import { sql } from 'drizzle-orm'
import {
  blob,
  customType,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core'
import { serializeFloat32 } from './sql.js'

/**
 * sqlite-vec 的 float32 blob。
 *
 * 字节表示和 `sqlite_vec.serialize_float32` 完全一致（小端 float32，已逐字节对拍；
 * 编码在 `sql.ts` 的 `serializeFloat32`）。不引第三方包：社区那个 `@aeriondyseti/drizzle-sqlite-vec` 只有
 * 0.1.0 一个版本、无仓库链接、周下载个位数，而它做的就是下面这几行。
 */
export const float32Blob = customType<{ data: Float32Array, driverData: Buffer }>({
  dataType: () => 'blob',
  fromDriver: v => new Float32Array(v.buffer, v.byteOffset, v.length / 4),
  toDriver: v => serializeFloat32(v),
})

// ---------------------------------------------------------------- posts

export const posts = sqliteTable('posts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  filePath: text('file_path').notNull().default(''),
  fileName: text('file_name').notNull().default(''),
  extension: text('extension').notNull().default(''),
  fullPath: text('full_path').generatedAlwaysAs(
    sql`(file_path || '/' || file_name || '.' || extension)`,
    { mode: 'virtual' },
  ),
  width: integer('width').notNull().default(0),
  height: integer('height').notNull().default(0),
  aspectRatio: real('aspect_ratio').generatedAlwaysAs(
    sql`(CASE WHEN height = 0 THEN NULL ELSE (width * 1.0) / height END)`,
    { mode: 'virtual' },
  ),
  publishedAt: text('published_at'),
  score: integer('score').notNull().default(0),
  rating: integer('rating').notNull().default(0),
  description: text('description').notNull().default(''),
  meta: text('meta').notNull().default(''),
  sha256: text('sha256').notNull().default(''),
  size: integer('size').notNull().default(0),
  source: text('source').notNull().default(''),
  caption: text('caption').notNull().default(''),
  /**
   * 序列化的 FLOAT[3]（Lab）。没有索引：颜色搜索是 `vec_distance_L2` 全表暴力扫
   * （`post-search.ts`），37.5 万行实测约 450 ms（2026-11-10）。
   */
  dominantColor: blob('dominant_color'),
  arthash: text('arthash'),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').notNull().default(sql`CURRENT_TIMESTAMP`),
  lastAccessedAt: text('last_accessed_at'),
  /**
   * 产出这张图 `is_auto = 1` 标签的 tagger（`pixai-tagger-v1.0`）。
   *
   * NULL = 这一列（migration 0020）之前打的标，也就是 WDTagger —— 重标待办据此
   * 选图，见 `listTaggerPending`。
   */
  tagger: text('tagger'),
  /** 自引用：近重复分组里指向 canonical 代表（ON DELETE SET NULL）。 */
  canonicalPostId: integer('canonical_post_id'),
})

// ---------------------------------------------------------------- tags

export const tagGroups = sqliteTable('tag_groups', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  parentId: integer('parent_id'),
  color: text('color').notNull().default('#000000'),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').notNull().default(sql`CURRENT_TIMESTAMP`),
})

export const tags = sqliteTable('tags', {
  name: text('name').primaryKey(),
  groupId: integer('group_id').references(() => tagGroups.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').notNull().default(sql`CURRENT_TIMESTAMP`),
  /** 由 post_has_tag 上的 AFTER INSERT/DELETE 触发器维护（migration 0008）。 */
  postCount: integer('post_count').notNull().default(0),
})

export const postHasTag = sqliteTable('post_has_tag', {
  postId: integer('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  tagName: text('tag_name').notNull().references(() => tags.name, { onDelete: 'cascade' }),
  /** SQLite 没有 BOOLEAN，这里就是 0/1。 */
  isAuto: integer('is_auto').notNull().default(0),
}, t => [primaryKey({ columns: [t.postId, t.tagName] })])

// ---------------------------------------------------------------- 分数 / 颜色

/** 已退役（2026-11）：waifu 打分器移除后不再读写，表和数据原样保留。 */
export const postWaifuScores = sqliteTable('post_waifu_scores', {
  postId: integer('post_id').primaryKey().references(() => posts.id, { onDelete: 'cascade' }),
  score: real('score').notNull().default(0),
})

export const postAestheticScores = sqliteTable('post_aesthetic_scores', {
  postId: integer('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  scorer: text('scorer').notNull(),
  score: real('score').notNull(),
}, t => [primaryKey({ columns: [t.postId, t.scorer] })])

export const postHasColor = sqliteTable('post_has_color', {
  postId: integer('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  order: integer('order').notNull(),
  color: integer('color').notNull(),
}, t => [primaryKey({ columns: [t.postId, t.order] })])

/**
 * 用户对近重复分组的手动决定（migration 0018）。
 *
 * 全量重建按边重算全部 canonical 指针，所以「拆开」「设为封面」必须存在 posts 之外
 * 才能活过下一次重建。`kind` 在 SQL 侧有 CHECK (kind IN ('standalone','canonical'))。
 */
export const postGroupOverrides = sqliteTable('post_group_overrides', {
  postId: integer('post_id').primaryKey().references(() => posts.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'standalone' | 'canonical'>().notNull(),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
})

/**
 * 差分归组的证据表（migration 0019）：一对 post 之间的原始度量与用户裁决。
 *
 * 存距离而不是判定 —— 阈值在 TS 侧，改阈值不必重算。`post_a < post_b` 在 SQL 侧有
 * CHECK，`user_verdict` 有 CHECK (user_verdict IN ('same','different'))，表是
 * WITHOUT ROWID。
 */
export const postVariantEdges = sqliteTable('post_variant_edges', {
  postA: integer('post_a').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  postB: integer('post_b').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  siglipDist: real('siglip_dist'),
  lpipsDist: real('lpips_dist'),
  userVerdict: text('user_verdict').$type<'same' | 'different'>(),
  computedAt: text('computed_at'),
  decidedAt: text('decided_at'),
}, t => [primaryKey({ columns: [t.postA, t.postB] })])

export const postProcessFailures = sqliteTable('post_process_failures', {
  postId: integer('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  /** 'basics' | 'embedding' | 'tagger' | ...（另有已退役 worker 留下的 'waifu' 行） */
  worker: text('worker').notNull(),
  error: text('error').notNull(),
  failedAt: text('failed_at').notNull().default(sql`CURRENT_TIMESTAMP`),
}, t => [primaryKey({ columns: [t.postId, t.worker] })])

// ---------------------------------------------------------------- 标注

export const annotationQueues = sqliteTable('annotation_queues', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  /** SQL 侧有 CHECK (kind IN ('absolute','pairwise','listwise'))。 */
  kind: text('kind').$type<'absolute' | 'pairwise' | 'listwise'>().notNull(),
  /** dimension key 的 JSON 数组。 */
  dimensions: text('dimensions').notNull(),
  /** absolute 队列用；pairwise 为 NULL。 */
  scale: integer('scale'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  /** pairwise 队列的采样策略；其余形态为 NULL。 */
  strategy: text('strategy'),
})

export const absoluteAnnotations = sqliteTable('absolute_annotations', {
  id: integer('id').primaryKey(),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  postId: integer('post_id').notNull(),
  dimension: text('dimension').notNull(),
  /** SQL 侧有 CHECK (scale IN (2,3,5))。 */
  scale: integer('scale').notNull(),
  value: integer('value').notNull(),
  rubricVersion: text('rubric_version').notNull(),
  sessionId: text('session_id').notNull(),
  elapsedMs: integer('elapsed_ms'),
  editedAt: text('edited_at'),
})

export const pairwiseAnnotations = sqliteTable('pairwise_annotations', {
  id: integer('id').primaryKey(),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  postA: integer('post_a').notNull(),
  /** SQL 侧有 CHECK (post_b != post_a)。 */
  postB: integer('post_b').notNull(),
  dimension: text('dimension').notNull(),
  /** SQL 侧有 CHECK (winner IN ('a','b','tie','skip'))。 */
  winner: text('winner').$type<'a' | 'b' | 'tie' | 'skip'>().notNull(),
  rubricVersion: text('rubric_version').notNull(),
  sessionId: text('session_id').notNull(),
  elapsedMs: integer('elapsed_ms'),
  editedAt: text('edited_at'),
  /** 采样来源：'random' | 'similar' | 'close'。NULL = 迁移 0017 之前收集的，来源未知。 */
  strategy: text('strategy'),
})

export const absoluteQueueItems = sqliteTable('absolute_queue_items', {
  queueId: integer('queue_id').notNull().references(() => annotationQueues.id),
  position: integer('position').notNull(),
  postId: integer('post_id').notNull(),
  done: integer('done').notNull().default(0),
}, t => [primaryKey({ columns: [t.queueId, t.position] })])

export const pairwiseQueueItems = sqliteTable('pairwise_queue_items', {
  queueId: integer('queue_id').notNull().references(() => annotationQueues.id),
  position: integer('position').notNull(),
  postA: integer('post_a').notNull(),
  postB: integer('post_b').notNull(),
  done: integer('done').notNull().default(0),
}, t => [primaryKey({ columns: [t.queueId, t.position] })])

export const listwiseAnnotations = sqliteTable('listwise_annotations', {
  id: integer('id').primaryKey(),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  /** post_id 的 JSON 数组，呈现顺序 —— 留着让顺序效应可审计。 */
  postIds: text('post_ids').notNull(),
  /** post_id 的 JSON 数组，最好在前；`[]` = skip。 */
  ranking: text('ranking').notNull(),
  dimension: text('dimension').notNull(),
  rubricVersion: text('rubric_version').notNull(),
  sessionId: text('session_id').notNull(),
  elapsedMs: integer('elapsed_ms'),
  editedAt: text('edited_at'),
})

export const listwiseQueueItems = sqliteTable('listwise_queue_items', {
  queueId: integer('queue_id').notNull().references(() => annotationQueues.id),
  position: integer('position').notNull(),
  /** 这一屏的组成员，post_id 的 JSON 数组。 */
  postIds: text('post_ids').notNull(),
  done: integer('done').notNull().default(0),
}, t => [primaryKey({ columns: [t.queueId, t.position] })])

export const contentFlagEvents = sqliteTable('content_flag_events', {
  id: integer('id').primaryKey(),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  postId: integer('post_id').notNull(),
  /** SQL 侧有 CHECK (flag IN ('love','hate','none'))。 */
  flag: text('flag').$type<'love' | 'hate' | 'none'>().notNull(),
  sessionId: text('session_id').notNull(),
})

/** 打分事件流（append-only）：用户每写一次 `posts.score` 追加一行，镜像写入不记。 */
export const postScoreEvents = sqliteTable('post_score_events', {
  id: integer('id').primaryKey(),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  postId: integer('post_id').notNull(),
  /** 写入的新分，0 = 清空。 */
  score: integer('score').notNull(),
  /** 这张图动作之前的分。 */
  previous: integer('previous').notNull(),
  /** 1 = 来自批量打分。 */
  bulk: integer('bulk').notNull().default(0),
  /** 打分情境：NULL = 图库；`grade:<reason>` = 快速打分页的盲打。 */
  source: text('source'),
})

/** 快速打分页的参照图：每档固定几张典型图（见 0026_grading_anchors.sql）。 */
export const gradingAnchors = sqliteTable('grading_anchors', {
  grade: integer('grade').notNull(),
  position: integer('position').notNull(),
  postId: integer('post_id').notNull(),
}, t => [primaryKey({ columns: [t.grade, t.position] })])

/** 分档板：一屏按模型分预排、人工改档的图（见 0027_board_annotations.sql）。 */
export const boardAnnotations = sqliteTable('board_annotations', {
  id: integer('id').primaryKey(),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  /** 发牌时给的 id，UNIQUE：同一块板提交两次撞它。 */
  dealId: text('deal_id').notNull(),
  dimension: text('dimension').notNull(),
  rubricVersion: text('rubric_version').notNull(),
  sessionId: text('session_id').notNull(),
  /** 预排用的打分器。 */
  scorer: text('scorer').notNull(),
  /** 这一屏的采样方式。 */
  strategy: text('strategy').notNull(),
  /** 发牌时的探针比例。 */
  probeShare: real('probe_share').notNull(),
  elapsedMs: integer('elapsed_ms'),
})

export const boardAnnotationItems = sqliteTable('board_annotation_items', {
  boardId: integer('board_id').notNull().references(() => boardAnnotations.id, { onDelete: 'cascade' }),
  /** 发牌顺序（档内的呈现顺序）。 */
  position: integer('position').notNull(),
  postId: integer('post_id').notNull(),
  /** 发牌那一刻的模型原生分。 */
  modelScore: real('model_score').notNull(),
  modelTier: integer('model_tier').notNull(),
  /** 摆出来的档位；与 model_tier 不同的是探针。 */
  shownTier: integer('shown_tier').notNull(),
  finalTier: integer('final_tier').notNull(),
  /** SQL 侧有 CHECK (action IN ('moved','kept','untouched'))。 */
  action: text('action').$type<'moved' | 'kept' | 'untouched'>().notNull(),
}, t => [primaryKey({ columns: [t.boardId, t.position] })])

// ---------------------------------------------------------------- 内部 / 虚表

export const schemaVersions = sqliteTable('_schema_versions', {
  version: text('version').primaryKey(),
  appliedAt: text('applied_at').notNull().default(sql`CURRENT_TIMESTAMP`),
})

/**
 * `post_vectors_siglip2` 是 vec0 虚表：drizzle 表达不了 `CREATE VIRTUAL TABLE`，
 * 建表永远走手写 migration。这里只提供一个有类型的读写句柄。
 *
 * ⚠️ 写入时 rowid / 主键必须传 `BigInt` —— better-sqlite3 会把 JS number 按 REAL
 * 绑定，vec0 以 `Only integers are allowed for primary key values` 拒绝。
 */
export const postVectorsSiglip2 = sqliteTable('post_vectors_siglip2', {
  postId: integer('post_id').primaryKey(),
  embedding: float32Blob('embedding'),
})

/** SigLIP 2 so400m 的输出维度。 */
export const SIGLIP2_DIM = 1152

