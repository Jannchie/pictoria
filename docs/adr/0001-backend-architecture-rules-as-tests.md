# ADR 0001：后端架构规则用源码扫描测试守，不等 ESLint

- 状态：已采纳（2026-11-29）
- 位置：`apps/api/src/architecture.test.ts`

## 背景

CLAUDE.md 写了一批后端规则：`apps/api` 不写裸 `console.*`、路由只从 `c.var` 拿库和
任务句柄、`packages/db` 不打日志、`drizzle-orm` 只在 `schema.ts` / `verify-schema.ts`、
测试辅助只从 `@pictoria/db/testing` 进且只给测试用、依赖方向 contracts ← db ← api。
2026-11-29 核对时它们全都成立，但没有任何检查会在被打破时变红：后端三个包没有 ESLint，
`pnpm check` 的 `--if-present lint:check` 静默跳过了它们。

前端已经用同一种办法守规则（`apps/web/src/test/uiBoundary.test.ts`、`design.test.ts`、
`query-conventions.test.ts`）：vitest 里逐文件读源码、按行或按 import 说明符判定。

## 决定

后端也这么做：一个 `architecture.test.ts` 扫 `apps/api/src`、`packages/db/src`、
`packages/contracts/src` 的生产代码（不含 `*.test.ts`、`__fixtures__/`），每条规则一个
用例，破例写成测试里的允许清单。顺带登记了读环境变量的文件清单——新加一个读
`process.env` 的地方必须在 diff 里出现。

## 为什么不直接上 ESLint

用 `@jannchie/eslint-config` 试跑后端：152 个文件 1,545 条，1,455 条可自动修，几乎全是
风格类（`curly`、测试标题大小写、import 排序）。采纳它等于一次性重排整个后端，和任何
并行分支冲突；而架构规则本身只需要 `no-console` / `no-restricted-imports` 这几条。是否
补上风格 lint 留给维护者决定（见 `docs/governance/progress.md`「等待决定」）；若采纳，
这里的 import 类规则可以迁成 `no-restricted-imports`，env 清单和 barrel 检查仍留在测试里。

## 后果

- 规则被打破时 `pnpm -r test` 变红，信息是 `文件 — 违规内容`。
- 正则扫描不是 AST：注释先剥掉再判定；字符串里拼出来的 import 认不出（目前没有）。
- 加规则的成本是一个 `it`，不引入新依赖。
