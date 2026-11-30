<script setup lang="ts">
import type { BoardReceiptPublic } from '@/api'
import type { BoardCard, CardStatus, TierBoard } from '@/shared/tierBoard'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { v2BoardStats, v2DealBoard } from '@/api'
import AnnotationKeyHints from '@/components/annotate/AnnotationKeyHints.vue'
import AnnotationSpinner from '@/components/annotate/AnnotationSpinner.vue'
import { noLayerOpen } from '@/composables/useAnnotationKeymap'
import { useAPIError } from '@/composables/useAPIError'
import { formatNumber } from '@/locale'
import { announce, submitBoard, undoBoard } from '@/shared'
import { queryKeys } from '@/shared/queryKeys'
import { SCORE_KEYS, shortcuts } from '@/shared/shortcuts'
import { assignTier, boardItems, countStatus, dealBoard, displayOrder, nextInOrder, resetCard, statusOf, tierCards, TIERS, toggleConfirmed } from '@/shared/tierBoard'
import { useLayer } from '@/ui/layers'
import { useFocusTrap } from '@/ui/useFocusTrap'
import { useHotkey } from '@/ui/useHotkey'
import { useRovingFocus } from '@/ui/useRovingFocus'
import { getPostImageURL, getPostThumbnailURL } from '@/utils'
import { focusElement } from '@/utils/focus'
import { matchesShortcut, shortcutKeys } from '@/utils/keyboard'

// The tier board: one screenful of never-graded pictures, each already sitting in
// the tier the model gives it. The user moves the ones that are wrong and confirms
// the ones they checked; everything else is submitted as "untouched" and is never
// used as a judgement (why: `shared/tierBoard.ts`, and the migration that adds the
// tables). Nothing here shows a model score, and nothing may: a few pictures are
// probes placed one tier off, and the page must not be able to tell which.
const DIMENSION = 'overall'
// Thumbnails keep their shape (a crop would hide what composition is being judged),
// within limits so one panorama cannot take a whole row.
const MIN_ASPECT = 0.5
const MAX_ASPECT = 1.8

const { t } = useI18n()
const { handle: handleAPIError } = useAPIError()
const queryClient = useQueryClient()
const sessionId = crypto.randomUUID()

type Phase = 'dealing' | 'ready' | 'submitting' | 'done' | 'empty' | 'error'
const phase = ref<Phase>('dealing')
const board = shallowRef<TierBoard | null>(null)
const receipt = shallowRef<BoardReceiptPublic | null>(null)
// Submitting a board on which nothing was moved or confirmed records no judgement
// at all — almost certainly a slip, so it takes a second press.
const armed = ref(false)
let dealtAt = 0
// The picture open in the large view (see the Keys section).
const lightbox = ref<number | null>(null)

const rows = computed(() => TIERS.map(tier => ({ tier, cards: board.value ? tierCards(board.value, tier) : [] })))
const counts = computed(() => (board.value ? countStatus(board.value) : { moved: 0, kept: 0, untouched: 0 }))
const total = computed(() => board.value?.cards.length ?? 0)

const { data: stats } = useQuery({
  queryKey: queryKeys.boardStats,
  queryFn: async () => {
    const resp = await v2BoardStats({ query: { dimension: DIMENSION } })
    return resp.data
  },
})
const anchoringLabel = computed(() => (stats.value?.alpha == null ? t('board.stats.anchoringPending') : `${Math.round(stats.value.alpha * 100)}%`))
const probesActed = computed(() => (stats.value ? stats.value.probesUp + stats.value.probesDown : 0))

async function deal() {
  phase.value = 'dealing'
  receipt.value = null
  armed.value = false
  lightbox.value = null
  try {
    const resp = await v2DealBoard({ throwOnError: true })
    if (resp.data.items.length === 0) {
      board.value = null
      phase.value = 'empty'
      return
    }
    board.value = dealBoard(resp.data)
    dealtAt = performance.now()
    phase.value = 'ready'
  }
  catch (error) {
    phase.value = 'error'
    handleAPIError(error, t('board.error.load'))
  }
}

