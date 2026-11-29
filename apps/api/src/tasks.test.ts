/**
 * `withCallDefaults`：队列由 `TASK_QUEUES` 补上（调用点手写的不一致就抛）；默认带紧轮询，
 * 调用点给了 `pollMs` 就整组归它。
 */
import type { CairnQ, CallOptions } from 'cairnq'
import { captionTask, textEmbedTask } from '@pictoria/contracts'
import { defineTask } from 'cairnq'
import { expect, it } from 'vitest'
import { withCallDefaults } from './tasks.js'

function recording() {
  const seen: Array<CallOptions | undefined> = []
  const tasks = { call: async (_t: unknown, _p?: unknown, opts?: CallOptions) => { seen.push(opts) } } as unknown as CairnQ
  return { tasks: withCallDefaults(tasks), seen }
}

it('队列查 TASK_QUEUES；没给 pollMs 就合并紧轮询，其余选项照传', async () => {
  const { tasks, seen } = recording()
  await tasks.call(captionTask, { imagePath: 'x' }, { timeoutMs: 1000 })
  await tasks.call(textEmbedTask, { prompt: 'x' })
  expect(seen).toEqual([
    { pollMs: 20, maxPollMs: 50, queue: 'io', timeoutMs: 1000 },
    { pollMs: 20, maxPollMs: 50, queue: 'gpu-interactive' },
  ])
})

it('给了 pollMs：原样传，不混入 maxPollMs', async () => {
  const { tasks, seen } = recording()
  await tasks.call(captionTask, { imagePath: 'x' }, { timeoutMs: 1000, pollMs: 500 })
  expect(seen).toEqual([{ timeoutMs: 1000, pollMs: 500, queue: 'io' }])
})

it('调用点传了和 TASK_QUEUES 不一致的队列：抛，不提交', async () => {
  const { tasks, seen } = recording()
  expect(() => tasks.call(captionTask, { imagePath: 'x' }, { queue: 'gpu' })).toThrow(/belongs to queue io/)
  expect(seen).toEqual([])
})

it('不在 TASK_QUEUES 里的任务：抛', async () => {
  const { tasks } = recording()
  expect(() => tasks.call(defineTask('nope'), {})).toThrow(/no queue in TASK_QUEUES/)
})
