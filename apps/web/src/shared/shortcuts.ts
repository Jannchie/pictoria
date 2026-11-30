import type { ShortcutPlatformOptions } from '@/utils/keyboard'
import { shortcutKeys } from '@/utils/keyboard'
import { SCORE_LEVELS } from './ratings'

/**
 * The app's keyboard shortcut catalogue — one list for the help sheet
 * (`components/ShortcutHelp.vue`), the command palette's hints, and every
 * `useHotkey` / `handleHotkey` binding site, so a key and its documentation
 * cannot drift apart. `src/test/shortcutBindings.test.ts` fails on a binding
 * that spells its keys out instead of importing them from here.
 *
 * `keys` uses the foundation shortcut grammar (`'Mod+Shift+B'`, see
 * `@/utils/keyboard`); each item is an ALTERNATIVE binding. `descKey` is a
 * literal i18n key (the locale guard test checks it exists).
 *
 * Widget-local keys (tree, listboxes, splitters, the sortable ranking cards)
 * are implemented by their components; they are listed here for the help
 * sheet only. When you change one of those, update the entry by hand.
 */
export interface ShortcutDef {
  /** Alternative bindings, foundation shortcut syntax. */
  readonly keys: readonly string[]
  /** Literal i18n key describing the action. */
  readonly descKey: string
  /** Display `keys` as consecutive `[from, to]` ranges (`1–5`). */
  readonly range?: boolean
  /** Pointer gesture instead of a key: an i18n key for the gesture name (Wheel, Drag). `keys` then holds only its modifiers (may be empty). */
  readonly gestureKey?: string
  /** The alternatives by name, when they are bound separately (see `named`). */
  readonly bindings?: Readonly<Record<string, string>>
}

export interface ShortcutEntry extends ShortcutDef {
  readonly id: string
}

export interface ShortcutGroup {
  readonly id: string
  readonly titleKey: string
  readonly entries: readonly ShortcutEntry[]
}

const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const
const withMods = (mod: string, keys: readonly string[]) => keys.map(k => `${mod}+${k}`)

/**
 * For an entry whose alternatives are bound separately (each with its own
 * guards): name them, and the binding sites import them by name —
 * `shortcuts.global.openPalette.bindings.anywhere` — rather than by position
 * in `keys`. `keys` is the same strings, in display order.
 */
function named<const T extends Record<string, string>>(bindings: T): { keys: T[keyof T][], bindings: T } {
  return { keys: Object.values(bindings) as T[keyof T][], bindings }
}

/**
 * The digit keys that score a post, 1..MAX_POST_SCORE. The catalogue shows
 * them as one range; the binding sites (`useScoreHotkeys`, the grade page)
 * register each of them.
 */
export const SCORE_KEYS: readonly string[] = SCORE_LEVELS.map(String)
const scoreRange = [SCORE_KEYS[0], SCORE_KEYS.at(-1)!]