async function submit() {
  const b = board.value
  if (!b || phase.value !== 'ready') {
    return
  }
  if (counts.value.moved + counts.value.kept === 0 && !armed.value) {
    armed.value = true
    announce(t('board.confirmEmpty'))
    return
  }
  phase.value = 'submitting'
  try {
    receipt.value = await submitBoard(queryClient, {
      dealId: b.dealId,
      dimension: DIMENSION,
      rubricVersion: `${DIMENSION}-v1`,
      sessionId,
      strategy: b.strategy,
      probeShare: b.probeShare,
      elapsedMs: Math.round(performance.now() - dealtAt),
      items: boardItems(b),
    })
    phase.value = 'done'
  }
  catch (error) {
    phase.value = 'ready'
    handleAPIError(error, t('board.error.submit'))
  }
}

// Taking a submission back deletes it server-side and puts the board back on
// screen exactly as it was sent: the same deal can then be submitted again.
const undoing = ref(false)
async function takeBack() {
  const r = receipt.value
  if (!r || undoing.value) {
    return
  }
  undoing.value = true
  try {
    await undoBoard(queryClient, r.id, sessionId)
    receipt.value = null
    armed.value = false
    phase.value = 'ready'
    announce(t('board.announce.undone'))
  }
  catch (error) {
    handleAPIError(error, t('board.error.undo'))
  }
  finally {
    undoing.value = false
  }
}

// ── Acting on a card ────────────────────────────────────────────────────────
const boardEl = useTemplateRef<HTMLElement>('boardEl')
useRovingFocus({ container: boardEl, itemSelector: '[data-board-card]', orientation: 'both', pageSize: false })

function cardEl(postId: number): HTMLElement | null {
  return boardEl.value?.querySelector<HTMLElement>(`[data-pid="${postId}"]`) ?? null
}

function cardOf(postId: number): BoardCard | undefined {
  return board.value?.cards.find(c => c.post.id === postId)
}

/**
 * The card a key acts on: the one in the large view; else the one under the
 * pointer while the pointer is what the user is driving; else the focused one.
 *
 * "Driving" needs care. When a card leaves its row the next one slides under a
 * resting pointer and the browser reports it as entered — fine while the mouse is
 * in use (it is the card the user is looking at), wrong for someone walking the
 * board with the arrow keys whose mouse merely happens to rest there. So the
 * pointer drives from its last real movement until the next navigation key.
 */
const hovered = ref<number | null>(null)
const NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Tab'])
let pointerDriving = false
let lastPointer = { x: -1, y: -1 }

function onBoardPointerMove(e: PointerEvent) {
  if (e.clientX !== lastPointer.x || e.clientY !== lastPointer.y) {
    lastPointer = { x: e.clientX, y: e.clientY }
    pointerDriving = true
  }
}

function onBoardKeydown(e: KeyboardEvent) {
  if (NAV_KEYS.has(e.key)) {
    pointerDriving = false
  }
}

function targetId(): number | null {
  if (lightbox.value != null) {
    return lightbox.value
  }
  if (pointerDriving && hovered.value != null) {
    return hovered.value
  }
  const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-board-card]')
  return focused ? Number(focused.dataset.pid) : null
}

/**
 * Apply a change to one card, then move on: the large view steps to the next
 * picture, and keyboard focus follows the card's old neighbour (the card itself
 * may have left for another row). `advance: false` keeps the card in hand.
 */
function act(postId: number, change: (b: TierBoard) => TierBoard, advance: boolean): boolean {
  const before = board.value
  if (!before || phase.value !== 'ready') {
    return false
  }
  const after = change(before)
  if (after === before) {
    return false
  }
  const hadFocus = cardEl(postId)?.contains(document.activeElement) ?? false
  const order = displayOrder(before)
  const at = order.findIndex(c => c.post.id === postId)
  board.value = after
  armed.value = false
  // A card that left its row is no longer under the pointer, and an element removed
  // from under the pointer gets no mouseleave: forget it, or the next key would hit it again.
  if (hovered.value === postId && cardOf(postId)?.tier !== order[at]?.tier) {
    hovered.value = null
  }
  if (lightbox.value === postId && advance) {
    lightbox.value = order[at + 1]?.post.id ?? postId
  }
  else if (hadFocus) {
    const next = advance ? nextInOrder(before, postId) ?? postId : postId
    void nextTick(() => focusElement(cardEl(next)))
  }
  return true
}

