/** `/v2/queues/status` —— 后台队列的完成情况、速度与剩余时间，给侧栏的同步状态区。 */
import { createRoute, z } from '@hono/zod-openapi'
import { CPU_QUEUE, GPU_QUEUE, INTERACTIVE_QUEUE, IO_QUEUE } from '@pictoria/contracts'
import { OK } from '../openapi.js'
import { LoopStatusSchema, SchedulerStatusSchema, schedulerStatus } from '../queue-status.js'
import { newRoutes } from '../env.js'

const QueueDepth = z
  .object({
    name: z.string(),
    queued: z.int(),
    running: z.int(),
  })
  .openapi('QueueDepth')

const QueuesStatus = z
  .object({
    scheduler: SchedulerStatusSchema,
    loops: z.array(LoopStatusSchema),
    queues: z.array(QueueDepth).openapi({ description: 'cairnq 各队列此刻排队 / 运行中的任务数；任务库还没连上时为空。' }),
  })
  .openapi('QueuesStatus')

/** 显示顺序：批处理的 GPU 队列、交互式 GPU 队列、IO、CPU。 */
const QUEUE_NAMES = [GPU_QUEUE, INTERACTIVE_QUEUE, IO_QUEUE, CPU_QUEUE] as const

export const queuesRoutes = newRoutes()

queuesRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/v2/queues/status',
    operationId: 'v2GetQueuesStatus',
    summary: 'GetQueuesStatus',
    description: 'Per-backfill progress (remaining, rate, ETA) plus queued/running counts of each cairnq queue.',
    responses: {
      200: { description: OK, content: { 'application/json': { schema: QueuesStatus } } },
    },
  }),
  async (c) => {
    const { state, error, loops } = schedulerStatus()
    const tasks = c.var.tasks.peek()
    // 按队列问，不问整张表：不带参数的 `stats()` 要把 retention 留着的全部终态行
    // （succeeded 1 小时、failed 24 小时）聚合一遍，而带队列名的走 (queue, status) 索引前缀。
    const queues = tasks
      ? await Promise.all(QUEUE_NAMES.map(async (name) => {
          const byStatus = (await tasks.stats(name))[name]
          return { name, queued: byStatus?.queued ?? 0, running: byStatus?.running ?? 0 }
        }))
      : []
    return c.json({ scheduler: { state, error }, loops, queues }, 200)
  },
)
