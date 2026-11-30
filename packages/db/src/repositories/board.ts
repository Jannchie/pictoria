/**
 * 分档板：一屏没打过分的图，按模型分预先摆进 5~1 档，用户只动不同意的，一次提交。
 *
 * 为什么长这样、为什么不写 `posts.score`、探针是什么：见 `0027_board_annotations.sql`。
 * 这里只说和代码直接相关的三条：
 *
 * - **动作由服务端定**。客户端只回报每张图最终在哪一档、有没有被明确确认；`moved` /
 *   `kept` / `untouched` 在 `recordBoard` 里从这两件事推出来，于是"没动过的图被记成确认"
 *   这种事只可能是界面上真的点了确认，而不可能是客户端填错了一个枚举。
 * - **按目录聚屏**（`strategy = 'artist'`）。目录基本就是画师；模型剩下的误差主要是
 *   画师内部分不开（画师内 0.57，画师间 0.89），而人把同一个画师的图并排摆着比的时候
 *   最准。一屏尽量来自同一个目录，不够再接下一个。
 * - **只发没打过分的组代表**，上过板的不再发。于是板永远碰不到已有的人工分，也不会把
 *   同一张图带着模型的答案问第二遍。
 */
import type BetterSqlite3 from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { MAX_POST_SCORE } from '../post-values.js'
import { AESTHETIC_SCORES_TABLE, SILVA } from '../scorers.js'
import { roundGrade } from './grading.js'
import { shuffle, takeRandom } from './sampling-random.js'

export const BOARD_ACTIONS = ['moved', 'kept', 'untouched'] as const
export type BoardAction = typeof BOARD_ACTIONS[number]
export const BOARD_STRATEGIES = ['artist'] as const
export type BoardStrategy = typeof BOARD_STRATEGIES[number]

/** 一块板的张数。下限是"还凑得出跨档关系"，上限是一屏还看得过来。 */
export const BOARD_MIN_SIZE = 12
export const BOARD_MAX_SIZE = 80
export const BOARD_DEFAULT_SIZE = 48

/**
 * 探针比例：1/8，48 张的板是 6 张（上下各 3）。
 *
 * 探针对用户是纯成本（故意摆错，逼你多动一次），所以不能多；但锚定率是按"被你动过的
 * 探针"估的，训练侧攒够 40 张才肯用任何一块板 —— 1/8 时大约十块板，比例再低，前几百张
 * 图的工夫都压在仓里用不上。
 */
export const BOARD_PROBE_SHARE = 0.125

/** 一个目录至少有这么多张可发的图，才值得拿来起一屏；不够一屏时用它凑的也是整块的画师。 */
const SEED_FOLDER_MIN = 8

/** 界面上显示锚定率至少要每个方向这么多张被动过的探针；再少，那个数只是噪声。 */
const STATS_MIN_PROBES_PER_ARM = 5

export interface BoardDealItem {
  postId: number
  /** 模型原生分，原样回传。 */
  modelScore: number
  /** 摆在哪一档。大多数等于模型档位；探针差一档。 */
  shownTier: number
}

export interface BoardDeal {
  dealId: string
  strategy: BoardStrategy
  probeShare: number
  /** 已打乱：档内按这个顺序呈现，位置不泄露模型分的高低。 */
  items: BoardDealItem[]
}

/** 可以上板的图：没打过分的组代表，有模型分，没上过板。 */
const ELIGIBLE_FROM
  = `FROM posts p JOIN ${AESTHETIC_SCORES_TABLE} s ON s.post_id = p.id AND s.scorer = '${SILVA.name}' `
    + 'WHERE p.score = 0 AND p.canonical_post_id IS NULL '
    + 'AND NOT EXISTS (SELECT 1 FROM board_annotation_items i WHERE i.post_id = p.id)'

/** 按权重抽一个下标；权重全为 0 时返回 -1。 */
function pickWeighted(weights: number[], rng: () => number): number {
  const total = weights.reduce((a, b) => a + b, 0)
  if (total <= 0)
    return -1
  let r = rng() * total
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!
    if (r < 0)
      return i
  }
  return weights.length - 1
}

/**
 * 发一块 `count` 张的板。库里可发的图不够时返回的就少，一张都没有时 `items` 为空。
 *
 * 目录按 `min(可发张数, count)` 加权抽：能独自凑满一屏的目录机会均等（否则几千张的大目录
 * 会霸占每一块板），凑不满的按能出几张算。
 */