function setTier(postId: number, tier: number) {
  const now = act(postId, b => assignTier(b, postId, tier), true) ? cardOf(postId) : undefined
  if (now) {
    announce(t(statusOf(now) === 'moved' ? 'board.announce.moved' : 'board.announce.confirmed', { name: now.post.fileName, tier }))
  }
}

function confirm(postId: number) {
  const card = cardOf(postId)
  // Confirming moves on to the next picture; taking a confirmation back stays put.
  if (card && act(postId, b => toggleConfirmed(b, postId), !card.confirmed)) {
    announce(t(card.confirmed ? 'board.announce.unconfirmed' : 'board.announce.confirmed', { name: card.post.fileName, tier: card.tier }))
  }
}

function putBack(postId: number) {
  const card = cardOf(postId)
  if (card && act(postId, b => resetCard(b, postId), false)) {
    announce(t('board.announce.reset', { name: card.post.fileName, tier: card.shownTier }))
  }
}

// ── Drag between tiers (pointer events, no dependency) ─────────────────────
// Same approach as the listwise session: nothing changes while the pointer is
// down; a small copy of the picture follows it, the row under it lights up, and
// the release decides. A press that never travels is a click: it opens the large view.
const DRAG_THRESHOLD = 6
const EDGE = 56 // px from the board's top/bottom edge where a drag scrolls it
const SCROLL_STEP = 14
interface Drag { id: number, startX: number, startY: number, x: number, y: number, moved: boolean }
// shallowRef: x / y change on every pointermove and must not re-render the board.
// Only replacing the object (press, first move past the threshold, release) does.
const drag = shallowRef<Drag | null>(null)
const ghostEl = useTemplateRef<HTMLElement>('ghostEl')
const dropTier = ref<number | null>(null)
const dragCard = computed(() => (drag.value?.moved ? cardOf(drag.value.id) ?? null : null))
let scrollDir = 0
let scrollFrame = 0

function tierAt(x: number, y: number): number | null {
  const row = document.elementsFromPoint(x, y).find(el => el instanceof HTMLElement && el.dataset.tier != null) as HTMLElement | undefined
  return row ? Number(row.dataset.tier) : null
}

/** -1 / +1 while the pointer is in the strip along the board's top / bottom edge. */
function edgeDirection(y: number): number {
  const box = boardEl.value?.getBoundingClientRect()
  if (!box) {
    return 0
  }
  if (y < box.top + EDGE) {
    return -1
  }
  return y > box.bottom - EDGE ? 1 : 0
}

function autoScroll() {
  scrollFrame = 0
  const d = drag.value
  if (!d?.moved || scrollDir === 0 || !boardEl.value) {
    return
  }
  boardEl.value.scrollBy(0, scrollDir * SCROLL_STEP)
  dropTier.value = tierAt(d.x, d.y)
  scrollFrame = requestAnimationFrame(autoScroll)
}

function onPointerDown(e: PointerEvent, postId: number) {
  if (phase.value !== 'ready' || (e.pointerType === 'mouse' && e.button !== 0)) {
    return
  }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  drag.value = { id: postId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, moved: false }
}

function onPointerMove(e: PointerEvent) {
  const d = drag.value
  if (!d) {
    return
  }
  d.x = e.clientX
  d.y = e.clientY
  if (!d.moved) {
    if (Math.hypot(d.x - d.startX, d.y - d.startY) < DRAG_THRESHOLD) {
      return
    }
    drag.value = { ...d, moved: true }
  }
  else if (ghostEl.value) {
    ghostEl.value.style.left = `${d.x}px`
    ghostEl.value.style.top = `${d.y}px`
  }
  dropTier.value = tierAt(d.x, d.y)
  scrollDir = edgeDirection(d.y)
  if (scrollDir !== 0 && scrollFrame === 0) {
    scrollFrame = requestAnimationFrame(autoScroll)
  }
}

