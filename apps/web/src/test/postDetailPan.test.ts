// @vitest-environment happy-dom
/**
 * 看图器缩放之后必须还能拖动。
 *
 * 回归：初始缩放 / 初始位置原来写在 `watchEffect` 里，而 `clampPosition` 是 flush: 'sync'
 * 的 watch —— effect 写 `x` 时它同步跑在 effect 里面，读到的 `x` / `y` / `scale` 被记成
 * 那个 effect 的依赖。此后每次滚轮缩放、每次拖动都会让它重跑，把画面弹回初始位置。
 * happy-dom 里元素没有尺寸，所以这里给画布一个固定的 bounding rect，否则 clamp 提前
 * 返回、根本走不到出事的那条路。
 */
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import PostDetail from '@/components/PostDetail.vue'
import { i18n } from '@/locale'

let unmount: (() => void) | null = null

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    width: 764,
    height: 699,
    right: 764,
    bottom: 699,
    toJSON: () => ({}),
  } as DOMRect)
  // happy-dom 没有指针捕获；看图器只靠它让拖拽出界还跟手，这里不需要。
  HTMLElement.prototype.setPointerCapture ??= () => {}
})

afterEach(() => {
  unmount?.()
  unmount = null
  vi.restoreAllMocks()
})

async function mountViewer() {
  const root = document.createElement('div')
  document.body.append(root)
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
  // 1000×2000 的图放进 764×699 的画布：适应窗口 = 0.35，横向居中留白。
  const app = createApp(PostDetail, {
    post: { id: 1, filePath: 'a', fileName: 'b', extension: 'png', width: 1000, height: 2000 },
  })
  app.use(i18n).use(router).use(VueQueryPlugin, { queryClient: new QueryClient() })
  app.mount(root)
  await router.isReady()
  unmount = () => {
    app.unmount()
    root.remove()
  }
  await settle()
  return root.querySelector<HTMLElement>('.viewer-canvas')!
}

async function settle() {
  for (let i = 0; i < 3; i++) {
    await nextTick()
  }
}

/** 原图是画布的最后一个直接子 `<img>`（之前可能还有缩略图占位；小地图里的不算）。 */
function left(canvas: HTMLElement) {
  return Number.parseFloat([...canvas.querySelectorAll<HTMLImageElement>(':scope > img')].at(-1)!.style.left)
}

it('滚轮放大后位置留在锚点处，而不是弹回初始居中', async () => {
  const canvas = await mountViewer()
  const initial = left(canvas)
  expect(initial).toBeCloseTo((764 - 1000 * 699 / 2000) / 2)

  canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -500, bubbles: true, cancelable: true }))
  await settle()
  expect(left(canvas)).not.toBeCloseTo(initial)
})

it('放大之后可以拖动平移', async () => {
  const canvas = await mountViewer()
  canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -500, bubbles: true, cancelable: true }))
  await settle()
  const before = left(canvas)

  canvas.dispatchEvent(new PointerEvent('pointerdown', { buttons: 1, pointerId: 1, bubbles: true, cancelable: true }))
  const move = new PointerEvent('pointermove', { buttons: 1, pointerId: 1, bubbles: true })
  Object.defineProperty(move, 'movementX', { value: -40 })
  Object.defineProperty(move, 'movementY', { value: 0 })
  canvas.dispatchEvent(move)
  await settle()

  expect(left(canvas)).toBeCloseTo(before - 40)
})
