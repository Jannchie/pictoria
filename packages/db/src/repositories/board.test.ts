/**
 * 分档板：发牌（按目录聚屏、探针）、提交（动作由服务端定）、撤回、锚定率。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SqliteHandle } from '../connection.js'
import { createTestDb, insertPost } from '../testing.js'
import type { BoardEventIn, BoardItemIn } from './board.js'
import { BoardAlreadySubmittedError, boardShapeError, boardStats, recordBoard, retractBoard, sampleBoard } from './board.js'
import { sampleGradingDeck } from './grading.js'

let sqlite: SqliteHandle

/** 确定性的 rng，让抽样可复现。 */
function seeded(seed = 1): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

function silva(id: number, score: number) {
  sqlite.prepare('INSERT INTO post_aesthetic_scores (post_id, scorer, score) VALUES (?, \'silva\', ?)').run(id, score)
}

/** 一张带模型分的图，放在 `folder` 目录下。 */
function post(id: number, folder: string, model: number, score = 0) {
  sqlite
    .prepare('INSERT INTO posts (id, file_path, file_name, extension, width, height, score) VALUES (?, ?, ?, \'jpg\', 1, 1, ?)')
    .run(id, folder, `f${id}`, score)
  silva(id, model)
}

/** 模型档位 → 落在这一档正中的原生分。 */
const at = (tier: number) => (tier - 1) / 4

function item(postId: number, modelTier: number, over: Partial<BoardItemIn> = {}): BoardItemIn {
  return { postId, modelScore: at(modelTier), shownTier: modelTier, finalTier: modelTier, confirmed: false, ...over }
}

function board(items: BoardItemIn[], over: Partial<BoardEventIn> = {}): BoardEventIn {
  return { dealId: 'deal-1', dimension: 'overall', rubricVersion: 'overall-v1', sessionId: 's1', strategy: 'artist', probeShare: 0.125, items, ...over }
}

interface ItemRow { position: number, post_id: number, model_tier: number, shown_tier: number, final_tier: number, action: string }
const rows = () =>
  sqlite
    .prepare<[], ItemRow>('SELECT position, post_id, model_tier, shown_tier, final_tier, action FROM board_annotation_items ORDER BY board_id, position')
    .all()

beforeEach(() => {
  sqlite = createTestDb()
})

afterEach(() => {
  sqlite.close()
})

describe('sampleBoard', () => {
  it('一屏来自同一个目录，只发没打过分、有模型分的组代表', () => {
    for (let i = 0; i < 40; i++)
      post(100 + i, 'artist/a', 0.5)
    for (let i = 0; i < 40; i++)
      post(200 + i, 'artist/b', 0.5)
    post(300, 'artist/a', 0.5, 4) // 打过分
    insertPost(sqlite, { id: 301 }) // 没有模型分
    post(302, 'artist/a', 0.5)
    sqlite.prepare('UPDATE posts SET canonical_post_id = 100 WHERE id = 302').run() // 近重复成员

    const deal = sampleBoard(sqlite, 24, seeded())

    const ids = deal.items.map(i => i.postId)
    expect(ids.length).toBe(24)
    expect(new Set(ids).size).toBe(24)
    expect(ids.every(id => id < 300)).toBe(true)
    const folders = new Set(ids.map(id => (id < 200 ? 'a' : 'b')))
    expect(folders.size).toBe(1)
    expect(deal.strategy).toBe('artist')
  })

  it('一个目录不够一屏时接下一个目录', () => {
    for (let i = 0; i < 10; i++)
      post(100 + i, 'artist/a', 0.5)
    for (let i = 0; i < 10; i++)
      post(200 + i, 'artist/b', 0.5)

    expect(sampleBoard(sqlite, 16, seeded()).items.length).toBe(16)
  })

  it('探针占 1/8，上下各半，都只偏一档；其余摆在模型档位', () => {
    for (let i = 0; i < 48; i++)
      post(100 + i, 'artist/a', 0.5) // 模型档位 3

    const deal = sampleBoard(sqlite, 48, seeded())

    const shown = deal.items.map(i => i.shownTier)
    expect(shown.filter(t => t === 4).length).toBe(3)
    expect(shown.filter(t => t === 2).length).toBe(3)
    expect(shown.filter(t => t === 3).length).toBe(42)
    expect(deal.probeShare).toBe(0.125)
  })

  it('顶到头的档位，探针往里摆', () => {
    for (let i = 0; i < 48; i++)
      post(100 + i, 'artist/a', 1) // 模型档位 5：没有 6 档可摆

    const shown = sampleBoard(sqlite, 48, seeded()).items.map(i => i.shownTier)

    expect(shown.filter(t => t === 4).length).toBe(6)
    expect(shown.every(t => t === 4 || t === 5)).toBe(true)
  })

  it('上过板的图不再发', () => {
    for (let i = 0; i < 12; i++)
      post(100 + i, 'artist/a', 0.5)
    recordBoard(sqlite, board([100, 101, 102, 103].map(id => item(id, 3))))

    const ids = sampleBoard(sqlite, 12, seeded()).items.map(i => i.postId)

    expect(ids.length).toBe(8)
    expect(ids.some(id => id <= 103)).toBe(false)
  })

  it('库里没有可发的图时是一块空板', () => {
    expect(sampleBoard(sqlite, 12, seeded()).items).toEqual([])
  })

  it('每次发牌的 dealId 都不同', () => {
    expect(sampleBoard(sqlite, 12).dealId).not.toBe(sampleBoard(sqlite, 12).dealId)
  })
})

