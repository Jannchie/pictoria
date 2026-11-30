# 架构治理任务池

来源：2026-11-29 四路扫描（api/db/contracts、web 状态与数据流、web UI 与设计系统、
Python worker 与工具链）。每条都经读代码核实；行号是扫描当时的。状态：
`[x]` 已落地（commit 见 progress.md）、`[ ]` 待做、`[?]` 需要决定、`[-]` 评估后不做（写了原因）。

优先级：P1 = 有 bug 或会静默出错的平行实现；P2 = 单一来源 / 规范缺失，改一处要改多处；
P3 = 清理。

## 本轮改动的复审遗留（2026-11-30 `/simplify`，`be50fa78` 之后）

- [ ] P2 **看图器的 clamp 是监听自身数据源再写回的 sync watcher**（`PostDetail.vue`）。
  拖动 bug 的根：以后任何 `computed` / `watchEffect` 写 `x`/`y`/`scale` 都会重演。
  改成写入时 clamp（`setPosition`，或原始值 + clamp 后的 computed）；现在只有注释和
  `postDetailPan.test.ts` 在拦。全仓其它 sync watcher 已查过，没有同类写法。
- [ ] P2 **worker payload 校验要每个 handler 自己记得调**：在 `main.py` 的分发点按任务名
  查一张顶层字段表统一 `require`，再用 pytest 和 fixtures 逐键比对；handler 只留嵌套项。
- [ ] P3 **队列挂在句柄上而不是任务上**：`withCallDefaults` 要在真句柄和每个测试 fake 上
  各包一次。若 cairnq 的 `TaskDef` 能带 queue，就让 `queueOf` 读任务本身。
- [ ] P3 **根目录三种拼法**（URL 的 `'@'`、filter / DB 的 `'.'`、上传 API 的 `null`）各调用点
  手写转换；可在 `galleryView.ts` 给具名转换。
- [ ] P3 「先到的组优先」的 tag→group 规则三份（`worker/importers.py`、
  `services/gallery_dl_import.py`、`scripts/_silva_dataset.py`）。

- [ ] P3 标注会话 / Grade 的**按键提示条**（`hints` 里的 `'Space'`、`'Esc'`、`'←'`）仍是手写显示串，没从目录取；`annotation.rate` 的键没从 `KEY_ROWS` 派生（`KEY_ROWS` 在 composables，shared 引它有反向依赖）；`useGalleryGrid` 的 `TOGGLE_KEYS` 在目录外多绑 `Ctrl+Space`。
## 分档板合入时的复审遗留（2026-12-01 `/simplify`，`b0c3c914`）

- [?] P1 **发牌无状态，发牌事实由客户端回传**：`modelScore` / `shownTier` / 探针身份都随提交带回，服务端只能用 `boardShapeError` 做弱校验，锚定率 α 的可信度落在客户端上。更深的改法是发牌即落一行 pending deal，提交只带 `dealId` + 每张的 `finalTier` / `confirmed`。是产品设计，等你定。
- [ ] P2 大图层（遮罩、底栏、导航、`useLayer` + `useFocusTrap`、~70 行 CSS）从 `ListwiseAnnotationSession.vue` 逐行复制到 `Board.vue` → 抽 `components/annotate/AnnotationLightbox.vue`；拖拽同理可抽 `usePointerDrag`；`.board-stats` 抄 `.grade-stats`。
- [ ] P2 「SILVA 分 → 档位」（`roundGrade`）住在 grading 仓库，且与 A–E 桶是两套切法（5 档 ≥0.875，A ≥0.8）→ 挂到 `ScorerSpec` 上，并写明两套为何并存。
- [ ] P3 `board.ts` 手写 SILVA inner join；`ScorerSpec.joinSql` 只有 LEFT（和已有的 “score 表 join 手写” 合并处理）。
- [ ] P3 `BOARD_ACTIONS` 运行时数组只为推类型，`schema.ts` 又写一遍三个值。
- [ ] P3 board 的大图提示条 `'Space'` / `'⌫'` / `'Esc'` 仍是手写显示串（同上方标注会话那条）。
- [ ] P3 发牌每次整库扫未打分图做 GROUP BY（读线程里 0.6–1.6 s）；如果连发变慢，缓存各目录计数。
## 后端（apps/api · packages/db · packages/contracts）

