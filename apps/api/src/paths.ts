/**
 * 进程里所有"东西在哪"的单一出处。
 *
 * 这些路径之前散在四个文件里各算一遍（`db.ts`、`tasks.ts`、`scheduler.ts`、
 * `routes/folders.ts`），默认值 `server/illustration/images` 就写死了四份。它们必须
 * 一致：API 和 cairnq 一旦解析到不同目录，提交的任务会安静地躺在另一个
 * `tasks.sqlite` 里直到超时，不报错，只是不动。
 *
 * 只覆盖 TS 侧。Python 侧的对应物是 `server/src/paths.py`（根由 `--target_dir` 传入）；
 * 但 worker 需要的具体路径（缩略图等）一律由这里算好放进任务 payload，Python 只做
 * 包含检查（`server/src/worker/handlers.py` 的 `_resolve_inside`）。相对的覆盖值（`PICTORIA_TARGET_DIR`/`DB_PATH`/
 * `TASKS_DB_PATH`）两边都锚到仓库根，与各进程的 cwd 无关。
 */
import type { PostTriple } from '@pictoria/db'
import fs from 'node:fs'
import process from 'node:process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 仓库根 —— 从本文件位置推出来，而不是靠 `process.cwd()`。
 *
 * cwd 取决于从哪儿启动（`pnpm --filter` 会把 cwd 设成包目录），拿它解析相对路径
 * 会得到 `apps/api/server/illustration/...` 这种不存在的路径。
 */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

/** 供其它模块解析仓库内相对路径。 */
export function repoRoot(): string {
  return REPO_ROOT
}

/** 随仓库提交的静态数据表（tag 翻译 `tag.<lang>.json`、分类树 `tag-tree.json`）所在目录。 */
export function serverDataDir(): string {
  return path.resolve(REPO_ROOT, 'server/data')
}

/**
 * 首次调用时算一次，之后复用。
 *
 * 重点是**惰性**而不是缓存：模块顶层求值会在 import 时刻锁死 env，于是任何在
 * import 之后再设环境变量的调用方（测试、脚本）都拿不到自己设的值。缓存只是顺带，
 * `path.resolve` 本来就便宜。
 *
 * ⚠️ 反过来说，第一次调用之后再改 `process.env` 也不会生效。这几个变量只在启动时
 * 读，运行期没人改，所以成立；要在测试里改路径就得在首次调用之前改。
 */
function once(compute: () => string): () => string {
  let cached: string | undefined
  return () => (cached ??= compute())
}

/** 图库绝对根目录 —— worker 也用它校验路径没有逃逸。 */
export const targetDir = once(() =>
  path.resolve(REPO_ROOT, process.env.PICTORIA_TARGET_DIR ?? 'server/illustration/images'),
)

/**
 * 库内的进程私有目录。下面每一样东西都由它派生 —— 这一层单独拿出来，是因为它
 * 不只是"少拼一次字符串"：watcher 的自忽略（`sync.ts`）、删目录的守卫
 * （`routes/folders.ts`）和 walk 的跳过（`folder-tree.ts`）必须和缩略图、两个 sqlite
 * 落在**同一个**目录，否则
 * 表现是"写缩略图触发自己的 watcher 形成回环"或"删完目录 sync 又把它导回来"，
 * 两种都不报错。
 */
export const pictoriaDir = once(() => path.resolve(targetDir(), '.pictoria'))

/** 缩略图根。TS 侧布局变了只改这里，不然会留下一地孤儿文件（Python worker 有自己的一份）。 */
const thumbnailsDir = once(() => path.resolve(pictoriaDir(), 'thumbnails'))

/**
 * 一个 post 的缩略图绝对路径 —— 缩略图与原图**同相对路径**，只是换了根。
 *
 * 单独成一个导出而不是在调用点写 `path.resolve(thumbnailsDir(), rel)`：那一句在四处
 * 出现过，而布局哪天变了，漏掉一处的表现不是编译错误，是 worker 打不开文件。
 *
 * 这个假设 `rel` 已经是库里的行。`rel` 来自请求时先过 `resolveLibraryPath` 拿到库内
 * 路径再换算过来（图片端点的缩略图就是这么做的），不要直接把请求参数传进来。
 */
