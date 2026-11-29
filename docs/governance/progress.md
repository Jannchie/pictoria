# 架构治理进度日志

每一轮降熵的记录：扫了什么、落地了什么、什么在等决定。任务池在 `backlog.md`；
定下规则的决定写成 `docs/adr/` 下的 ADR。

## 2026-11-29 轮（分支 `arch/entropy-2026-11-29`）

基线：`ae700dec` 上 `pnpm check` 全绿（各包 typecheck、vitest、web ESLint、ruff、
192 个 pytest）。

扫描：四路并行只读审查——api/db/contracts、web 状态与数据流、web UI 与设计系统、
Python worker 与工具链。结论分拣进 `backlog.md`。

### 已落地

（逐 commit 补）

### 等待决定

- **后端包上 ESLint。** `apps/api`、`packages/db`、`packages/contracts` 没有任何
  lint，只有 `apps/web` 跑 ESLint。用同一套 `@jannchie/eslint-config` 试跑：152 个
  文件 1,545 条，其中 1,455 条可自动修，几乎全是风格类（`curly` 585、
  `test/prefer-lowercase-title` 235、`unicorn/explicit-length-check` 90、import
  排序约 170）。采纳就等于把整个后端重排一遍格式，会和任何同时改这些文件的分支冲突，
  所以需要你拍板。在此之前，架构规则先用 vitest 边界测试来守（ADR 0001），不需要
  重排格式。
