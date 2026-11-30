/**
 * `/v2/annotations/board`：分档板 —— 发一屏按模型分预排的图、收回改好的档位、撤回、锚定率。
 *
 * 选图、探针、动作的判定都在 `@pictoria/db` 的 `repositories/board.ts`；为什么板上的结果
 * 不写 `posts.score` 见 `0027_board_annotations.sql`。
 */
import { createRoute, z } from '@hono/zod-openapi'
import {
  BOARD_DEFAULT_SIZE,
  BOARD_MAX_SIZE,
  BOARD_MIN_SIZE,
  BOARD_STRATEGIES,
  BoardAlreadySubmittedError,
  boardShapeError,
  boardStats,
  MAX_POST_SCORE,
  postsInOrder,
  recordBoard,
  retractBoard,
  VALID_DIMENSIONS,
} from '@pictoria/db'
import { newRoutes } from '../env.js'
import { CREATED, OK, errors, fail } from '../openapi.js'
import { DeletedPublic, QueueItemPostPublic, toQueuePost } from './annotation-shared.js'

const Tier = z.int().min(1).max(MAX_POST_SCORE)

const BoardDealItemPublic = z
  .object({
    post: QueueItemPostPublic,
    modelScore: z.number().describe('The model score this picture was dealt with. Send it back unchanged; the page must not show it.'),
    shownTier: Tier.describe('The tier (1-5) to place the picture in. Usually the model\'s tier; a probe is one tier off.'),
  })
  .openapi('BoardDealItemPublic')

const BoardDealPublic = z
  .object({
    dealId: z.string().describe('Identifies this deal; a deal can be submitted once.'),
    strategy: z.enum(BOARD_STRATEGIES),
    probeShare: z.number().describe('Share of pictures deliberately placed one tier off, to measure anchoring.'),
    items: z.array(BoardDealItemPublic).describe('Shuffled. Show the pictures of a tier in this order.'),
  })
  .openapi('BoardDealPublic')

const BoardItemIn = z
  .object({
    postId: z.int(),
    modelScore: z.number(),
    shownTier: Tier,
    finalTier: Tier,
    confirmed: z.boolean().describe('The user explicitly confirmed this picture where it was shown. A picture that was neither moved nor confirmed is recorded as untouched and is never used as a judgement.'),
  })
  .openapi('BoardItemIn')

const BoardSubmitIn = z
  .object({
    dealId: z.string().min(1),
    dimension: z.enum(VALID_DIMENSIONS),
    rubricVersion: z.string(),
    sessionId: z.string(),
    strategy: z.enum(BOARD_STRATEGIES),
    probeShare: z.number().min(0).max(1),
    elapsedMs: z.int().nullable().optional(),
    items: z.array(BoardItemIn).max(BOARD_MAX_SIZE).describe('Every dealt picture, in dealt order — the untouched ones too.'),
  })
  .superRefine((e, ctx) => {
    const problem = boardShapeError(e)
    if (problem)
      ctx.addIssue({ code: 'custom', path: problem.field.split('.'), message: problem.message })
  })
  .openapi('BoardSubmitIn')

const BoardReceiptPublic = z
  .object({
    id: z.int(),
    moved: z.int(),
    kept: z.int(),
    untouched: z.int(),
    probes: z.int().describe('How many pictures of this board were probes. Only revealed here, after submitting.'),
    probesActed: z.int().describe('Probes that were moved or confirmed.'),
  })
  .openapi('BoardReceiptPublic')

const BoardUndoIn = z.object({ id: z.int(), sessionId: z.string() }).openapi('BoardUndoIn')

const BoardStatsPublic = z
  .object({
    boards: z.int(),
    moved: z.int(),
    kept: z.int(),
    untouched: z.int(),
    probesUp: z.int().describe('Acted-on probes that were shown one tier above the model\'s.'),
    probesDown: z.int(),
    alpha: z.number().nullable().describe('Anchoring: 0 = where a probe ends up does not depend on where it was shown, 1 = pictures stay where they are put. Null until enough probes were acted on.'),
  })
  .openapi('BoardStatsPublic')