export function thumbnailPathFor(relPath: string): string {
  return path.resolve(thumbnailsDir(), relPath)
}

/**
 * 一个 post 原图的绝对路径 —— `relPath` 是库里的 `full_path`（相对图库根）。
 *
 * 原来这件事有三种拼法：backfill 待办查询里的字符串模板 `${targetDir}/${full_path}`、
 * 单张命令里的字符串拼接、图片端点的 `path.resolve`。Windows 上前两种产出混合分隔符，
 * 碰巧 worker 和 fs 都认，但"同一个文件两种写法"迟早在某次字符串比较里咬人。
 *
 * 和 `thumbnailPathFor` 一样假设 `relPath` 已经是库里的行；来自请求的路径用
 * `resolveLibraryPath(rel)`。
 */
export function postAbsPath(relPath: string): string {
  return path.resolve(targetDir(), relPath)
}

/**
 * `DB_PATH` **环境变量**覆盖 `<target_dir>/.pictoria/pictoria.sqlite`。
 *
 * ⚠️ 是环境变量，不是 `.env` —— `apps/api` 不加载任何 dotenv（唯一读 `server/.env`
 * 的是 `s3.ts`，它解析进函数局部变量，从不写回 `process.env`）。写在 `.env` 里静默无效。
 * 相对路径锚到仓库根（同 `TASKS_DB_PATH`）：`pnpm --filter` 下 API 的 cwd 是 `apps/api`，
 * 脚本的 cwd 是 `server/`，原样交给 better-sqlite3 会让两边打开不同的文件。
 */
export const dbPath = once(() =>
  process.env.DB_PATH
    ? path.resolve(REPO_ROOT, process.env.DB_PATH)
    : path.resolve(pictoriaDir(), 'pictoria.sqlite'),
)

/**
 * cairnq 的队列库。与 Python worker 的 `tasks_db_path()` 同规则。
 *
 * 覆盖值**锚到仓库根**解析（和 `PICTORIA_TARGET_DIR` 同规则），不能原样交给
 * better-sqlite3：那样相对路径按各自进程的 cwd 解析，而 worker 的 cwd 是
 * `server/`（`pnpm dev:worker` cd 过去的）—— 两个进程会静默打开两个不同的
 * `tasks.sqlite`，每次 `tasks.call` 干等满超时，什么都不报。
 */
export const tasksDbPath = once(() =>
  process.env.TASKS_DB_PATH
    ? path.resolve(REPO_ROOT, process.env.TASKS_DB_PATH)
    : path.resolve(pictoriaDir(), 'tasks.sqlite'),
)

/**
 * dedup 全量重建时落地的临时矩阵。
 *
 * 位置不是随手挑的：worker 的 `_resolve_inside` 只接受图库根之内的路径，而
 * `.pictoria/` 本来就是这个库放自己东西的地方。
 *
 * 每轮一个新名字（`tag` 由 `dedup.ts` 给，pid + 时间戳）。固定名字不行：一次超时
 * 之后 worker 还 mmap 着那个文件，下一轮以同名重开在 Windows 上直接 EBUSY —— 于是
 * 还要认得出上几轮的残留来回收，这就是 `isDedupMatrix` 存在的理由。**造名字和认
 * 名字必须挨着**：分开写两处（一个模板串、一个正则）时改了前缀只会让回收静默停摆，
 * 表现是 `.pictoria/` 下堆积 1 GB 一个的文件，没有任何报错。
 */
const DEDUP_MATRIX_PREFIX = 'dedup-vectors-'
const DEDUP_MATRIX_EXT = '.f32'

export function dedupMatrixPath(tag: string): string {
  return path.resolve(pictoriaDir(), `${DEDUP_MATRIX_PREFIX}${tag}${DEDUP_MATRIX_EXT}`)
}

/**
 * 这个文件名是不是某一轮的临时矩阵 —— `dedup.ts` 拿它回收残留。
 *
 * `dedup-vectors.f32`（无 tag 的旧固定名）也要认：改成带 tag 的命名之前，超时 /
 * 被杀的重建会以这个名字留下约 1 GB 的残留，而删它的旧代码路径已经不在了 ——
 * 不认的话它就永远躺在 `.pictoria/` 里。
 */