- [x] P1 **任务队列手写在 10 个调用点**，和 `TASK_QUEUES` 不一致时任务进了没人消费的队列、
  干等超时。→ `withCallDefaults` 统一补队列，不一致直接抛。
- [x] P2 **CLAUDE.md 的后端规则无人执行** → `architecture.test.ts`（ADR 0001）。
- [x] P1 **图片 404 的错误码不一致**：`routes/images.ts` 回 `'NotFound'`，别处都是
  `'PostNotFoundError'`（`postNotFound()`）。先查前端是否按 `error` 字段分支。
- [x] P1 **路径 → (dir, name, ext) 三元组两份实现**：`sync.ts` 与 `routes/post-upload.ts`
  必须逐字一致，否则 sync 会删掉刚上传的文件；upload 为一个 `splitName` import 了整个
  有状态的 `sync.ts`。→ 收进 `paths.ts`。
- [x] P2 **响应 schema 双写**：zod（路由）+ 手写 interface（服务）——`UrlImportStatus`、
  `QueueLoopStatus` / `SchedulerState`。照 `DanbooruImportJobSchema` 的做法：zod 放在
  拥有者模块，类型 `z.infer`。
- [x] P2 **标注枚举住在路由层**，db 收 `string` 再和字面量比：dimensions / strategies /
  content flags / userVerdict / arbitration_sampling / sort order。→ db 导出 `as const`
  数组，路由 `z.enum()`。
- [x] P2 **`PostFilter` zod 与 interface 两份**，靠 7 处 cast 连接。→ `satisfies`/类型测试，删 cast。
- [-] P2 「canonical post」谓词写了 ~12 遍：`p.canonical_post_id IS NULL` 就是这一列的定义本身，不是会漂移的规则；表别名各处不同，常量不携带额外信息。
- [x] P2 **tag group 知识散在 `backfill.ts` 和 `post-detail.ts`**（名字、颜色、显示顺序、
  tagger 映射，两份顺序不同）→ `tag-groups.ts`。
- [x] P2 **rating / grade 取值范围多处重述**（`MAX_POST_RATING` 在路由、`ratingToInt` 在
  backfill、`ANCHOR_*` 在 SQL 字面量）。
- [ ] P2 **score 表 join 手写**，`ScorerSpec.joinSql` 只覆盖 LEFT JOIN → 补 inner / exists 变体。
- [ ] P2 **进程级单例绕过 `c.var`**：sync 状态、queue-status 注册表（`stop()` 不注销）、
  `rebuilderFor()` WeakMap 与注入的 `c.var.dedup` 两条路。→ 照 `UrlImports` 做成 per-app。
- [ ] P2 **limit/offset 手写 14 次，边界不一**（有的接受 0/负数）；delete 的 `ids` 校验后又
  重新解析 query。→ `openapi.ts` 加 `intQuery()` / `idsQuery()`。
- [ ] P3 SQLite pragma / `data_version` 在 apps/api 里执行 → 挪进 db 的 maintenance。
- [ ] P3 db 行类型 snake/camel 混用；路由 mapper 收 `Record<string, any>`。
- [ ] P3 两个递归 `fs.watch` 盯同一个库根（sync 与 folder-tree）。
- [ ] P3 类型级循环：`env.ts` ↔ `danbooru-imports.ts`/`url-imports.ts`（`TaskSource`）；
  ~~db `annotations.ts` ↔ `annotation-queues.ts`~~（已随词表拆掉）；`testing.ts` ↔ `__fixtures__/testdb.ts`（运行时）。
- [ ] P3 测试 `insertPost` 重写 6 遍；`createTempDb` 浅包装 14 处用。
- [ ] P3 `decodeVectorBlob` 缺失，`workers.ts` 手解 base64。
- [ ] P3 两个文件名清洗函数（`safeDirName` / `sanitizeFileName`）；导入器的保存目录没走 `resolveInside`。
- [-] 集中的 `config.ts`：读 env 的 7 个文件各自紧挨消费者、各有注释讲读取时机（`paths.ts`
  的惰性、`log.ts` 每次读）。搬进一个文件只是转发层；改为在 `architecture.test.ts` 登记清单。