describe('recordBoard', () => {
  it('动作由档位和确认推出：换档 = moved，确认 = kept，其余 = untouched', () => {
    const receipt = recordBoard(sqlite, board([
      item(1, 3, { finalTier: 5 }),
      item(2, 3, { confirmed: true }),
      item(3, 3),
      item(4, 3, { finalTier: 2, confirmed: true }), // 换了档就是 moved，确认与否不改变它
    ]))

    expect(rows().map(r => [r.post_id, r.final_tier, r.action])).toEqual([
      [1, 5, 'moved'],
      [2, 3, 'kept'],
      [3, 3, 'untouched'],
      [4, 2, 'moved'],
    ])
    expect(receipt).toMatchObject({ moved: 2, kept: 1, untouched: 1, probes: 0, probesActed: 0 })
  })

  it('模型档位从回传的模型分算出，探针（摆的档位 ≠ 模型档位）单独计数', () => {
    const receipt = recordBoard(sqlite, board([
      item(1, 3, { shownTier: 4, finalTier: 3 }), // 探针，被挪回去了
      item(2, 3, { shownTier: 2, finalTier: 2 }), // 探针，没人动
      item(3, 4),
    ]))

    expect(rows().map(r => [r.model_tier, r.shown_tier, r.action])).toEqual([[3, 4, 'moved'], [3, 2, 'untouched'], [4, 4, 'untouched']])
    expect(receipt).toMatchObject({ probes: 2, probesActed: 1 })
  })

  it('不写 posts.score，也不写打分事件', () => {
    insertPost(sqlite, { id: 1 })
    insertPost(sqlite, { id: 2 })

    recordBoard(sqlite, board([item(1, 3, { finalTier: 5 }), item(2, 3, { confirmed: true })]))

    expect(sqlite.prepare('SELECT score FROM posts ORDER BY id').pluck().all()).toEqual([0, 0])
    expect(sqlite.prepare('SELECT COUNT(*) FROM post_score_events').pluck().get()).toBe(0)
  })

  it('同一个 dealId 提交第二次 → 抛错，什么都不多写', () => {
    recordBoard(sqlite, board([item(1, 3), item(2, 3)]))

    expect(() => recordBoard(sqlite, board([item(3, 3), item(4, 3)]))).toThrow(BoardAlreadySubmittedError)
    expect(rows().map(r => r.post_id)).toEqual([1, 2])
  })

  it('中途撞上约束时整块板回滚', () => {
    const bad = board([item(1, 3), item(2, 3, { shownTier: 5, finalTier: 5 })]) // 离模型档位两档：过不了 CHECK

    expect(() => recordBoard(sqlite, bad)).toThrow()
    expect(sqlite.prepare('SELECT COUNT(*) FROM board_annotations').pluck().get()).toBe(0)
    expect(rows()).toEqual([])
  })
})