export function isDedupMatrix(name: string): boolean {
  return name === 'dedup-vectors.f32'
    || (name.startsWith(DEDUP_MATRIX_PREFIX) && name.endsWith(DEDUP_MATRIX_EXT))
}

/** 前缀 / 扩展名里的正则元字符（`.f32` 的点）按字面量匹配。 */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const DEDUP_MATRIX_PID = new RegExp(`^${escapeRegExp(DEDUP_MATRIX_PREFIX)}(\\d+)-\\d+${escapeRegExp(DEDUP_MATRIX_EXT)}$`)

/**
 * 一个临时矩阵文件名里写着的 pid —— `dedup.ts` 给的 tag 是 `<pid>-<时间戳>`；不是这个
 * 形状（包括无 tag 的旧固定名）就是 `null`。`dedup.ts` 拿它判断残留是不是另一个还活着的
 * 进程的。和 `isDedupMatrix` 一样由上面那两个常量拼出来，理由同上。
 */
export function dedupMatrixPid(name: string): number | null {
  const m = DEDUP_MATRIX_PID.exec(name)
  return m ? Number(m[1]) : null
}

/**
 * `target` 是否落在 `root` 之内（含 `root` 自身）。
 *
 * 加分隔符再比前缀：否则 `/lib-secret` 会被判定在 `/lib` 之内。调用方：本文件的
 * `resolveInside` / `resolvePublicInside` / `isPublicLibraryPath`（图片端点读文件、
 * 上传写文件都经它们）、`routes/folders.ts` 删目录的守卫，以及 `sync.ts` /
 * `folder-tree.ts` 两个文件监视器对 `.pictoria/` 的自忽略。前两类是安全判定，
 * 分成几份实现迟早分叉。
 */
export function isInside(target: string, root: string): boolean {
  // NTFS 不区分大小写：`.PICTORIA` 和 `.pictoria` 是同一个目录，按字节比会被绕过。
  if (process.platform === 'win32') {
    target = target.toLowerCase()
    root = root.toLowerCase()
  }
  return target === root || target.startsWith(root + path.sep)
}

/**
 * 文件系统眼里的真实路径（解开大小写、8.3 短名、末尾点号、junction / symlink）；
 * 解析不出来（不存在、无权限）就退回 `path.resolve`。
 *
 * 给 `isInside` 做第二道判定用：字符串层面的包含挡不住文件系统自己的别名，两边都
 * 过一遍这个再比。
 */
export function realPathOrResolved(p: string): string {
  try {
    return fs.realpathSync.native(p)
  }
  catch {
    return path.resolve(p)
  }
}

/**
 * 把客户端给的相对路径安全地接到 `base` 上，逃出去就返回 `null`。
 *
 * 参数里可能带 `..`，直接 join 会读到任意文件；前导斜杠先剥掉，`/a/b` 和 `a/b`
 * 指的是同一个库内路径。
 */
export function resolveInside(base: string, rel: string): string | null {
  const root = path.resolve(base)
  const candidate = path.resolve(root, rel.replace(/^[/\\]+/, ''))
  return isInside(candidate, root) ? candidate : null
}

/**
 * 像 `realPathOrResolved`，但目标不存在时解析**最深的已存在祖先**再接回剩下的段。
 *
 * 上传的目标文件本来就不存在：只对它本身取真实路径会退回字符串层面的 `path.resolve`，
 * 于是一个指向 `.pictoria/` 的 junction（或 `.pictoria.` 这种 Windows 会吃掉末尾点号的
 * 别名）作为父目录时就漏过去了。
 */
function realPathDeep(p: string): string {
  const rest: string[] = []
  let cur = path.resolve(p)
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(cur), ...rest.reverse())
    }
    catch {
      const parent = path.dirname(cur)
      if (parent === cur)
        return path.resolve(p)
      rest.push(path.basename(cur))
      cur = parent
    }
  }
}

/** Windows 会剥掉路径段末尾的点号和空格：`.pictoria.` / `.pictoria ` 打开的都是 `.pictoria`。 */
function normalizeSegment(seg: string): string {
  return seg.replace(/[. ]+$/, '').toLowerCase()
}