function endDrag(): Drag | null {
  const d = drag.value
  drag.value = null
  dropTier.value = null
  scrollDir = 0
  return d
}

function onPointerUp(e: PointerEvent) {
  const tier = drag.value?.moved ? tierAt(e.clientX, e.clientY) : null
  const d = endDrag()
  if (!d) {
    return
  }
  if (!d.moved) {
    openLightbox(d.id)
  }
  // Released on the row it is already in: a drag that went nowhere, not a statement.
  else if (tier != null && cardOf(d.id)?.tier !== tier) {
    setTier(d.id, tier)
  }
}

function onPointerCancel() {
  endDrag()
}

// ── Keys ────────────────────────────────────────────────────────────────────
// 1–5 say "this picture is tier N" for the card in the large view, the focused
// card, or the one under the pointer; the tier it is already shown in confirms it.
const lightboxEl = useTemplateRef<HTMLElement>('lightboxEl')
const lightboxCard = computed(() => (lightbox.value == null ? null : cardOf(lightbox.value) ?? null))
const lightboxOpen = computed(() => lightboxCard.value != null)
const lightboxIndex = computed(() => (board.value && lightbox.value != null ? displayOrder(board.value).findIndex(c => c.post.id === lightbox.value) : -1))
function closeLightbox() {
  lightbox.value = null
}
const { isTop: lightboxOnTop } = useLayer(lightboxOpen, { el: () => lightboxEl.value, modal: true, onEscape: closeLightbox })
// Closing hands focus to the card last looked at, wherever the session wandered to.
let openedFrom: number | null = null
watch(lightbox, (id) => {
  if (id != null) {
    openedFrom = id
  }
})
useFocusTrap(lightboxEl, lightboxOpen, { initialFocus: 'container', returnFocus: () => (openedFrom == null ? null : cardEl(openedFrom)) ?? boardEl.value })
const lightboxActive = () => lightboxOpen.value && lightboxOnTop.value
const boardActive = () => phase.value === 'ready' && (lightboxActive() || noLayerOpen())

function openLightbox(postId: number) {
  lightbox.value = postId
}

function lightboxStep(delta: number) {
  const b = board.value
  if (!b) {
    return
  }
  const next = displayOrder(b)[lightboxIndex.value + delta]
  if (next) {
    lightbox.value = next.post.id
  }
}

for (const tier of TIERS) {
  useHotkey(String(tier), () => {
    const id = targetId()
    if (id != null) {
      setTier(id, tier)
    }
  }, { when: boardActive, allowInWidgets: true, repeat: false })
}
const KEYS = shortcuts.board
useHotkey(KEYS.lightboxStep.keys, e => lightboxStep(e.key === 'ArrowLeft' ? -1 : 1), { when: lightboxActive, allowInWidgets: true })
useHotkey(KEYS.confirm.keys, () => lightbox.value != null && confirm(lightbox.value), { when: lightboxActive, repeat: false })
useHotkey(KEYS.reset.keys, () => lightbox.value != null && putBack(lightbox.value), { when: lightboxActive, repeat: false })
useHotkey(KEYS.lightboxClose.keys, closeLightbox, { when: lightboxActive, repeat: false })
useHotkey(KEYS.submit.keys, () => void submit(), { when: () => phase.value === 'ready' && noLayerOpen(), allowInWidgets: true, repeat: false })

// A focused card owns Space / Enter / Backspace (it is a button); the digits come
// through the window hotkeys above.
function onCardKeydown(e: KeyboardEvent, postId: number) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) {
    return
  }
  if (matchesShortcut(e, KEYS.confirm.keys)) {
    confirm(postId)
  }
  else if (matchesShortcut(e, KEYS.open.keys)) {
    openLightbox(postId)
  }
  else if (matchesShortcut(e, KEYS.reset.keys)) {
    putBack(postId)
  }
  else {
    return
  }
  e.preventDefault()
}

