import { describe, expect, it } from 'vitest'

// The shortcut catalogue (src/shared/shortcuts.ts) is where a binding's keys
// live: the help sheet renders it, so a key written out at the binding site
// instead is a key the help sheet can silently disagree with (the viewer's flip
// key did exactly that). This sweeps every `useHotkey(` / `handleHotkey(` call
// and fails when its first argument spells the keys itself — a string literal,
// or an array literal holding one.

const sources = import.meta.glob([
  '../**/*.vue',
  '../**/*.ts',
  '!../**/*.d.ts',
  '!../test/**',
  '!../api/**',
], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

/**
 * Bindings that are not app shortcuts and so stay out of the catalogue, keyed
 * `<file> — <first argument>`. Keep it short; every entry needs its reason.
 */
const ALLOWED: Record<string, string> = {
  // The dialog primitive's default-button key: part of what a dialog is (like
  // Escape closing a layer), not a shortcut of any screen.
  'ui/PDialog.vue — \'Enter\'': 'dialog primitive behaviour, not an app shortcut',
}

const CALL = /\b(?:useHotkey|handleHotkey)\(/g
const STRING_LITERAL = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`/

/** The first argument of the call whose `(` ends at `start`: everything up to the first top-level `,` or `)`. */
function firstArgument(text: string, start: number): string {
  let depth = 0
  let quote: string | null = null
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === '\\') {
        i++
      }
      else if (ch === quote) {
        quote = null
      }
      continue
    }
    switch (ch) {
      case '\'':
      case '"':
      case '`': {
        quote = ch

        break
      }
      case '(':
      case '[':
      case '{': {
        depth++

        break
      }
      case ')':
      case ']':
      case '}': {
        if (depth === 0) {
          return text.slice(start, i).trim()
        }
        depth--
        break
      }
      case ',': {
        if (depth === 0) {
          return text.slice(start, i).trim()
        }
        break
      }
    }
  }
  return text.slice(start).trim()
}

function lineAt(text: string, index: number): string {
  const from = text.lastIndexOf('\n', index) + 1
  const to = text.indexOf('\n', index)
  return text.slice(from, to === -1 ? undefined : to).trim()
}

/** True when the argument spells keys itself: a string literal, or an array literal containing one. */
function spellsKeys(arg: string): boolean {
  if (/^(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`)$/.test(arg)) {
    return true
  }
  return arg.startsWith('[') && STRING_LITERAL.test(arg)
}

/** Every real binding call: `id` is `file — first argument`, the allowlist's key. */
function* bindingCalls(): Generator<{ id: string, arg: string, line: string }> {
  for (const [file, text] of Object.entries(sources)) {
    const name = file.replace(/^\.\.\//, '')
    for (const m of text.matchAll(CALL)) {
      const line = lineAt(text, m.index)
      // Doc comments show example calls; the definitions take a parameter.
      if (/^(?:\*|\/\/)/.test(line) || /\bfunction\s+(?:useHotkey|handleHotkey)\(/.test(line)) {
        continue
      }
      const arg = firstArgument(text, m.index + m[0].length)
      yield { id: `${name} — ${arg}`, arg, line }
    }
  }
}

function literalBindings(): string[] {
  return [...bindingCalls()]
    .filter(c => spellsKeys(c.arg) && !(c.id in ALLOWED))
    .map(c => `${c.id}    (${c.line})`)
}

describe('shortcut bindings come from the catalogue', () => {
  it('recognises literal keys', () => {
    expect(spellsKeys('\'Escape\'')).toBe(true)
    expect(spellsKeys('[\'f\', \'Shift+F\']')).toBe(true)
    expect(spellsKeys('[...KEYS.a.keys, \'x\']')).toBe(true)
    expect(spellsKeys('shortcuts.viewer.flip.keys')).toBe(false)
    expect(spellsKeys('[...shortcuts.annotation.pick.keys, ...shortcuts.annotation.tie.keys]')).toBe(false)
    expect(spellsKeys('String(g)')).toBe(false)
    expect(spellsKeys('() => bindings.value.map(b => b.key)')).toBe(false)
  })

  it('no usehotkey / handlehotkey call spells its keys out (use src/shared/shortcuts.ts)', () => {
    expect(literalBindings()).toEqual([])
  })

  it('every allowlist entry still matches a call', () => {
    const seen = new Set([...bindingCalls()].map(c => c.id))
    expect(Object.keys(ALLOWED).filter(id => !seen.has(id))).toEqual([])
  })
})