export function sampleBoard(
  sqlite: BetterSqlite3.Database,
  count: number = BOARD_DEFAULT_SIZE,
  rng: () => number = Math.random,
): BoardDeal {
  const folders = sqlite
    .prepare<[], { file_path: string, n: number }>(`SELECT p.file_path, COUNT(*) AS n ${ELIGIBLE_FROM} GROUP BY p.file_path`)
    .all()
  // 小目录只在没有像样的目录可选时才上：三五张图的目录凑出来的是一屏互不相干的图
  const seeds = folders.filter(f => f.n >= SEED_FOLDER_MIN)
  const pool = seeds.length ? seeds : folders
  const inFolder = sqlite.prepare<[string], { id: number, score: number }>(
    `SELECT p.id, s.score ${ELIGIBLE_FROM} AND p.file_path = ?`,
  )

  const picked: Array<{ id: number, score: number }> = []
  const weights = pool.map(f => Math.min(f.n, count))
  while (picked.length < count) {
    const at = pickWeighted(weights, rng)
    if (at === -1)
      break
    weights[at] = 0
    picked.push(...takeRandom(inFolder.all(pool[at]!.file_path), count - picked.length, rng))
  }

  // 探针：随机挑 1/8，上下交替以保证两个方向张数相当；顶到头的档位就反过来摆。
  const order = shuffle(picked.map((_, i) => i), rng)
  const probes = new Map<number, number>()
  let sign = rng() < 0.5 ? 1 : -1
  for (const i of order.slice(0, Math.round(picked.length * BOARD_PROBE_SHARE))) {
    probes.set(i, sign)
    sign = -sign
  }
  const items = picked.map((p, i): BoardDealItem => {
    const tier = roundGrade(p.score)!
    const delta = probes.get(i) ?? 0
    const shown = tier + delta
    return { postId: p.id, modelScore: p.score, shownTier: isTier(shown) ? shown : tier - delta }
  })
  return { dealId: randomUUID(), strategy: 'artist', probeShare: BOARD_PROBE_SHARE, items: shuffle(items, rng) }
}

export interface BoardItemIn {
  postId: number
  /** 发牌时给的模型原生分，原样回传。 */
  modelScore: number
  shownTier: number
  finalTier: number
  /** 用户明确确认了这张图（留在原档时才有意义；换了档的图本身就是判断）。 */
  confirmed: boolean
}

export interface BoardEventIn {
  dealId: string
  dimension: string
  rubricVersion: string
  sessionId: string
  strategy: BoardStrategy
  probeShare: number
  elapsedMs?: number | null
  /** 发牌顺序。 */
  items: BoardItemIn[]
}

function isTier(v: number): boolean {
  return Number.isInteger(v) && v >= 1 && v <= MAX_POST_SCORE
}

/**
 * 提交的结构校验，返回错误描述或 `null`。路由的 zod schema 用它做 superRefine。
 *
 * `shownTier` 必须是模型档位或它的相邻档：发牌只会产生这两种，别的值说明客户端把档位
 * 弄乱了 —— 那样的行进了库，探针的位移方向就不再可信。
 */
export function boardShapeError(
  { items }: Pick<BoardEventIn, 'items'>,
): { field: string, message: string } | null {
  if (items.length < 2)
    return { field: 'items', message: 'a board needs at least two pictures' }
  if (new Set(items.map(i => i.postId)).size !== items.length)
    return { field: 'items', message: 'postId must be distinct within a board' }
  for (const [n, item] of items.entries()) {
    if (!(Number.isFinite(item.modelScore) && item.modelScore >= 0 && item.modelScore <= 1))
      return { field: `items.${n}.modelScore`, message: `modelScore ${item.modelScore} is outside [0, 1]` }
    if (!isTier(item.shownTier) || !isTier(item.finalTier))
      return { field: `items.${n}`, message: 'shownTier and finalTier must be integers from 1 to 5' }
    if (Math.abs(item.shownTier - roundGrade(item.modelScore)!) > 1)
      return { field: `items.${n}.shownTier`, message: `shownTier ${item.shownTier} is more than one tier from the model's` }
  }
  return null
}

/** 同一个 `dealId` 提交了第二次（双击、两个标签页、重放的请求）。整笔事务回滚，路由回 409。 */
export class BoardAlreadySubmittedError extends Error {
  override name = 'BoardAlreadySubmittedError'
  constructor(readonly dealId: string) {
    super(`board ${dealId} was already submitted`)
  }
}

export interface BoardReceipt {
  id: number
  moved: number
  kept: number
  untouched: number
  /** 这块板里探针的张数，以及其中被你动过（换档或确认）的张数。提交后才揭晓。 */
  probes: number
  probesActed: number
}

function actionOf(item: BoardItemIn): BoardAction {
  if (item.finalTier !== item.shownTier)
    return 'moved'
  return item.confirmed ? 'kept' : 'untouched'
}

