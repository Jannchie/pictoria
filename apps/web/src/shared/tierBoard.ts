/**
 * The tier board, as pure state transitions — the view owns the network, the
 * drag and the keys; this owns "which tier is every picture in, and did the
 * user actually say so".
 *
 * A board is dealt with every picture already in a tier (the model's, except
 * for a few probes placed one tier off — the page cannot tell which, and must
 * not try). A picture ends in one of three states, and the difference between
 * the last two is the whole point of this module:
 *
 * - `moved`      its tier was changed;
 * - `kept`       the user confirmed it where it was shown;
 * - `untouched`  nothing happened. Submitted as such, and never used as a
 *                judgement — "not moved" must not be able to pass for "agreed".
 */
import type { BoardDealPublic, BoardItemIn, QueueItemPostPublic } from '@/api'
import { SCORE_LEVELS } from './ratings'

/** The rows, best first: a tier is a score level. */
export const TIERS: readonly number[] = SCORE_LEVELS.toReversed()

export type CardStatus = 'moved' | 'kept' | 'untouched'

export interface BoardCard {
  post: QueueItemPostPublic
  /** Echoed back on submit; never shown. */
  modelScore: number
  /** Where the card was dealt. */
  shownTier: number
  /** Where it is now. */
  tier: number
  /** Explicitly confirmed where it was shown. Only meaningful while `tier === shownTier`. */
  confirmed: boolean
  /** Sort key inside a tier: dealt order first, then cards in the order they arrived. */
  seq: number
}

export interface TierBoard {
  dealId: string
  strategy: BoardDealPublic['strategy']
  probeShare: number
  /** Dealt order — the order the submission is sent in. */
  cards: BoardCard[]
  /** Next `seq` for a card that changes tier. */
  clock: number
}

export function dealBoard(deal: BoardDealPublic): TierBoard {
  return {
    dealId: deal.dealId,
    strategy: deal.strategy,
    probeShare: deal.probeShare,
    cards: deal.items.map((item, seq) => ({
      post: item.post,
      modelScore: item.modelScore,
      shownTier: item.shownTier,
      tier: item.shownTier,
      confirmed: false,
      seq,
    })),
    clock: deal.items.length,
  }
}

export function statusOf(card: BoardCard): CardStatus {
  if (card.tier !== card.shownTier) {
    return 'moved'
  }
  return card.confirmed ? 'kept' : 'untouched'
}

function patch(board: TierBoard, postId: number, change: (card: BoardCard) => BoardCard | null): TierBoard {
  const at = board.cards.findIndex(c => c.post.id === postId)
  const next = at === -1 ? null : change(board.cards[at])
  return next ? { ...board, cards: board.cards.with(at, next) } : board
}

/**
 * "This picture is tier `tier`." Saying the tier it is already shown in is a
 * confirmation; any other tier moves it (to the end of that tier's row). A card
 * dragged away and back to where it was dealt was looked at twice — it comes
 * back confirmed.
 */
export function assignTier(board: TierBoard, postId: number, tier: number): TierBoard {
  const next = patch(board, postId, (card) => {
    if (tier === card.tier) {
      return card.tier === card.shownTier && !card.confirmed ? { ...card, confirmed: true } : null
    }
    return { ...card, tier, confirmed: tier === card.shownTier, seq: board.clock }
  })
  return next === board ? board : { ...next, clock: board.clock + 1 }
}

/** Confirm a card where it is shown, or take the confirmation back. A moved card is already a judgement. */
export function toggleConfirmed(board: TierBoard, postId: number): TierBoard {
  return patch(board, postId, card => (card.tier === card.shownTier ? { ...card, confirmed: !card.confirmed } : null))
}

/**
 * Put a card back where it was dealt, unconfirmed — as if it had never been
 * touched. A moved card rejoins the end of its row; a confirmed one never left
 * its place and stays in it.
 */
export function resetCard(board: TierBoard, postId: number): TierBoard {
  const next = patch(board, postId, (card) => {
    const status = statusOf(card)
    if (status === 'untouched') {
      return null
    }
    return status === 'kept' ? { ...card, confirmed: false } : { ...card, tier: card.shownTier, confirmed: false, seq: board.clock }
  })
  return next === board ? board : { ...next, clock: board.clock + 1 }
}

/** The cards of one tier, in display order. */
export function tierCards(board: TierBoard, tier: number): BoardCard[] {
  return board.cards.filter(c => c.tier === tier).toSorted((a, b) => a.seq - b.seq)
}

/** Every card in display order: best tier first, row by row — the order arrows and the large view walk. */
export function displayOrder(board: TierBoard): BoardCard[] {
  return TIERS.flatMap(tier => tierCards(board, tier))
}

export function countStatus(board: TierBoard): Record<CardStatus, number> {
  const counts: Record<CardStatus, number> = { moved: 0, kept: 0, untouched: 0 }
  for (const card of board.cards) {
    counts[statusOf(card)]++
  }
  return counts
}

/** The submission's `items`: every dealt card, in dealt order, untouched ones included. */
export function boardItems(board: TierBoard): BoardItemIn[] {
  return board.cards.map(card => ({
    postId: card.post.id,
    modelScore: card.modelScore,
    shownTier: card.shownTier,
    finalTier: card.tier,
    confirmed: statusOf(card) === 'kept',
  }))
}

/**
 * The card to focus after `postId` leaves its place (it changed tier) or was
 * dealt with (confirmed): the next one in display order, so a row can be worked
 * through left to right without reaching for the mouse. Computed BEFORE the
 * change; null when it is the only card.
 */
export function nextInOrder(board: TierBoard, postId: number): number | null {
  const order = displayOrder(board)
  const at = order.findIndex(c => c.post.id === postId)
  const next = order[at + 1] ?? order[at - 1]
  return at === -1 || !next ? null : next.post.id
}