export const boardRoutes = newRoutes()

boardRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/v2/annotations/board/deal',
    operationId: 'v2DealBoard',
    summary: 'DealBoard',
    description: 'Deal one board: never-graded pictures from one folder (topped up from others), each placed in the tier the model gives it, except a random eighth placed one tier off as probes. Pictures that were on a submitted board are not dealt again. Empty when nothing is left.',
    request: {
      query: z.object({
        limit: z.coerce.number().int().min(BOARD_MIN_SIZE).max(BOARD_MAX_SIZE).default(BOARD_DEFAULT_SIZE)
          .openapi({ param: { name: 'limit', in: 'query', required: false }, type: 'integer', default: BOARD_DEFAULT_SIZE }),
      }),
    },
    responses: {
      200: { description: OK, content: { 'application/json': { schema: BoardDealPublic } } },
      ...errors(400),
    },
  }),
  async (c) => {
    // 发牌要对全部没打过分的图按目录 GROUP BY（真库上是秒级），走读线程
    const deal = await c.var.reads.sampleBoard(c.req.valid('query').limit)
    const posts = new Map(postsInOrder(c.var.db, deal.items.map(i => i.postId)).map(p => [p.post_id, p]))
    return c.json(
      {
        dealId: deal.dealId,
        strategy: deal.strategy,
        probeShare: deal.probeShare,
        items: deal.items.flatMap((item) => {
          const row = posts.get(item.postId)
          return row ? [{ post: toQueuePost(row), modelScore: item.modelScore, shownTier: item.shownTier }] : []
        }),
      },
      200,
    )
  },
)

boardRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/v2/annotations/board',
    operationId: 'v2SubmitBoard',
    summary: 'SubmitBoard',
    description: 'Submit one board. Each picture is recorded as moved (its tier changed), kept (explicitly confirmed) or untouched; this never writes post scores. 409 if this deal was already submitted (nothing is written).',
    request: { body: { required: true, content: { 'application/json': { schema: BoardSubmitIn } } } },
    responses: {
      201: { description: CREATED, content: { 'application/json': { schema: BoardReceiptPublic } } },
      ...errors(400, 409),
    },
  }),
  (c) => {
    try {
      return c.json(recordBoard(c.var.db, c.req.valid('json')), 201)
    }
    catch (err) {
      if (err instanceof BoardAlreadySubmittedError)
        return fail(409, 'BoardAlreadySubmittedError', `Board ${err.dealId} was already submitted.`)
      throw err
    }
  },
)

boardRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/v2/annotations/board/undo',
    operationId: 'v2UndoBoard',
    summary: 'UndoBoard',
    description: 'Retract a board this session just submitted. Deletes it outright, so it never reaches training exports and its pictures can be dealt again. Only a board whose session_id matches is touched.',
    request: { body: { required: true, content: { 'application/json': { schema: BoardUndoIn } } } },
    responses: {
      200: { description: OK, content: { 'application/json': { schema: DeletedPublic } } },
      ...errors(400),
    },
  }),
  c => c.json({ deleted: retractBoard(c.var.db, c.req.valid('json')) }, 200),
)

boardRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/v2/annotations/board/stats',
    operationId: 'v2BoardStats',
    summary: 'BoardStats',
    description: 'What the boards submitted so far add up to, and the anchoring measured from their probes.',
    request: {
      query: z.object({
        dimension: z.enum(VALID_DIMENSIONS).default('overall')
          .openapi({ param: { name: 'dimension', in: 'query', required: false } }),
      }),
    },
    responses: {
      200: { description: OK, content: { 'application/json': { schema: BoardStatsPublic } } },
      ...errors(400),
    },
  }),
  c => c.json(boardStats(c.var.db, c.req.valid('query').dimension), 200),
)
