/**
 * Score / rating bounds, mirroring the backend's single source of truth
 * (`server/src/shared.py`: `MAX_POST_SCORE`, `MAX_POST_RATING`). Keep these in
 * sync with the backend; the API validates against the same limits.
 *
 * Ratings run 0..MAX_POST_RATING (0 = unrated), scores 0..MAX_POST_SCORE
 * (0 = unscored), so a distribution has `MAX_* + 1` buckets.
 */

export const MAX_POST_RATING = 4
export const MAX_POST_SCORE = 5

/** The rating levels proper, 1..MAX_POST_RATING (G/S/Q/E) — 0 (unrated) is not one. */
export const RATING_LEVELS: readonly number[] = Array.from({ length: MAX_POST_RATING }, (_, i) => i + 1)
/** The score levels proper, 1..MAX_POST_SCORE — 0 (unscored) is not one. */
export const SCORE_LEVELS: readonly number[] = Array.from({ length: MAX_POST_SCORE }, (_, i) => i + 1)

/**
 * Per-level icon / colour for rating levels 1..MAX_POST_RATING (G/S/Q/E),
 * shared by the detail & multi-select rating selectors and the rating filter
 * button. This file is listed in uno.config's extraction pipeline so the icon
 * class names here are picked up by UnoCSS.
 */
export const RATING_LEVEL_ICONS = ['i-tabler-seeding', 'i-tabler-mood-heart', 'i-tabler-eye-off', 'i-tabler-eyeglass-off']
// Tailwind green/yellow/orange/red-500 — vivid enough to read on both themes
// (the CSS named colors they replaced were too murky on dark surfaces).
export const RATING_LEVEL_COLORS = ['#22c55e', '#eab308', '#f97316', '#ef4444']

/** Icon for the synthetic "unrated" bucket (rating 0) in the rating filter. */
export const RATING_UNRATED_ICON = 'i-tabler-star-off'

/**
 * i18n message keys for rating levels 1..MAX_POST_RATING (index 0 = level 1),
 * resolved with `t()` at render — same consumption pattern as the icon/colour
 * arrays above.
 */
export const RATING_LEVEL_LABEL_KEYS = ['rating.general', 'rating.sensitive', 'rating.questionable', 'rating.explicit']

/** Message key for the synthetic "unrated" bucket (rating 0). */
export const RATING_UNRATED_LABEL_KEY = 'rating.unrated'

/**
 * i18n keys of the one-glyph abbreviations for rating levels 1..MAX_POST_RATING
 * (G/S/Q/E in English, 健/敏/色/露 in Chinese) — the footer and the
 * multi-select legend show these where the full name doesn't fit.
 */
export const RATING_LEVEL_SHORT_KEYS = ['rating.short.general', 'rating.short.sensitive', 'rating.short.questionable', 'rating.short.explicit']

/**
 * One icon per concept, everywhere it appears (filter button, chip, sort
 * option, panels, footer): the content rating (G/S/Q/E) and the manual 1–5
 * score must never share a glyph.
 */
export const RATING_ICON = 'i-tabler-shield-half'
export const SCORE_ICON = 'i-tabler-star'

/**
 * Quality ramp for the manual 1..MAX_POST_SCORE score: low = red → high =
 * green (index 0 is score 1). The multi-select distribution bar prepends a
 * muted colour for its unscored bucket.
 */
export const SCORE_LEVEL_COLORS = ['#ef4444', '#f97316', '#eab308', '#84cc16', '#22c55e']

/**
 * Model-score A–E bucket colour ramp on a 0–10 scale: A/B green, C amber,
 * D orange, E red. Values are "r g b" channel triples (CSS var or literal)
 * for use inside `rgb(${...})` / `rgb(${...} / alpha)`. SILVA stores 0–1 and
 * is fed in ×10; folder stats feed it normalised ratios ×10.
 */
interface ModelLevel {
  level: string
  min: number
  rgb: string
}
// The E bucket doubles as the find() floor for out-of-range inputs.
const MODEL_LEVEL_FLOOR: ModelLevel = { level: 'E', min: 0, rgb: 'var(--p-danger-rgb)' }
export const MODEL_LEVEL_RGB: ModelLevel[] = [
  { level: 'A', min: 8, rgb: 'var(--p-success-rgb)' },
  { level: 'B', min: 6, rgb: '90 190 90' },
  { level: 'C', min: 4, rgb: 'var(--p-warning-rgb)' },
  { level: 'D', min: 2, rgb: '235 125 45' },
  MODEL_LEVEL_FLOOR,
]

/** The bucket entry for a model score on the 0–10 scale. */
export function modelLevel(score: number): ModelLevel {
  return MODEL_LEVEL_RGB.find(b => score >= b.min) ?? MODEL_LEVEL_FLOOR
}

/** The "r g b" triple for the bucket of a model score on the 0–10 scale. */
export function modelLevelRgb(score: number): string {
  return modelLevel(score).rgb
}

type Translate = (key: string) => string

/** A rating's display name: the level's name, "Unrated" for 0, "Unknown" out of range. */
export function ratingName(rating: number, t: Translate): string {
  if (rating === 0) {
    return t(RATING_UNRATED_LABEL_KEY)
  }
  const key = RATING_LEVEL_LABEL_KEYS[rating - 1]
  return t(key ?? 'rating.unknown')
}

/** The level names 1..MAX_POST_RATING, in order (option labels of the rating controls). */
export function ratingLevelNames(t: Translate): string[] {
  return RATING_LEVEL_LABEL_KEYS.map(k => t(k))
}

/** A rating's icon and colour; unrated (and anything out of range) is the uncoloured unrated icon. */
export function ratingVisual(rating: number): { icon: string, color?: string } {
  const icon = RATING_LEVEL_ICONS[rating - 1]
  return icon ? { icon, color: RATING_LEVEL_COLORS[rating - 1] } : { icon: RATING_UNRATED_ICON }
}
