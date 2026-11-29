/**
 * 有 CHECK 约束的词表必须和迁移后的 schema 逐字一致：代码多一个值，那个值写库时撞 CHECK
 * 变成 500；少一个值，库里合法的行在路由的 `z.enum` 那里过不去。读的是跑完全部迁移之后
 * `sqlite_master` 里的建表语句，所以重建表的迁移（0016 改队列 kind）也算在内。
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createTestDb } from '../testing.js'
import type { SqliteHandle } from '../connection.js'
import { MUTABLE_KINDS, VALID_CONTENT_FLAGS, VALID_WINNERS } from './annotation-vocab.js'

let sqlite: SqliteHandle

beforeAll(() => {
  sqlite = createTestDb()
})

afterAll(() => sqlite.close())

/** `CREATE TABLE <table>` 里 `<column> … CHECK (<column> IN ('a', 'b'))` 的取值。 */
function checkValues(table: string, column: string): string[] {
  const row = sqlite.prepare<[string], { sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
  const m = row?.sql.match(new RegExp(String.raw`CHECK\s*\(\s*${column}\s+IN\s*\(([^)]*)\)`))
  if (!m)
    throw new Error(`no CHECK (${column} IN …) on ${table}`)
  return [...m[1]!.matchAll(/'([^']*)'/g)].map(v => v[1]!)
}

it.each([
  ['pairwise_annotations', 'winner', VALID_WINNERS],
  ['content_flag_events', 'flag', VALID_CONTENT_FLAGS],
  ['annotation_queues', 'kind', MUTABLE_KINDS],
])('%s.%s 的 CHECK 与词表一致', (table, column, vocab) => {
  expect(checkValues(table, column).toSorted()).toEqual([...vocab].toSorted())
})