- [-] 任务调用 POLICY 表：超时 / 重试 / key 是各调用点真实不同的策略，各有注释；收进一张表
  只是把注释挪远。队列是唯一必须单一来源的那一项，已收。

## 前端状态与数据流（apps/web）

- [x] P1 **配色模式两套实现**：`boot.ts` 启动时手算一次，`PSchemeSwitch` 用 `useColorMode`
  但只在 /settings 挂载 → "auto" 不跟随系统切换。存储 key 和默认值写了两遍。
- [x] P1 **上传 / URL 导入后的失效比删除少**：facet 计数、底栏 stats、postCount 不刷新；
  URL 导入完成时组件自己 invalidate。→ 一个 `invalidateLibraryChanged(qc)`。
- [x] P1 **快捷键目录不是绑定点的来源**：`PostDetail.vue` 6 个绑定是字面量且已漂移（flip
  绑 `f`/`Shift+F`，目录写 `F`）；标注会话、App、MainSection 同样；Grade 不在目录里。
- [x] P1 **从路由取 folder 5 种写法、对根目录 `'@'` 的处理互相矛盾**；取 post id 3 种写法
  （`Number` vs `parseInt`）。→ `routeFolder()` / `routePostId()`。
- [x] P2 数字键打分三份（`useScoreHotkeys`、Grade 的 `GRADES`、annotation keymap），都不读 `MAX_POST_SCORE`。
- [x] P2 rating / score 取值数组手写 ~8 处 → `ratings.ts` 导出 `RATING_LEVELS` / `SCORE_LEVELS`。
- [ ] P2 排序列 4 处、默认排序与 reset 4 处 → 一张 `SORT_COLUMNS` 表 + `DEFAULT_SORT`。
- [x] P2 `autoTagPost` 绕过 `invalidateTagWrite` 的优化，每次重取几 MB 的标签目录。
- [x] P2 9 处 `if (resp.error) throw` 是死代码（client 配了 `throwOnError: true`）。
- [ ] P2 API base URL 住在 UI 状态模块 `shared/state.ts`，`utils/index.ts` 为它拉进整个
  `@/shared` barrel；图片 URL 手拼。
- [ ] P2 4 个 post query composable 只加 `enabled` → 收进 options 工厂，删文件。
- [ ] P2 `v2GetPostsCount` 缓存在两个 key 下。
- [ ] P2 标注维度 / 策略常量散在 view 与 shared。
- [ ] P3 「有弹层打开」三个名字；`noLayerOpen` 叠了两层判定。
- [ ] P3 命令面板的 filter 词表与 `postFilter.ts` 重复。
- [ ] P3 面板尺寸状态在 `App.vue`，折叠状态在 `paneLayout.ts`。
- [ ] P3 只被测试用的导出（`canUndo` / `canRedo` 等）。
- [?] 排序设置同时存 URL 与 localStorage，打开分享链接会覆盖用户保存的排序。谁是权威是产品决定。
- [?] `similarPostList` / `currentPostList` / `postNavContext` 是查询结果的全局副本。改成读
  query cache 牵动导航，先确认导航语义。

## 前端 UI 与设计系统

- [x] P1 **标注「提交中」提示永不显示**：`ListwiseAnnotationSession.vue` 的 `animation`
  简写里 `var(--p-transition-fast)` 已含缓动，再加 `ease` 变成非法声明，元素停在 `opacity: 0`。