describe('boardShapeError', () => {
  const ok = [item(1, 3), item(2, 4)]

  it('合法的板没有错误', () => {
    expect(boardShapeError({ items: ok })).toBeNull()
  })

  it.each([
    ['少于两张', [item(1, 3)]],
    ['重复的图', [item(1, 3), item(1, 3)]],
    ['档位越界', [item(1, 3, { finalTier: 6 }), item(2, 3)]],
    ['档位不是整数', [item(1, 3, { finalTier: 2.5 }), item(2, 3)]],
    ['模型分越界', [item(1, 3, { modelScore: 1.2 }), item(2, 3)]],
    ['摆的档位离模型档位两档', [item(1, 3, { shownTier: 5 }), item(2, 3)]],
  ])('%s → 报错', (_name, items) => {
    expect(boardShapeError({ items })).not.toBeNull()
  })
})

describe('retractBoard', () => {
  it('删掉板和它的每一行；图重新可以上板', () => {
    for (let i = 0; i < 12; i++)
      post(100 + i, 'artist/a', 0.5)
    const { id } = recordBoard(sqlite, board([100, 101].map(pid => item(pid, 3))))

    expect(retractBoard(sqlite, { id, sessionId: 's1' })).toBe(1)

    expect(rows()).toEqual([])
    expect(sampleBoard(sqlite, 12, seeded()).items.length).toBe(12)
  })

  it('别的会话撤不掉', () => {
    const { id } = recordBoard(sqlite, board([item(1, 3), item(2, 3)]))

    expect(retractBoard(sqlite, { id, sessionId: 'someone-else' })).toBe(0)
    expect(rows().length).toBe(2)
  })
})

describe('boardStats', () => {
  /** 每个方向 `n` 张探针，其中 `stay` 张被确认留在摆出来的档位，其余被挪回模型档位。 */
  function probes(n: number, stay: number): BoardItemIn[] {
    const out: BoardItemIn[] = []
    for (const [arm, delta] of [1, -1].entries()) {
      for (let i = 0; i < n; i++) {
        const shown = 3 + delta
        out.push(item(1000 + arm * n + i, 3, i < stay ? { shownTier: shown, finalTier: shown, confirmed: true } : { shownTier: shown, finalTier: 3 }))
      }
    }
    return out
  }

  it('探针全被挪回去 → 0；全被留在原地 → 1；一半一半 → 0.5', () => {
    recordBoard(sqlite, board(probes(8, 0), { dealId: 'a' }))
    expect(boardStats(sqlite, 'overall').alpha).toBe(0)

    sqlite.exec('DELETE FROM board_annotations')
    recordBoard(sqlite, board(probes(8, 8), { dealId: 'b' }))
    expect(boardStats(sqlite, 'overall').alpha).toBe(1)

    sqlite.exec('DELETE FROM board_annotations')
    recordBoard(sqlite, board(probes(8, 4), { dealId: 'c' }))
    expect(boardStats(sqlite, 'overall').alpha).toBe(0.5)
  })

  it('没人动过的探针不参与；探针太少时不给数', () => {
    const idle = [item(1, 3, { shownTier: 4, finalTier: 4 }), item(2, 3, { shownTier: 2, finalTier: 2 })]
    recordBoard(sqlite, board([...probes(2, 0), ...idle]))

    expect(boardStats(sqlite, 'overall')).toEqual({ boards: 1, moved: 4, kept: 0, untouched: 2, probesUp: 2, probesDown: 2, alpha: null })
  })

  it('按维度分开统计', () => {
    recordBoard(sqlite, board([item(1, 3), item(2, 3)]))

    expect(boardStats(sqlite, 'color').boards).toBe(0)
  })
})

describe('快速打分的抽牌', () => {
  it('一周内上过板的图不进盲打：刚看过模型摆的档位', () => {
    insertPost(sqlite, { id: 1 })
    insertPost(sqlite, { id: 2 })
    recordBoard(sqlite, board([item(1, 3), item(9, 3)]))

    expect(sampleGradingDeck(sqlite, 10, seeded()).map(p => p.postId)).toEqual([2])

    sqlite.prepare('UPDATE board_annotations SET created_at = datetime(\'now\', \'-8 days\')').run()
    expect(sampleGradingDeck(sqlite, 10, seeded()).map(p => p.postId).sort()).toEqual([1, 2])
  })
})