function aspectOf(card: BoardCard): string {
  const { width, height } = card.post
  const ratio = width > 0 && height > 0 ? width / height : 0.75
  return String(Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, ratio)))
}

const STATUS_ICON: Record<CardStatus, string | null> = {
  moved: 'i-tabler-arrows-move-vertical',
  kept: 'i-tabler-check',
  untouched: null,
}
const statusIcon = (card: BoardCard) => STATUS_ICON[statusOf(card)]

function cardLabel(card: BoardCard): string {
  return t('board.cardLabel', { name: card.post.fileName, tier: card.tier, status: t(`board.status.${statusOf(card)}`) })
}

const TIER_RANGE = `${SCORE_KEYS[0]}–${SCORE_KEYS.at(-1)}`
const hints = computed(() => [
  { keys: [t('annotate.keys.drag')], label: t('board.keys.moveTier') },
  { keys: [t('annotate.keys.click')], label: t('annotate.keys.enlarge') },
  { keys: [TIER_RANGE], label: t('board.keys.tier') },
  { keys: ['Space'], label: t('board.keys.confirm') },
  { keys: ['⌫'], label: t('board.keys.reset') },
  { keys: shortcutKeys('Mod+Enter'), label: t('annotate.keys.submit') },
])
const lightboxHints = computed(() => [
  { keys: [TIER_RANGE], label: t('board.keys.tier') },
  { keys: ['Space'], label: t('board.keys.confirm') },
  { keys: ['←', '→'], label: t('annotate.keys.switch') },
  { keys: ['Esc'], label: t('annotate.keys.close') },
])

void deal()
</script>