/**
 * 写一块板：一行 `board_annotations` + 每张图一行，原子地。
 *
 * 调用方应先过 `boardShapeError`；表上的 CHECK 是第二道。**不碰 `posts`** —— 见文件头。
 */
export function recordBoard(sqlite: BetterSqlite3.Database, e: BoardEventIn): BoardReceipt {
  const insertItem = sqlite.prepare(
    'INSERT INTO board_annotation_items (board_id, position, post_id, model_score, model_tier, shown_tier, final_tier, action) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
  return sqlite.transaction((): BoardReceipt => {
    if (sqlite.prepare('SELECT 1 FROM board_annotations WHERE deal_id = ?').get(e.dealId) !== undefined)
      throw new BoardAlreadySubmittedError(e.dealId)
    const id = Number(sqlite
      .prepare(
        'INSERT INTO board_annotations (deal_id, dimension, rubric_version, session_id, scorer, strategy, probe_share, elapsed_ms) '
        + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(e.dealId, e.dimension, e.rubricVersion, e.sessionId, SILVA.name, e.strategy, e.probeShare, e.elapsedMs ?? null)
      .lastInsertRowid)
    const receipt: BoardReceipt = { id, moved: 0, kept: 0, untouched: 0, probes: 0, probesActed: 0 }
    for (const [position, item] of e.items.entries()) {
      const modelTier = roundGrade(item.modelScore)!
      const action = actionOf(item)
      insertItem.run(id, position, item.postId, item.modelScore, modelTier, item.shownTier, item.finalTier, action)
      receipt[action]++
      if (item.shownTier !== modelTier) {
        receipt.probes++
        if (action !== 'untouched')
          receipt.probesActed++
      }
    }
    return receipt
  })()
}

/**
 * 撤回本会话刚提交的一块板，返回删掉的板数（0 或 1）。每张图的行随外键级联一起走。
 *
 * 和其它标注的撤回一样是真删而不是打标记：读者（训练导出、发牌时的"上过板"判断）
 * 都按"表里有就是有"读。`sessionId` 是护栏：过期的客户端伸不进别的会话。
 */
export function retractBoard(
  sqlite: BetterSqlite3.Database,
  { id, sessionId }: { id: number, sessionId: string },
): number {
  return sqlite.prepare('DELETE FROM board_annotations WHERE id = ? AND session_id = ?').run(id, sessionId).changes
}

export interface BoardStats {
  boards: number
  moved: number
  kept: number
  untouched: number
  /** 被动过的探针：摆高一档的 / 摆低一档的。 */
  probesUp: number
  probesDown: number
  /**
   * 锚定率：0 = 探针最终在哪儿与它被摆到哪边无关，1 = 摆哪儿留哪儿。探针太少时为 null。
   * 定义见 0027_board_annotations.sql；训练侧（SILVA 的 `silva_train.boards`）用同一个式子
   * 自己再算一遍并带上标准误，这里只是给人看的。
   */
  alpha: number | null
}

export function boardStats(sqlite: BetterSqlite3.Database, dimension: string): BoardStats {
  const scoped = 'FROM board_annotation_items i JOIN board_annotations b ON b.id = i.board_id WHERE b.dimension = ?'
  const boards = sqlite
    .prepare<[string], number>('SELECT COUNT(*) FROM board_annotations WHERE dimension = ?')
    .pluck()
    .get(dimension)!
  const byAction = new Map(
    sqlite
      .prepare<[string], { action: BoardAction, n: number }>(`SELECT i.action, COUNT(*) AS n ${scoped} GROUP BY i.action`)
      .all(dimension)
      .map(r => [r.action, r.n]),
  )
  const arms = new Map(
    sqlite
      .prepare<[string], { delta: number, n: number, shift: number }>(
        `SELECT i.shown_tier - i.model_tier AS delta, COUNT(*) AS n, AVG(i.final_tier - i.model_tier) AS shift ${scoped} `
        + 'AND i.shown_tier != i.model_tier AND i.action != \'untouched\' GROUP BY delta',
      )
      .all(dimension)
      .map(r => [r.delta, r]),
  )
  const up = arms.get(1)
  const down = arms.get(-1)
  const measurable = up && down && Math.min(up.n, down.n) >= STATS_MIN_PROBES_PER_ARM
  return {
    boards,
    moved: byAction.get('moved') ?? 0,
    kept: byAction.get('kept') ?? 0,
    untouched: byAction.get('untouched') ?? 0,
    probesUp: up?.n ?? 0,
    probesDown: down?.n ?? 0,
    alpha: measurable ? Math.min(1, Math.max(0, (up.shift - down.shift) / 2)) : null,
  }
}
