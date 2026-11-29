<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRovingFocus } from './useRovingFocus'

// The caller owns the setting (the app binds its one colour-scheme instance,
// shared/colorScheme.ts); this only picks a value. Transitions are suppressed
// for the frame the scheme flips in.
const mode = defineModel<'dark' | 'light' | 'auto'>({ required: true })

const { t } = useI18n()

const options = computed(() => [
  { value: 'dark', icon: 'i-tabler-moon', label: t('settings.schemeDark') },
  { value: 'light', icon: 'i-tabler-sun', label: t('settings.schemeLight') },
  { value: 'auto', icon: 'i-tabler-device-desktop', label: t('settings.schemeSystem') },
] as const)

const current = computed(() => mode.value)

function pick(value: 'dark' | 'light' | 'auto') {
  document.documentElement.classList.add('is-theme-switching')
  mode.value = value
  // Drop the suppressor after the next paint to re-enable transitions.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.documentElement.classList.remove('is-theme-switching')
    })
  })
}

// APG radio group: one Tab stop (the checked option), arrows move focus and
// check what they land on. Space/click on a button checks it natively.
const group = useTemplateRef<HTMLElement>('group')
useRovingFocus({
  container: group,
  itemSelector: '[role=radio]',
  orientation: 'both',
  pageSize: false,
  onMove: (_el, index) => {
    const opt = options.value[index]
    if (opt && opt.value !== current.value) {
      pick(opt.value)
    }
  },
})
</script>

<template>
  <div ref="group" class="p-scheme" role="radiogroup" :aria-label="t('settings.colorScheme')">
    <button
      v-for="opt in options"
      :key="opt.value"
      type="button"
      role="radio"
      class="p-scheme__btn"
      :class="{ 'p-scheme__btn--active': current === opt.value }"
      :aria-checked="current === opt.value"
      :aria-label="opt.label"
      :title="opt.label"
      @click="current !== opt.value && pick(opt.value)"
    >
      <i :class="opt.icon" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.p-scheme {
  display: inline-flex;
  padding: 2px;
  background: var(--p-surface-1);
  border: 1px solid var(--p-border);
  border-radius: var(--p-radius-full);
  gap: 2px;
}
.p-scheme__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: var(--p-control-h-sm);
  border-radius: var(--p-radius-full);
  border: none;
  background: transparent;
  color: var(--p-fg-subtle);
  cursor: pointer;
  transition:
    background-color var(--p-transition-fast),
    color var(--p-transition-fast);
}
.p-scheme__btn:hover { color: var(--p-fg); }
.p-scheme__btn--active {
  background: var(--p-surface-3);
  color: var(--p-fg);
}
</style>