<template>
  <div class="board-page flex flex-col h-full" role="region" :aria-label="$t('board.title')">
    <!-- 顶栏：标题、累计、键位 -->
    <div class="text-sm px-4 py-2.5 p-divider flex shrink-0 gap-4 items-center justify-between">
      <div class="flex gap-4 min-w-0 items-center">
        <h1 class="text-fg font-medium shrink-0">
          {{ $t('board.title') }}
        </h1>
        <dl class="board-stats" role="status">
          <div>
            <dt>{{ $t('board.stats.boards') }}</dt>
            <dd>{{ formatNumber(stats?.boards ?? 0) }}</dd>
          </div>
          <div :title="$t('board.stats.anchoringHint', { n: formatNumber(probesActed) })">
            <dt>{{ $t('board.stats.anchoring') }}</dt>
            <dd>{{ anchoringLabel }}</dd>
          </div>
        </dl>
      </div>
      <AnnotationKeyHints v-if="phase === 'ready'" class="text-xs text-fg-muted min-w-0" :hints="hints" />
    </div>

    <template v-if="board && (phase === 'ready' || phase === 'submitting')">
      <!-- 说明 + 三种状态的张数 + 提交 -->
      <div class="text-sm px-4 py-2 p-divider flex shrink-0 flex-wrap gap-x-6 gap-y-2 items-center justify-between">
        <p class="m-0 min-w-0" :class="armed ? 'board-warning' : 'text-fg'">
          <template v-if="armed">
            {{ $t('board.confirmEmpty') }}
          </template>
          <template v-else>
            {{ $t('board.instructions') }}
            <span class="text-fg-muted">{{ $t('board.untouchedNote') }}</span>
          </template>
        </p>
        <div class="flex shrink-0 gap-4 items-center">
          <dl class="board-stats" role="status">
            <div>
              <dt>{{ $t('board.counts.moved') }}</dt>
              <dd>{{ formatNumber(counts.moved) }}</dd>
            </div>
            <div>
              <dt>{{ $t('board.counts.kept') }}</dt>
              <dd>{{ formatNumber(counts.kept) }}</dd>
            </div>
            <div>
              <dt>{{ $t('board.counts.untouched') }}</dt>
              <dd>{{ formatNumber(counts.untouched) }}<span>/ {{ formatNumber(total) }}</span></dd>
            </div>
          </dl>
          <PButton size="sm" variant="primary" :loading="phase === 'submitting'" :disabled="phase === 'submitting'" @click="submit()">
            {{ $t('board.submit') }}
          </PButton>
        </div>
      </div>

      <!-- 五档，最好在上 -->
      <div
        ref="boardEl"
        class="board flex-1 min-h-0"
        :class="{ 'board--busy': phase === 'submitting' }"
        tabindex="-1"
        @pointermove="onBoardPointerMove"
        @keydown.capture="onBoardKeydown"
      >
        <section
          v-for="row in rows"
          :key="row.tier"
          class="board-row"
          :class="{ 'board-row--drop': dropTier === row.tier }"
          role="group"
          :data-tier="row.tier"
          :aria-label="$t('board.rowLabel', { tier: row.tier, n: row.cards.length })"
        >
          <div class="board-row__head" aria-hidden="true">
            <span class="board-row__tier">{{ row.tier }}</span>
            <span class="board-row__count">{{ formatNumber(row.cards.length) }}</span>
          </div>
          <div class="board-row__cards">
            <div
              v-for="card in row.cards"
              :key="card.post.id"
              data-board-card
              :data-pid="card.post.id"
              role="button"
              class="board-card"
              :class="[`board-card--${statusOf(card)}`, { 'board-card--dragging': dragCard?.post.id === card.post.id }]"
              :style="{ aspectRatio: aspectOf(card) }"
              :aria-label="cardLabel(card)"
              @keydown="onCardKeydown($event, card.post.id)"
              @pointerdown="onPointerDown($event, card.post.id)"
              @pointermove="onPointerMove"
              @pointerup="onPointerUp"
              @pointercancel="onPointerCancel"
              @dragstart.prevent
              @mouseenter="hovered = card.post.id"
              @mouseleave="hovered = null"
            >
              <img :src="getPostThumbnailURL(card.post)" alt="" loading="lazy" decoding="async" draggable="false">
              <span v-if="statusIcon(card)" class="board-card__mark" aria-hidden="true"><i :class="statusIcon(card)!" /></span>
            </div>
          </div>
        </section>
      </div>
    </template>

    <!-- 提交之后：这块板记下了什么，以及探针的揭晓 -->
    <div v-else-if="phase === 'done' && receipt" class="flex flex-1 items-center justify-center">
      <div class="board-receipt" role="status">
        <i class="i-tabler-circle-check text-2xl text-fg-muted" aria-hidden="true" />
        <p class="text-fg font-medium m-0">
          {{ $t('board.receipt.title') }}
        </p>
        <p class="m-0 tabular-nums">
          {{ $t('board.receipt.summary', { moved: formatNumber(receipt.moved), kept: formatNumber(receipt.kept), untouched: formatNumber(receipt.untouched) }) }}
        </p>
        <p v-if="receipt.probes > 0" class="m-0 tabular-nums">
          {{ $t('board.receipt.probes', { n: formatNumber(receipt.probes), acted: formatNumber(receipt.probesActed) }) }}
        </p>
        <div class="mt-2 flex gap-2">
          <PButton size="sm" variant="subtle" :loading="undoing" @click="takeBack()">
            {{ $t('board.receipt.undo') }}
          </PButton>
          <PButton size="sm" variant="primary" :disabled="undoing" @click="deal()">
            {{ $t('board.receipt.next') }}
          </PButton>
        </div>
      </div>
    </div>

    <!-- 空态 -->
    <div v-else class="flex flex-1 items-center justify-center">
      <PEmpty v-if="phase === 'error'" icon="i-tabler-alert-triangle" :retry="deal">
        <span class="text-fg font-medium block">{{ $t('board.error.load') }}</span>
      </PEmpty>
      <PEmpty v-else-if="phase === 'empty'" icon="i-tabler-circle-check">
        <span class="text-fg font-medium block">{{ $t('board.empty') }}</span>
        <span class="text-xs text-fg-muted mt-1 block">{{ $t('board.emptyHint') }}</span>
      </PEmpty>
      <div v-else role="status" class="text-sm text-fg-muted flex gap-2 items-center">
        <AnnotationSpinner />{{ $t('board.dealing') }}
      </div>
    </div>

    <!-- 拖动中跟手的小图。pointer-events: none，命中测试看的是它底下的那一档 -->
    <Teleport to="body">
      <img
        v-if="drag && dragCard"
        ref="ghostEl"
        :src="getPostThumbnailURL(dragCard.post)"
        alt=""
        class="board-ghost"
        :style="{ left: `${drag.x}px`, top: `${drag.y}px`, aspectRatio: aspectOf(dragCard) }"
      >
    </Teleport>

    <!-- 大图：缩略图看不出完成度。点击或 Enter 打开，在这里直接定档，定完自动到下一张 -->
    <Teleport to="body">
      <div
        v-if="lightboxCard"
        ref="lightboxEl"
        class="board-lightbox"
        role="dialog"
        aria-modal="true"
        :aria-label="$t('annotate.listwise.viewTitle')"
        tabindex="-1"
        @click.self="closeLightbox"
      >
        <img :key="lightboxCard.post.id" :src="getPostImageURL(lightboxCard.post)" :alt="lightboxCard.post.fileName" class="board-lightbox__img" draggable="false">
        <div class="board-lightbox__bar">
          <span class="font-medium tabular-nums">
            {{ $t('board.view.position', { pos: lightboxIndex + 1, total, tier: lightboxCard.tier, status: $t(`board.status.${statusOf(lightboxCard)}`) }) }}
          </span>
          <span class="flex gap-1" role="group" :aria-label="$t('board.keys.tier')">
            <button
              v-for="tier in TIERS"
              :key="tier"
              type="button"
              class="board-lightbox__tier"
              :class="{ 'board-lightbox__tier--current': lightboxCard.tier === tier }"
              :aria-pressed="lightboxCard.tier === tier"
              :aria-keyshortcuts="String(tier)"
              @click="setTier(lightboxCard.post.id, tier)"
            >
              {{ tier }}
            </button>
          </span>
          <AnnotationKeyHints :hints="lightboxHints" />
        </div>
        <button
          type="button"
          class="board-lightbox__btn board-lightbox__close"
          :aria-label="$t('annotate.listwise.viewClose')"
          :title="$t('annotate.listwise.viewClose')"
          aria-keyshortcuts="Escape"
          @click="closeLightbox"
        >
          <i class="i-tabler-x" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="board-lightbox__btn board-lightbox__nav board-lightbox__nav--left"
          :aria-label="$t('annotate.listwise.viewPrev')"
          :title="$t('annotate.listwise.viewPrev')"
          :aria-disabled="lightboxIndex <= 0"
          aria-keyshortcuts="ArrowLeft"
          @click="lightboxStep(-1)"
        >
          <i class="i-tabler-chevron-left" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="board-lightbox__btn board-lightbox__nav board-lightbox__nav--right"
          :aria-label="$t('annotate.listwise.viewNext')"
          :title="$t('annotate.listwise.viewNext')"
          :aria-disabled="lightboxIndex >= total - 1"
          aria-keyshortcuts="ArrowRight"
          @click="lightboxStep(1)"
        >
          <i class="i-tabler-chevron-right" aria-hidden="true" />
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.board-stats {
  display: flex;
  gap: 16px;
  min-width: 0;
  margin: 0;
  font-size: 12px;
  color: var(--p-fg-muted);
}
.board-stats > div {
  display: flex;
  gap: 6px;
  align-items: baseline;
  white-space: nowrap;
}
.board-stats dd {
  margin: 0;
  color: var(--p-fg);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.board-stats dd span {
  margin-left: 4px;
  color: var(--p-fg-muted);
  font-weight: 400;
}

.board-warning {
  color: var(--p-warning);
}

.board {
  overflow-y: auto;
}
.board:focus {
  outline: none;
}
.board--busy {
  pointer-events: none;
  opacity: 0.55;
}

.board-row {
  display: flex;
  gap: 12px;
  min-height: 132px;
  padding: 8px 16px 8px 8px;
  border-bottom: 1px solid var(--p-border-subtle);
  transition: background-color var(--p-transition-fast);
}
.board-row--drop {
  background: rgb(var(--p-primary-rgb) / 0.1);
}
.board-row__head {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 40px;
}
.board-row__tier {
  font-size: 22px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-fg);
}
.board-row__count {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--p-fg-muted);
}
.board-row__cards {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: 6px;
  align-content: flex-start;
  min-width: 0;
}