export const shortcuts = {
  global: {
    // Two bindings with different guards (App.vue binds each): Mod+K works
    // even while typing; '/' is the quick one, but only outside text fields.
    openPalette: { ...named({ quick: '/', anywhere: 'Mod+K' }), descKey: 'shortcuts.openPalette' },
    openHelp: { keys: ['?'], descKey: 'shortcuts.openHelp' },
    toggleLeft: { keys: ['Mod+B'], descKey: 'pane.toggleLeft' },
    toggleRight: { keys: ['Mod+Shift+B'], descKey: 'pane.toggleRight' },
    cycleRegions: { keys: ['F6', 'Shift+F6'], descKey: 'pane.cycleRegions' },
    undo: { keys: ['Mod+Z'], descKey: 'common.undo' },
    redo: { keys: ['Mod+Shift+Z', 'Mod+Y'], descKey: 'common.redo' },
    closeLayer: { keys: ['Escape'], descKey: 'shortcuts.closeLayer' },
    splitterResize: { keys: ['ArrowLeft', 'ArrowRight'], descKey: 'shortcuts.splitterResize' },
    splitterCollapse: { keys: ['Enter'], descKey: 'shortcuts.splitterCollapse' },
  },
  gallery: {
    move: { keys: [...ARROWS], descKey: 'gallery.keys.move' },
    extend: { keys: withMods('Shift', [...ARROWS, 'Home', 'End', 'PageUp', 'PageDown']), descKey: 'gallery.keys.extend' },
    moveCursor: { keys: withMods('Mod', ARROWS), descKey: 'gallery.keys.moveCursor' },
    toggle: { keys: ['Space', 'Mod+Space'], descKey: 'gallery.keys.toggle' },
    rangeToCursor: { keys: ['Shift+Space'], descKey: 'gallery.keys.rangeToCursor' },
    firstLast: { keys: ['Home', 'End'], descKey: 'gallery.keys.firstLast' },
    page: { keys: ['PageUp', 'PageDown'], descKey: 'gallery.keys.page' },
    selectAll: { keys: ['Mod+A'], descKey: 'gallery.keys.selectAll' },
    clearSelection: { keys: ['Escape'], descKey: 'gallery.keys.clearSelection' },
    openPost: { keys: ['Enter'], descKey: 'shortcuts.openPost' },
    deleteSelected: { keys: ['Delete', 'Mod+Backspace'], descKey: 'shortcuts.deleteSelected' },
    contextMenu: { keys: ['Shift+F10', 'ContextMenu'], descKey: 'gallery.keys.contextMenu' },
    score: { keys: scoreRange, range: true, descKey: 'shortcuts.scoreSelected' },
    columns: { keys: ['Ctrl'], gestureKey: 'shortcuts.wheel', descKey: 'shortcuts.columns' },
    dragSelect: { keys: [], gestureKey: 'shortcuts.drag', descKey: 'shortcuts.dragSelect' },
  },
  postPage: {
    prevNext: { keys: ['ArrowLeft', 'ArrowRight'], descKey: 'shortcuts.prevNext' },
    openViewer: { keys: ['Enter', 'Space'], descKey: 'shortcuts.fullscreen' },
    back: { keys: ['Escape'], descKey: 'post.keys.back' },
    deleteSelected: { keys: ['Delete'], descKey: 'shortcuts.deleteSelected' },
    score: { keys: scoreRange, range: true, descKey: 'shortcuts.scorePost' },
  },
  postTags: {
    menu: { keys: [], gestureKey: 'shortcuts.click', descKey: 'shortcuts.tagMenu' },
    confirm: { keys: ['Alt'], gestureKey: 'shortcuts.click', descKey: 'post.panel.tagConfirm' },
    filter: { keys: ['Mod'], gestureKey: 'shortcuts.click', descKey: 'post.panel.tagFilter' },
  },
  viewer: {
    close: { keys: ['Escape'], descKey: 'post.closeViewer' },
    prevNext: { keys: ['ArrowLeft', 'ArrowRight'], descKey: 'shortcuts.prevNext' },
    pan: { keys: withMods('Shift', ARROWS), descKey: 'post.keys.pan' },
    zoomIn: { keys: ['+', '='], descKey: 'post.keys.zoomIn' },
    zoomOut: { keys: ['-'], descKey: 'post.keys.zoomOut' },
    fit: { keys: ['0'], descKey: 'post.fitToViewport' },
    actualSize: { keys: ['\\'], descKey: 'post.actualSize' },
    flip: { keys: ['F', 'Shift+F'], descKey: 'post.flipHorizontal' },
  },
  folderTree: {
    move: { keys: ['ArrowUp', 'ArrowDown'], descKey: 'shortcuts.treeMove' },
    expand: { keys: ['ArrowRight'], descKey: 'sidebar.expand' },
    collapse: { keys: ['ArrowLeft'], descKey: 'sidebar.collapse' },
    expandSiblings: { keys: ['*'], descKey: 'shortcuts.treeExpandSiblings' },
    firstLast: { keys: ['Home', 'End'], descKey: 'shortcuts.firstLast' },
    typeahead: { keys: ['A', 'Z'], range: true, descKey: 'shortcuts.typeahead' },
    open: { keys: ['Enter'], descKey: 'sidebar.openFolder' },
    contextMenu: { keys: ['Shift+F10', 'ContextMenu'], descKey: 'gallery.keys.contextMenu' },
    deleteFolder: { keys: ['Delete'], descKey: 'sidebar.deleteFolder' },
  },
  palette: {
    move: { keys: ['ArrowUp', 'ArrowDown'], descKey: 'shortcuts.listMove' },
    page: { keys: ['PageUp', 'PageDown'], descKey: 'shortcuts.listPage' },
    firstLast: { keys: ['Mod+Home', 'Mod+End'], descKey: 'shortcuts.firstLast' },
    run: { keys: ['Enter'], descKey: 'shortcuts.paletteRun' },
    complete: { keys: ['Tab'], descKey: 'shortcuts.paletteComplete' },
    applyNow: { keys: ['Mod+Enter'], descKey: 'shortcuts.paletteApplyNow' },
    tagToggle: { keys: ['Enter'], descKey: 'shortcuts.tagToggle' },
    tagSwitchGroup: { keys: ['Mod+ArrowDown', 'Mod+ArrowUp'], descKey: 'shortcuts.tagSwitchGroup' },
  },
  annotation: {
    rate: { keys: ['1', '5', 'Q', 'T', 'A', 'G', 'Z', 'B'], range: true, descKey: 'shortcuts.annRate' },
    flag: { keys: ['0'], descKey: 'shortcuts.annFlag' },
    skip: { keys: ['Space'], descKey: 'shortcuts.annSkip' },
    undo: { keys: ['Mod+Z'], descKey: 'common.undo' },
    exit: { keys: ['Escape'], descKey: 'shortcuts.annExit' },
    pick: { keys: ['ArrowLeft', 'ArrowRight'], descKey: 'shortcuts.annPick' },
    tie: { keys: ['ArrowDown'], descKey: 'shortcuts.annTie' },
    submit: { ...named({ plain: 'Enter', anywhere: 'Mod+Enter' }), descKey: 'shortcuts.annSubmit' },
    grab: { keys: ['Space', 'Enter'], descKey: 'shortcuts.annGrab' },
    moveCard: { keys: ['Alt+ArrowUp', 'Alt+ArrowDown'], descKey: 'shortcuts.annMove' },
    enlarge: { keys: ['V'], descKey: 'shortcuts.annEnlarge' },
    lightboxStep: { keys: ['ArrowLeft', 'ArrowRight'], descKey: 'shortcuts.annLightboxStep' },
    lightboxClose: { keys: ['Enter'], descKey: 'shortcuts.annLightboxClose' },
  },
  grade: {
    grade: { keys: scoreRange, range: true, descKey: 'shortcuts.gradeGive' },
    prevNext: { keys: ['ArrowLeft', 'ArrowRight'], descKey: 'shortcuts.gradeMove' },
  },
  board: {
    tier: { keys: scoreRange, range: true, descKey: 'shortcuts.boardTier' },
    confirm: { keys: ['Space'], descKey: 'shortcuts.boardConfirm' },
    open: { keys: ['Enter', 'V'], descKey: 'shortcuts.boardOpen' },
    reset: { keys: ['Backspace', 'Delete'], descKey: 'shortcuts.boardReset' },
    lightboxStep: { keys: ['ArrowLeft', 'ArrowRight'], descKey: 'shortcuts.boardLightboxStep' },
    lightboxClose: { keys: ['Enter'], descKey: 'shortcuts.boardLightboxClose' },
    submit: { keys: ['Mod+Enter'], descKey: 'shortcuts.boardSubmit' },
  },
} as const satisfies Record<string, Record<string, ShortcutDef>>

