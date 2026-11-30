/**
 * `/v2/annotations/board`：发牌、提交、撤回、统计。打整条 `createApp` 栈。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestApp, requestJson, type TestApp } from '../testing/app.js'

let t: TestApp

beforeEach(() => {
  t = createTestApp()
})

afterEach(() => t.close())

/** `n` 张带模型分、没打过分的图，同一个目录。返回 id。 */
function seed(n: number, model = 0.5): number[] {
  return Array.from({ length: n }, (_, i) => {
    const id = t.insertPost('artist', `p${i}`, 'png')
    t.sqlite.prepare('INSERT INTO post_aesthetic_scores (post_id, scorer, score) VALUES (?, \'silva\', ?)').run(id, model)
    return id
  })
}

interface DealItem { post: { id: number }, modelScore: number, shownTier: number }

/** 把一副牌原样交回去：谁都没动。`edit` 可以改其中几张。 */
function submission(deal: { dealId: string, strategy: string, probeShare: number, items: DealItem[] }, edit: (item: any, i: number) => void = () => {}) {
  const items = deal.items.map((d, i) => {
    const item = { postId: d.post.id, modelScore: d.modelScore, shownTier: d.shownTier, finalTier: d.shownTier, confirmed: false }
    edit(item, i)
    return item
  })
  return { dealId: deal.dealId, dimension: 'overall', rubricVersion: 'overall-v1', sessionId: 's1', strategy: deal.strategy, probeShare: deal.probeShare, elapsedMs: 1200, items }
}

describe('GET /v2/annotations/board/deal', () => {
  it('回一屏带图片信息的牌，每张都有摆放档位', async () => {
    const ids = seed(16)

    const { status, body } = await requestJson(t.app, '/v2/annotations/board/deal?limit=16')

    expect(status).toBe(200)
    expect(body.strategy).toBe('artist')
    expect(body.dealId).toEqual(expect.any(String))
    expect(body.items.map((i: DealItem) => i.post.id).sort((a: number, b: number) => a - b)).toEqual(ids)
    expect(body.items[0]).toMatchObject({ post: { filePath: 'artist', extension: 'png' }, modelScore: 0.5 })
    expect(body.items.every((i: DealItem) => Math.abs(i.shownTier - 3) <= 1)).toBe(true)
  })

  it('库里没有可发的图 → 空板，不是错误', async () => {
    const { status, body } = await requestJson(t.app, '/v2/annotations/board/deal')

    expect(status).toBe(200)
    expect(body.items).toEqual([])
  })

  it('limit 越界 → 400', async () => {
    expect((await requestJson(t.app, '/v2/annotations/board/deal?limit=3')).status).toBe(400)
    expect((await requestJson(t.app, '/v2/annotations/board/deal?limit=500')).status).toBe(400)
  })
})