.board-card {
  position: relative;
  height: 116px;
  overflow: hidden;
  border-radius: var(--p-radius-sm);
  background: var(--p-border-subtle);
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.board-ghost {
  position: fixed;
  z-index: var(--p-z-float);
  height: 84px;
  object-fit: cover;
  border-radius: var(--p-radius-sm);
  box-shadow: var(--p-shadow-md);
  pointer-events: none;
  transform: translate(-50%, -50%);
}
.board-card img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.board-card::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 2px solid transparent;
  border-radius: inherit;
  pointer-events: none;
  transition: border-color var(--p-transition-fast);
}
.board-card:hover::after {
  border-color: rgb(var(--p-primary-rgb) / 0.45);
}
.board-card:focus-visible {
  outline-offset: 1px;
}
.board-card--moved::after {
  border-color: var(--p-primary);
}
.board-card--kept::after {
  border-color: var(--p-success);
}
.board-card--dragging {
  opacity: 0.35;
}
.board-card__mark {
  position: absolute;
  top: 4px;
  right: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  font-size: 13px;
  border-radius: var(--p-radius-full);
  background: var(--p-surface-3);
  color: var(--p-fg);
  pointer-events: none;
}

.board-receipt {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: center;
  max-width: 520px;
  padding: 0 16px;
  font-size: var(--p-text-sm);
  text-align: center;
  color: var(--p-fg-muted);
}