/**
 * 把客户端给的库内相对路径解析成**可以公开读写**的绝对路径；不行就返回 `null`。
 *
 * "可公开"= 在 `root` 之内、且不在 `pictoria`（进程私有目录：两个 sqlite、gallery-dl
 * 配置、缩略图、临时矩阵）之内。图片端点（读）和上传（写）共用这一个判定 —— 两边各写
 * 一份的话，下一次补漏只会补到一边。
 *
 * 挡的东西，每一条都是一个真实的绕过方式：
 * - `..` 逃逸、绝对路径（`resolveInside` 已有的那一层）；
 * - 任何 `:` —— Windows 的盘符（`C:/...`）和 ADS（`a.png:x`、`.pictoria::$INDEX_ALLOCATION`），
 *   合法的库内路径里不会出现；NUL 字节同理；
 * - 大小写（`.PICTORIA`）、末尾点号 / 空格（`.pictoria.`）—— 字符串层面先判一次；
 * - 文件系统别名（8.3 短名、junction / symlink）—— 再按真实路径判一次。
 *
 * 参数化的 `root` / `pictoria` 是给 `paths.test.ts` 用的；路由走下面的 `resolveLibraryPath`。
 */
export function resolvePublicInside(root: string, pictoria: string, rel: string): string | null {
  if (rel.includes(':') || rel.includes('\0'))
    return null
  const candidate = resolveInside(root, rel)
  if (!candidate)
    return null
  const absRoot = path.resolve(root)
  const absPictoria = path.resolve(pictoria)
  if (isInside(candidate, absPictoria))
    return null
  // 末尾点号 / 空格的别名：逐段规范化后再和 `.pictoria` 的相对位置比一次。
  const pictoriaRel = path.relative(absRoot, absPictoria).split(path.sep).map(normalizeSegment)
  const segs = path.relative(absRoot, candidate).split(path.sep).map(normalizeSegment)
  if (pictoriaRel.every((s, i) => segs[i] === s))
    return null
  // 文件系统别名：两边都取真实路径再判一次。
  const real = realPathDeep(candidate)
  const realRoot = realPathOrResolved(absRoot)
  if (!isInside(real, realRoot) || isInside(real, realPathOrResolved(absPictoria)))
    return null
  return candidate
}

/** `resolvePublicInside` 绑定到本进程的图库根和 `.pictoria/`。 */
export function resolveLibraryPath(rel: string): string | null {
  return resolvePublicInside(targetDir(), pictoriaDir(), rel)
}

/**
 * 一个已知的绝对路径（库里的行拼出来的）是否可公开读。按 id 的图片端点用它兜底：
 * 行本身不该指进 `.pictoria/`，但这是读路径上最便宜的一道保险。
 */
export function isPublicLibraryPath(absPath: string): boolean {
  const root = targetDir()
  if (!isInside(path.resolve(absPath), path.resolve(root)))
    return false
  return resolveLibraryPath(path.relative(root, absPath)) !== null
}

/**
 * 一个文件名 → posts 的 `(file_name, extension)`。
 *
 * `dot > 0` 而不是 `>= 0`：`.gitignore` 的主干是 `.gitignore`，不是空串。
 */
export function splitName(name: string): [string, string] {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? [name.slice(0, dot), name.slice(dot + 1)] : [name, '']
}

/**
 * 库根相对路径（posix 分隔）→ posts 的 `(file_path, file_name, extension)` 三元组；sync
 * 不会登记的路径返回 `null`。
 *
 * **sync 扫盘（`sync.ts`）和上传建行（`routes/post-upload.ts`）共用这一个拆法**，两边必须
 * 逐字一致：上传建的行和下一次 sync 扫到的文件对不上号时，sync 看见的是"库里有、盘上没有"
 * 的行和"盘上有、库里没有"的文件，删前者时连原图一起 unlink。
 *
 * 规则：根目录是 `'.'`；顶层以 `.` 开头的项不登记（`.pictoria` 工作目录）；任何位置的
 * `*.part` 不登记（下载器的在途临时文件）。
 */
export function postTripleFor(rel: string): PostTriple | null {
  if (rel.startsWith('.') || rel.endsWith('.part'))
    return null
  const slash = rel.lastIndexOf('/')
  const [stem, extension] = splitName(rel.slice(slash + 1))
  return [slash === -1 ? '.' : rel.slice(0, slash), stem, extension]
}