export type ShortcutGroupId = keyof typeof shortcuts

const GROUP_TITLES: Record<ShortcutGroupId, string> = {
  global: 'shortcuts.global',
  gallery: 'shortcuts.grid',
  postPage: 'shortcuts.postPage',
  postTags: 'shortcuts.postTags',
  viewer: 'shortcuts.viewer',
  folderTree: 'shortcuts.folderTree',
  palette: 'shortcuts.palette',
  annotation: 'shortcuts.annotation',
  grade: 'shortcuts.grade',
  board: 'shortcuts.board',
}

/** The catalogue as ordered groups × entries, for rendering. */
export const shortcutGroups: readonly ShortcutGroup[] = (Object.keys(shortcuts) as ShortcutGroupId[]).map(id => ({
  id,
  titleKey: GROUP_TITLES[id],
  entries: Object.entries(shortcuts[id]).map(([entryId, def]) => ({ id: entryId, ...(def as ShortcutDef) })),
}))

/** One `<kbd>` row: modifier caps, then key caps (`'–'` between range ends is a separator, not a key). */
export interface ShortcutChord {
  readonly mods: readonly string[]
  readonly keys: readonly string[]
  readonly range: boolean
}

/**
 * Display form of an entry's key alternatives. Alternatives that share the
 * same modifiers collapse into one chord (`Shift` + `← → ↑ ↓`), so a list of
 * 8 bindings stays one short row. Gesture entries return the modifier chord
 * only; the caller appends the translated gesture name.
 */
export function shortcutChords(def: Pick<ShortcutDef, 'keys' | 'range' | 'gestureKey'>, options: ShortcutPlatformOptions = {}): ShortcutChord[] {
  if (def.gestureKey) {
    return def.keys.length === 0 ? [] : [{ mods: def.keys.flatMap(k => shortcutKeys(`${k}+x`, options).slice(0, -1)), keys: [], range: false }]
  }
  const chords: { mods: string[], keys: string[], range: boolean }[] = []
  for (const shortcut of def.keys) {
    const caps = shortcutKeys(shortcut, options)
    const mods = caps.slice(0, -1)
    const key = caps.at(-1) as string
    const last = chords.at(-1)
    if (last && last.mods.join('\u0000') === mods.join('\u0000')) {
      last.keys.push(key)
    }
    else {
      chords.push({ mods, keys: [key], range: Boolean(def.range) })
    }
  }
  return chords
}