.board-lightbox:focus {
  outline: none;
}
.board-lightbox {
  position: fixed;
  inset: 0;
  z-index: var(--p-z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(var(--p-scrim-rgb) / 0.85);
}
.board-lightbox__img {
  max-width: 94vw;
  max-height: 86vh;
  object-fit: contain;
}
.board-lightbox__bar {
  position: absolute;
  bottom: 14px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  gap: 14px;
  align-items: center;
  padding: 6px 14px;
  font-size: var(--p-text-xs);
  white-space: nowrap;
  border-radius: var(--p-radius-full);
  background: rgb(var(--p-scrim-rgb) / 0.55);
  color: rgb(var(--p-on-scrim-rgb) / 0.85);
}
.board-lightbox__tier {
  width: 30px;
  height: 26px;
  font-size: var(--p-text-sm);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  border: 1px solid rgb(var(--p-on-scrim-rgb) / 0.35);
  border-radius: var(--p-radius-sm);
  background: transparent;
  color: rgb(var(--p-on-scrim-rgb));
  cursor: pointer;
  transition: background-color var(--p-transition-fast), border-color var(--p-transition-fast);
}
.board-lightbox__tier:hover {
  background: rgb(var(--p-on-scrim-rgb) / 0.15);
}
.board-lightbox__tier--current {
  border-color: var(--p-primary);
  background: rgb(var(--p-primary-rgb) / 0.45);
}
.board-lightbox__btn {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  font-size: 22px;
  border: none;
  border-radius: var(--p-radius-full);
  background: rgb(var(--p-scrim-rgb) / 0.45);
  color: rgb(var(--p-on-scrim-rgb));
  cursor: pointer;
  transition: background-color var(--p-transition-fast);
}
.board-lightbox__btn:hover {
  background: rgb(var(--p-scrim-rgb) / 0.7);
}
.board-lightbox__btn[aria-disabled='true'] {
  opacity: 0.3;
  cursor: default;
}
.board-lightbox__nav {
  top: 50%;
  transform: translateY(-50%);
}
.board-lightbox__close {
  top: 18px;
  right: 18px;
}
.board-lightbox__nav--left {
  left: 18px;
}
.board-lightbox__nav--right {
  right: 18px;
}
</style>
