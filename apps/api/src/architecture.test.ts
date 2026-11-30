/**
 * 后端（`apps/api`、`packages/db`、`packages/contracts`）的架构规则，逐文件扫源码钉住。
 *
 * 这些规则原来只写在 CLAUDE.md 里：今天都成立，但没有任何检查会在它们被打破时变红
 * （后端包没有 ESLint，见 docs/adr/0001）。每条规则旁边写着它防的是什么；要破例就改
 * 这里的允许清单，让破例在 diff 里看得见。
 *
 * 只看生产代码：`*.test.ts` 和 `__fixtures__/` 不扫（测试可以开库、可以 import 测试辅助）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

interface Source { rel: string, text: string }

function sourcesUnder(dir: string): Source[] {
  const out: Source[] = []
  const walk = (abs: string) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const child = path.join(abs, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== '__fixtures__')
          walk(child)
      }
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
        out.push({ rel: path.relative(REPO, child).split(path.sep).join('/'), text: fs.readFileSync(child, 'utf8') })
      }
    }
  }
  walk(path.join(REPO, dir))
  return out
}

const api = sourcesUnder('apps/api/src')
const db = sourcesUnder('packages/db/src')
const contracts = sourcesUnder('packages/contracts/src')

/** 文件里所有 `import … from 'x'` / `export … from 'x'` / `import('x')` 的模块说明符。 */
function specifiers(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]/g))
    out.push(m[1]!)
  for (const m of text.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g))
    out.push(m[1]!)
  for (const m of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g))
    out.push(m[1]!)
  return out
}

/** 相对说明符解析成仓库内路径（`routes/x.ts` 里的 `'../db.js'` → `apps/api/src/db.js`），按目标比对而不是按拼写。 */
function targets(s: Source): string[] {
  return specifiers(s.text).filter(spec => spec.startsWith('.')).map(spec => path.posix.join(path.posix.dirname(s.rel), spec))
}

/** 去掉注释再找代码里的用法 —— 注释里提到 `console.log` 不算违规。 */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
}

function violations(files: Source[], test: (s: Source) => string[]): string[] {
  return files.flatMap(s => test(s).map(v => `${s.rel} — ${v}`))
}

describe('backend architecture', () => {
  it('scans every backend package', () => {
    expect(api.length).toBeGreaterThan(40)
    expect(db.length).toBeGreaterThan(30)
    expect(contracts.length).toBeGreaterThan(2)
  })

  it('apps/api logs through log.ts only (no bare console.*)', () => {
    // 日志的格式、级别过滤、stdout/stderr 分流都在 `log.ts`；一行裸 console 绕开了全部三样。
    const found = violations(api.filter(s => s.rel !== 'apps/api/src/log.ts'), s =>
      [...code(s.text).matchAll(/\bconsole\.\w+/g)].map(m => m[0]))
    expect(found).toEqual([])
  })

  it('packages/db and packages/contracts do not log', () => {
    // 数据层只返回结果、抛错；记不记、记成什么级别是调用方（apps/api）的事。
    const found = violations([...db, ...contracts], s =>
      [...code(s.text).matchAll(/\bconsole\.\w+/g)].map(m => m[0]))
    expect(found).toEqual([])
  })

  it('routes get process handles from c.var, never by importing the singletons', () => {
    // `db.ts` 的 getDb() / `tasks.ts` 的 getTasks() 是进程级单例；路由 import 它们就绕过了
    // `createApp({ db, tasks })` 的注入，测试里会悄悄打开真库（见 env.ts）。
    const SINGLETONS = new Set(['apps/api/src/db.js', 'apps/api/src/tasks.js', 'apps/api/src/index.js'])
    const found = violations(api.filter(s => s.rel.startsWith('apps/api/src/routes/')), s =>
      targets(s).filter(t => SINGLETONS.has(t)))
    expect(found).toEqual([])
  })

  it('only index.ts opens the process-wide database handle', () => {
    const found = violations(api.filter(s => s.rel !== 'apps/api/src/index.ts'), s =>
      targets(s).filter(t => t === 'apps/api/src/db.js'))
    expect(found).toEqual([])
  })

  it('drizzle-orm stays in schema.ts / verify-schema.ts (it is a devDependency)', () => {
    // 查询路径是手写 SQL；drizzle 只是给 schema.test.ts 对照迁移用的表声明。
    const ALLOWED = new Set(['packages/db/src/schema.ts', 'packages/db/src/verify-schema.ts'])
    const found = violations([...api, ...db, ...contracts].filter(s => !ALLOWED.has(s.rel)), s =>
      specifiers(s.text).filter(spec => spec === 'drizzle-orm' || spec.startsWith('drizzle-orm/')))
    expect(found).toEqual([])
  })

  it('production code never imports test helpers', () => {
    // `@pictoria/db/testing` 会建内存库、插假数据；只有测试和 apps/api 的测试 app 能用。
    const found = violations([...api, ...db].filter(s => !s.rel.startsWith('apps/api/src/testing/') && s.rel !== 'packages/db/src/testing.ts'), s =>
      specifiers(s.text).filter(spec => spec === '@pictoria/db/testing' || /(?:^|\/)testing(?:\/|\.js$)/.test(spec)))
    expect(found).toEqual([])
  })

  it('packages/db barrel does not re-export schema, verify-schema or testing', () => {
    const index = db.find(s => s.rel === 'packages/db/src/index.ts')!
    expect(specifiers(index.text).filter(spec => /\/(?:schema|verify-schema|testing)\.js$/.test(spec))).toEqual([])
  })

  it('dependency direction: contracts ← db ← api, nothing reaches up', () => {
    // contracts 是两种语言共享的契约，不依赖任何 workspace 包；db 不知道 HTTP、不知道 app。
    const upward = (s: Source, banned: RegExp) => specifiers(s.text).filter(spec => banned.test(spec))
    expect(violations(contracts, s => upward(s, /^@pictoria\/|^hono$|^@hono\/|\.\.\/\.\.\//))).toEqual([])
    expect(violations(db, s => upward(s, /^@pictoria\/(?!contracts$)|^hono$|^@hono\/|apps\//))).toEqual([])
  })

  it('environment variables are read in these files only', () => {
    // 配置散在各自的消费者旁边（每处都有注释讲为什么在那儿读、什么时候读）。新加一个读
    // 环境变量的地方要在这里登记 —— 也就是让它出现在 review 里，而不是第八处悄悄长出来。
    const READERS = new Set([
      'apps/api/src/index.ts', // PICTORIA_API_PORT / PICTORIA_API_HOST / PICTORIA_SCHEDULER
      'apps/api/src/log.ts', // PICTORIA_LOG_LEVEL
      'apps/api/src/paths.ts', // PICTORIA_TARGET_DIR / DB_PATH / TASKS_DB_PATH
      'apps/api/src/read-pool.ts', // PICTORIA_READ_THREADS
      'apps/api/src/s3.ts', // S3_*（叠在 server/.env 之上）
      'apps/api/src/security.ts', // PICTORIA_ALLOWED_ORIGINS / PICTORIA_ALLOWED_HOSTS
      'apps/api/src/sync.ts', // PICTORIA_SYNC_ALLOW_MASS_DELETE
      'apps/api/src/testing/app.ts', // 测试把三个路径变量指到临时目录
    ])
    const found = violations([...api, ...db, ...contracts].filter(s => !READERS.has(s.rel)), s =>
      [...code(s.text).matchAll(/\bprocess\.env\b/g)].map(m => m[0]))
    expect(found).toEqual([])
  })
})