- [x] P1 `DropOverlay.vue` 用 `text-black`，暗色下几乎看不见。
- [ ] P2 删除确认对话框逐字重复（`MainSection.vue` 与 `views/Post.vue`）。
- [ ] P2 手写 `<kbd>` 16 处（5 文件）→ `PKbd`；手写 checkbox（`TagSelector.vue`）→ `PCheckbox`。
- [ ] P2 三种 spinner、四种加载失败 + 重试、四处因 `PEmpty` 必带图标而手写的空状态。
- [ ] P2 ~12 个手写图标按钮 → `PButton icon`；手写 listbox 行 7 处 → `PListItem role="option"`。
- [ ] P2 五个 segmented / radio 组件各自 roving focus 与选中样式。
- [ ] P2 三个自建模态壳重复 `useLayer` + `useFocusTrap` → `PModal`。
- [ ] P2 等级色三套 ramp，裸 RGB 三元组绕过颜色守卫 → `--p-level-*` token。
- [ ] P3 hover 三种约定、primary 透明度 ~25 档；段落小标题 4 种字号；`text-[10px]` 8 处 = `text-2xs`。
- [ ] P3 primitive 死 props（PPopover、PSlider、PButton）；`PSurface`、`PAspectRatio` 单一消费者；
  `PSchemeSwitch` 绑全局状态却住在 `ui/`。
- [ ] P3 设计守卫缺口（具名颜色 / 默认调色板类、带额外缓动的 transition token 已补）：`.ts` 里的裸 RGB、`z-[N]`、字面量 shadow、
  `text-[Npx]`、带额外缓动的 `var(--p-transition-*)`。

## Python worker 与工具链

- [?] P1 **`server/scripts/import_silva_dataset.py` 从 Python 写 `pictoria.sqlite`**，手抄了
  `persistPostsWithTags`、不发重新待办信号。违反「数据库写只在 TS」；ruff 对 `scripts/**`
  的 TID251 豁免放行了它。一次性导入脚本，移植成 TS 是个不小的活——先问是否还会再用。
- [x] P1 worker 的 `load_dotenv()` 把整个 `server/.env` 灌进环境，路径变量于是 worker 认、
  API 不认（`.env.example` 警告的正是这种分裂）。→ `dotenv_values()` 只取 `DANBOORU_*`。
- [x] P1 PIL 全局设置分散在两个模块、只在惰性 import 时生效：大图会不会被 DecompressionBomb
  拒绝取决于这个进程先跑了哪个任务。→ `_configure_process()` 里一处配置。
- [x] P1 两个图片下载器，gallery-dl 那个没有 `.part` 临时文件 / 重试（danbooru 那个的注释说
  这正是「永久截断图片」的来源）。
- [?] P1 只有 caption 应用 EXIF 方向；缩略图、宽高、SigLIP、PixAI 用原始像素。改策略会让已有
  缩略图 / 宽高 / 向量与新算的不一致，需要决定是否重算。
- [x] P2 两套 logging 初始化、两种 logger 命名；`shared.py` 的 Rich handler 在 worker 里从不生效。
- [x] P2 库根状态和 `_resolve_inside` 住在 `handlers.py`，`importers.py` import 私有函数 → `paths.py`。
- [x] P2 `silva_dataset_import.py` 带 `noqa: TID251` 住在 `server/src`，只有脚本用 → 挪出 src。
- [x] P2 handler 校验 payload 两种方式（`_require` vs 直接下标）。
- [x] P2 HF「本地缓存优先」加载器两份（`hf_loader.py` 与 `lpips.py`）。
- [x] P3 过时注释指向已删模块（handlers.py / main.py / paths.py）。
- [ ] P3 `server/scripts` 的 `sys.path.insert` ×8、只读开库 6 种写法。
- [?] P3 `ipykernel` / `matplotlib` dev 依赖：仓库里没有 import，但 ipykernel 可能是你在这个 venv 上开 notebook 用的。
- [x] P3 cairnq 版本钉在三处（api、contracts、pyproject）无一致性检查。
- [ ] P3 tsconfig：后端三份逐字相同、没有共享 base，缺 `noUnusedLocals` 等；`vite.config.ts` 不被类型检查。
- [?] 根 `scripts/` 五套库同步脚本（rclone ×2、awscli、boto3 ×2）、两个 `.env`、三种解析器。
  删哪些取决于你实际在用哪个。
- [?] 后端 ESLint（见 ADR 0001）。
- [?] Python 包结构：顶层装了 `paths` / `utils` 这类通用模块名。改包名是大搬迁。
