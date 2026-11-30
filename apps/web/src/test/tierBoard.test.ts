import type { BoardDealPublic } from '@/api'
import { describe, expect, it } from 'vitest'
import { assignTier, boardItems, countStatus, dealBoard, displayOrder, nextInOrder, resetCard, statusOf, tierCards, toggleConfirmed } from '@/shared/tierBoard'

/** A deal of `tiers.length` pictures, picture `i + 1` shown in `tiers[i]`. */
function deal(...tiers: number[]): BoardDealPublic {
  return {
    dealId: 'deal-1',
    strategy: 'artist',
    probeShare: 0.125,
    items: tiers.map((shownTier, i) => ({
      post: { id: i + 1, filePath: 'd', fileName: `f${i + 1}`, extension: 'jpg', sha256: '', width: 1, height: 1 },
      modelScore: 0.5,
      shownTier,
    })),
  }
}

const ids = (cards: { post: { id: number } }[]) => cards.map(c => c.post.id)
const card = (board: ReturnType<typeof dealBoard>, id: number) => board.cards.find(c => c.post.id === id)!

describe('tierboard', () => {
  it('a dealt board has every card where it was shown, untouched', () => {
    const board = dealBoard(deal(3, 4, 3))

    expect(ids(tierCards(board, 3))).toEqual([1, 3])
    expect(ids(tierCards(board, 4))).toEqual([2])
    expect(countStatus(board)).toEqual({ moved: 0, kept: 0, untouched: 3 })
  })

  it('assigning another tier moves the card to the end of that row', () => {
    const board = assignTier(dealBoard(deal(3, 4, 4)), 1, 4)

    expect(ids(tierCards(board, 4))).toEqual([2, 3, 1])
    expect(statusOf(card(board, 1))).toBe('moved')
  })

  it('assigning the tier a card is shown in confirms it', () => {
    const board = assignTier(dealBoard(deal(3, 3)), 1, 3)

    expect(statusOf(card(board, 1))).toBe('kept')
    expect(statusOf(card(board, 2))).toBe('untouched')
    expect(ids(tierCards(board, 3))).toEqual([1, 2]) // a confirmation does not reorder the row
  })

  it('a card dragged away and back comes back confirmed, not untouched', () => {
    const board = assignTier(assignTier(dealBoard(deal(3, 3)), 1, 5), 1, 3)

    expect(statusOf(card(board, 1))).toBe('kept')
  })

  it('assigning a moved card its current tier changes nothing', () => {
    const moved = assignTier(dealBoard(deal(3, 3)), 1, 5)

    expect(assignTier(moved, 1, 5)).toBe(moved)
  })

  it('confirming toggles, and does nothing to a moved card', () => {
    const board = dealBoard(deal(3, 3))
    const kept = toggleConfirmed(board, 1)

    expect(statusOf(card(kept, 1))).toBe('kept')
    expect(statusOf(card(toggleConfirmed(kept, 1), 1))).toBe('untouched')
    const moved = assignTier(board, 2, 4)
    expect(toggleConfirmed(moved, 2)).toBe(moved)
  })

  it('resetting puts a card back where it was dealt, untouched', () => {
    const moved = assignTier(dealBoard(deal(3, 3)), 1, 5)
    const back = resetCard(moved, 1)

    expect(card(back, 1)).toMatchObject({ tier: 3, confirmed: false })
    expect(statusOf(card(back, 1))).toBe('untouched')
    expect(resetCard(back, 1)).toBe(back)
  })

  it('resetting a confirmed card leaves it in its place in the row', () => {
    const kept = toggleConfirmed(dealBoard(deal(3, 3, 3)), 1)
    const back = resetCard(kept, 1)

    expect(statusOf(card(back, 1))).toBe('untouched')
    expect(ids(tierCards(back, 3))).toEqual([1, 2, 3])
  })

  it('an unknown picture is ignored', () => {
    const board = dealBoard(deal(3, 3))

    expect(assignTier(board, 99, 5)).toBe(board)
    expect(toggleConfirmed(board, 99)).toBe(board)
  })

  it('display order runs best tier first, row by row', () => {
    const board = dealBoard(deal(2, 5, 3, 5))

    expect(ids(displayOrder(board))).toEqual([2, 4, 3, 1])
  })

  it('the next card in order follows the one being dealt with; the last one falls back to its predecessor', () => {
    const board = dealBoard(deal(5, 5, 3))

    expect(nextInOrder(board, 1)).toBe(2)
    expect(nextInOrder(board, 3)).toBe(2)
    expect(nextInOrder(dealBoard(deal(3)), 1)).toBeNull()
  })

  it('the submission lists every dealt card in dealt order, with untouched ones unconfirmed', () => {
    let board = dealBoard(deal(3, 3, 3, 4))
    board = assignTier(board, 1, 5) // moved
    board = toggleConfirmed(board, 2) // kept
    board = toggleConfirmed(assignTier(board, 4, 2), 4) // moved; the toggle must not turn it into a confirmation

    expect(boardItems(board)).toEqual([
      { postId: 1, modelScore: 0.5, shownTier: 3, finalTier: 5, confirmed: false },
      { postId: 2, modelScore: 0.5, shownTier: 3, finalTier: 3, confirmed: true },
      { postId: 3, modelScore: 0.5, shownTier: 3, finalTier: 3, confirmed: false },
      { postId: 4, modelScore: 0.5, shownTier: 4, finalTier: 2, confirmed: false },
    ])
    expect(countStatus(board)).toEqual({ moved: 2, kept: 1, untouched: 1 })
  })
})
