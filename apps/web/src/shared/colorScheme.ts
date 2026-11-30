import { useColorMode } from '@vueuse/core'

/**
 * The app's colour scheme: the one `useColorMode` instance, persisted under
 * `pictoria-color-scheme` (users have saved values under that key — don't
 * rename it) and resolved onto `<html data-scheme>`. index.html's first-paint
 * script reads the same key and default; `colorScheme.test.ts` pins the pair. Created when boot.ts
 * imports this module, before mount, so the stored scheme applies on every
 * page and `auto` tracks OS theme changes wherever the user is — not only
 * while the Settings page (PSchemeSwitch's caller) is open.
 */
export const colorScheme = useColorMode({
  attribute: 'data-scheme',
  modes: { light: 'light', dark: 'dark' },
  storageKey: 'pictoria-color-scheme',
  initialValue: 'dark',
})
