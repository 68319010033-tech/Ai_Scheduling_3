<script setup>
import { Moon, Sun } from 'lucide-vue-next'
import { isDark, lang, setLang, toggleTheme, tr } from '../lib/preferences'

defineProps({
  variant: { type: String, default: 'surface' }, // surface | sidebar | floating
  compact: Boolean,
})
</script>

<template>
  <div
    class="pref-controls flex items-center gap-2"
    :class="{
      'pref-floating': variant === 'floating',
      'pref-sidebar': variant === 'sidebar',
      'pref-surface': variant === 'surface',
    }"
  >
    <div
      role="group"
      :aria-label="tr('เลือกภาษา', 'Select language')"
      class="pref-lang-group inline-flex rounded-xl p-0.5 text-xs font-bold"
    >
      <button
        type="button"
        class="pref-lang-btn rounded-lg px-2.5 py-1.5 transition-colors"
        :class="{ 'is-active': lang === 'th' }"
        :aria-pressed="lang === 'th'"
        @click="setLang('th')"
      >
        ไทย
      </button>
      <button
        type="button"
        class="pref-lang-btn rounded-lg px-2.5 py-1.5 transition-colors"
        :class="{ 'is-active': lang === 'en' }"
        :aria-pressed="lang === 'en'"
        @click="setLang('en')"
      >
        EN
      </button>
    </div>

    <button
      type="button"
      class="pref-theme-btn inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-colors"
      :aria-pressed="isDark"
      :aria-label="isDark ? tr('เปลี่ยนเป็นโหมดสว่าง', 'Switch to light mode') : tr('เปลี่ยนเป็นโหมดมืด', 'Switch to dark mode')"
      :title="isDark ? tr('โหมดสว่าง', 'Light mode') : tr('โหมดมืด', 'Dark mode')"
      @click="toggleTheme"
    >
      <Sun v-if="isDark" class="size-4 shrink-0" aria-hidden="true" />
      <Moon v-else class="size-4 shrink-0" aria-hidden="true" />
      <span v-if="!compact" class="whitespace-nowrap">{{ isDark ? tr('สว่าง', 'Light') : tr('มืด', 'Dark') }}</span>
    </button>
  </div>
</template>

<style scoped>
.pref-surface .pref-lang-group {
  background: var(--pref-track-bg, #e2e8f0);
  border: 1px solid var(--pref-border, #cbd5e1);
}
.pref-surface .pref-lang-btn {
  color: var(--pref-muted, #334155);
}
.pref-surface .pref-lang-btn.is-active {
  background: #047857;
  color: #fff;
}
.pref-surface .pref-theme-btn {
  background: var(--pref-btn-bg, #fff);
  border: 1px solid var(--pref-border, #cbd5e1);
  color: var(--pref-text, #1e293b);
  min-height: 34px;
}
.pref-surface .pref-theme-btn:hover {
  background: var(--pref-btn-hover, #f8fafc);
}

.pref-floating .pref-lang-group,
.pref-sidebar .pref-lang-group {
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.22);
}
.pref-floating .pref-lang-btn,
.pref-sidebar .pref-lang-btn {
  color: #d1fae5;
}
.pref-floating .pref-lang-btn.is-active,
.pref-sidebar .pref-lang-btn.is-active {
  background: #a7f3d0;
  color: #064e3b;
}
.pref-floating .pref-theme-btn,
.pref-sidebar .pref-theme-btn {
  background: rgba(255, 255, 255, 0.12);
  border: 1px solid rgba(255, 255, 255, 0.22);
  color: #ecfdf5;
  min-height: 34px;
}
.pref-floating .pref-theme-btn:hover,
.pref-sidebar .pref-theme-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}
</style>