describe('POST /v2/annotations/board', () => {
  it('记下每张图的状态，回执里揭晓探针；posts.score 不动', async () => {
    seed(16)
    const { body: deal } = await requestJson(t.app, '/v2/annotations/board/deal?limit=16')
    const probe = deal.items.findIndex((i: DealItem) => i.shownTier !== 3)
    const plain = deal.items.map((i: DealItem, n: number) => (i.shownTier === 3 ? n : -1)).filter((n: number) => n >= 0)

    const { status, body } = await requestJson(t.app, '/v2/annotations/board', {
      method: 'POST',
      body: submission(deal, (item, i) => {
        if (i === probe)
          item.finalTier = 3 // 探针被挪回去
        if (i === plain[0])
          item.finalTier = 5
        if (i === plain[1])
          item.confirmed = true
      }),
    })

    expect(status).toBe(201)
    expect(body).toMatchObject({ moved: 2, kept: 1, untouched: 13, probes: 2, probesActed: 1 })
    expect(t.sqlite.prepare('SELECT COUNT(*) FROM board_annotation_items WHERE board_id = ?').pluck().get(body.id)).toBe(16)
    expect(t.sqlite.prepare('SELECT COUNT(*) FROM posts WHERE score != 0').pluck().get()).toBe(0)
    expect(t.sqlite.prepare('SELECT COUNT(*) FROM post_score_events').pluck().get()).toBe(0)
  })

  it('同一副牌提交第二次 → 409，不多写', async () => {
    seed(12)
    const { body: deal } = await requestJson(t.app, '/v2/annotations/board/deal?limit=12')
    await requestJson(t.app, '/v2/annotations/board', { method: 'POST', body: submission(deal) })

    const again = await requestJson(t.app, '/v2/annotations/board', { method: 'POST', body: submission(deal) })

    expect(again.status).toBe(409)
    expect(again.body.error).toBe('BoardAlreadySubmittedError')
    expect(t.sqlite.prepare('SELECT COUNT(*) FROM board_annotations').pluck().get()).toBe(1)
  })

  it('档位被客户端弄乱（离模型档位两档）→ 400，issue 指到那一张', async () => {
    seed(12)
    const { body: deal } = await requestJson(t.app, '/v2/annotations/board/deal?limit=12')

    const { status, body } = await requestJson(t.app, '/v2/annotations/board', {
      method: 'POST',
      body: submission(deal, (item, i) => {
        if (i === 4)
          item.shownTier = item.finalTier = 1
      }),
    })

    expect(status).toBe(400)
    expect(JSON.stringify(body.issues)).toContain('items.4.shownTier')
    expect(t.sqlite.prepare('SELECT COUNT(*) FROM board_annotations').pluck().get()).toBe(0)
  })

  it('提交过的图不再发', async () => {
    seed(24)
    const { body: first } = await requestJson(t.app, '/v2/annotations/board/deal?limit=12')
    await requestJson(t.app, '/v2/annotations/board', { method: 'POST', body: submission(first) })

    const { body: second } = await requestJson(t.app, '/v2/annotations/board/deal?limit=24')

    const seen = new Set(first.items.map((i: DealItem) => i.post.id))
    expect(second.items.length).toBe(12)
    expect(second.items.some((i: DealItem) => seen.has(i.post.id))).toBe(false)
  })
})

describe('POST /v2/annotations/board/undo', () => {
  it('撤回本会话的板；别的会话撤不掉', async () => {
    seed(12)
    const { body: deal } = await requestJson(t.app, '/v2/annotations/board/deal?limit=12')
    const { body: receipt } = await requestJson(t.app, '/v2/annotations/board', { method: 'POST', body: submission(deal) })

    const foreign = await requestJson(t.app, '/v2/annotations/board/undo', { method: 'POST', body: { id: receipt.id, sessionId: 'other' } })
    expect(foreign.body).toEqual({ deleted: 0 })

    const own = await requestJson(t.app, '/v2/annotations/board/undo', { method: 'POST', body: { id: receipt.id, sessionId: 's1' } })
    expect(own.body).toEqual({ deleted: 1 })
    expect(t.sqlite.prepare('SELECT COUNT(*) FROM board_annotation_items').pluck().get()).toBe(0)
  })
})

describe('GET /v2/annotations/board/stats', () => {
  it('没有板时全是 0，锚定率为 null', async () => {
    const { status, body } = await requestJson(t.app, '/v2/annotations/board/stats')

    expect(status).toBe(200)
    expect(body).toEqual({ boards: 0, moved: 0, kept: 0, untouched: 0, probesUp: 0, probesDown: 0, alpha: null })
  })

  it('提交之后计进去', async () => {
    seed(16)
    const { body: deal } = await requestJson(t.app, '/v2/annotations/board/deal?limit=16')
    await requestJson(t.app, '/v2/annotations/board', { method: 'POST', body: submission(deal, (item) => { item.confirmed = true }) })

    const { body } = await requestJson(t.app, '/v2/annotations/board/stats')

    expect(body).toMatchObject({ boards: 1, moved: 0, kept: 16, untouched: 0, probesUp: 1, probesDown: 1, alpha: null })
  })
})
