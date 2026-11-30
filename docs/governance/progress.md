# 架构治理进度日志

每一轮降熵的记录：扫了什么、落地了什么、什么在等决定。任务池在 `backlog.md`；
定下规则的决定写成 `docs/adr/` 下的 ADR。

## 2026-11-29 轮（分支 `arch/entropy-2026-11-29`）

基线：`ae700dec`（合并前 rebase 到 `857ab8c8`） 上 `pnpm check` 全绿（各包 typecheck、vitest、web ESLint、ruff、
192 个 pytest）。

扫描：四路并行只读审查——api/db/contracts、web 状态与数据流、web UI 与设计系统、
Python worker 与工具链。结论分拣进 `backlog.md`。

### 已落地

| commit | 内容 | 防回归 |
|---|---|---|
| `6922058a` | 任务队列只从 `TASK_QUEUES` 来：`withCallDefaults` 补队列、手写不一致直接抛；10 个调用点删掉手写队列 | `tasks.test.ts`；`fakeTasks` 走同一层 |
| `66593f89` | CLAUDE.md 的后端规则变成源码扫描测试（ADR 0001） | `architecture.test.ts` |
| `5e20690f` | 路径 → 三元组只剩 `paths.ts` 的 `postTripleFor`，sync 与上传共用 | `paths.test.ts` |
| `c49dca4d` | 按 id 的图片端点对不存在的 post 回通用的 `PostNotFoundError` | `images.test.ts` |
| `967af07c` | 标注词表（维度、策略、判决、内容标记、队列 kind）归 `packages/db`，路由 `z.enum` 它；顺带拆掉 annotations ↔ annotation-queues 的类型循环 | `annotation-vocab.test.ts` 把带 CHECK 的词表钉在迁移后的 schema 上 |
| `35f0111b` | web：配色方案单一实例（"跟随系统"在任何页面都生效）；上传 / URL 导入的缓存失效与删除一致；`routeFolder` / `routePostId` 取代 8 处各写各的路由读取；listwise「提交中」提示的非法 animation 声明；暗色下看不见的 `text-black`；9 处死的 `resp.error` 检查 | `design.test.ts` 新增两条守卫；`mutations.test.ts`、`galleryView.test.ts` |
| `857ab8c8` | **用户报告的 bug**：缩放后无法拖动。`clampPosition` 是 sync watch，在设初始位置的 `watchEffect` 里同步运行，把 `x`/`y`/`scale` 记成了它的依赖，每次拖动 / 缩放都把画面弹回原位。e984f5bc 引入 | `postDetailPan.test.ts`（在旧代码上两条都红） |
| `078aa525` | worker：单一下载器（gallery-dl 也有 `.part` 原子落盘与重试）；不再 `load_dotenv` 整个 `.env`；PIL / 日志 / 密钥在进程初始化里一次配好；`resolve_inside` 归 `paths.py`；所有 handler 先 `require` 校验 payload；`src/` 下零 sqlite3 | `test_download.py`、`test_worker_secrets.py` |
| `be50fa78` | 合并后的 `/simplify` 复审（复用 / 简化 / 效率 / 层级四路）：上传的全库 COUNT 从每个文件一次改为每次拖放一次；`index.html` 首帧读的 key 没人写，浅色用户每次刷新先闪一帧深色；`routeFolder` 已覆盖非目录路由，删掉三处多余守卫；`require_each`；无 gate 的 403/429 重试前退避 | `colorScheme.test.ts`、`test_payload.py`、`mutations.test.ts` / `test_download.py` 新用例 |
| `e2a02206` | 快捷键目录成为所有 `useHotkey` / `handleHotkey` 绑定点的唯一来源（查看器、Grade、标注会话、命令面板）；修掉 flip 的漂移（目录 `F`，实绑 `f` / `Shift+F`）；Grade 页进帮助页；打分键与 rating / score 选项数组从 `MAX_POST_SCORE` / `MAX_POST_RATING` 派生（`RATING_LEVELS` / `SCORE_LEVELS`） | `shortcutBindings.test.ts`（改前抓到 21 处字面量） |
| `cebf8a27` | `PostFilter` 的 zod 与 db interface 用严格相等的类型断言钉住，删掉 7 处 cast；查出 db 侧 `order` 多一个没人用的 `null` | 类型断言（漂移即 tsc 失败） |
| `58f00dfd` | `UrlImportStatus` / 队列状态 / 调度器状态的 zod 归拥有者模块，类型 `z.infer`，删掉手写 interface | OpenAPI dump 前后逐字节相同 |
| `713c1883` | `tag-groups.ts`：一张表派生组名、颜色、显示顺序、导入优先级、tagger 映射（两种顺序有意不同，写在文件头）；`post-values.ts`：`MAX_POST_SCORE` / `POST_RATING`，路由校验、`ratingToInt`、grading 参照图、分层抽样都读它；`ratingToInt` 对原型键返回函数的问题顺手修掉 | 既有 db / api 测试 |
| `b24219b9` | cairnq 在 api / contracts / pyproject 三处的版本钉必须一致 | `cairnq-version.test.ts` |
| `b0c3c914` | 分档板（tier board）合入；合入前 `/simplify` 四路复审：档位改由 `MAX_POST_SCORE` / `SCORE_LEVELS` 派生（删掉没人用的 `BOARD_TIERS` 和 4 处写死的 1–5）；洗牌复用 `sampling-random` 的 `shuffle` / `takeRandom`（第三份 Fisher-Yates 删掉）；quick grade 的冷却期两条查询并成一条 UNION；拖动时只有拖影跟手，不再每个 pointermove 重渲染整块板；卡片键从快捷键目录读；`act()` 返回是否改动，三个包装不再重复纯函数的判断 | 既有 board 测试 |
| `e8ec016a` | web 的 `MAX_POST_SCORE` / `MAX_POST_RATING` 注释指向已删的 `shared.py`，改为和 `post-values.ts` 对拍 | `ratings.test.ts` |

评估后不做的（原因见 `backlog.md` 的 `[-]`）：集中的 `config.ts`、任务调用 POLICY 表、`CANONICAL_WHERE` 常量。

### 等待决定

- **后端包上 ESLint。** `apps/api`、`packages/db`、`packages/contracts` 没有任何
  lint，只有 `apps/web` 跑 ESLint。用同一套 `@jannchie/eslint-config` 试跑：152 个
  文件 1,545 条，其中 1,455 条可自动修，几乎全是风格类（`curly` 585、
  `test/prefer-lowercase-title` 235、`unicorn/explicit-length-check` 90、import
  排序约 170）。采纳就等于把整个后端重排一遍格式，会和任何同时改这些文件的分支冲突，
  所以需要你拍板。在此之前，架构规则先用 vitest 边界测试来守（ADR 0001），不需要
  重排格式。
