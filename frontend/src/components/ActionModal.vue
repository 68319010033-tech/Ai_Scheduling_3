<script setup>
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { tr } from '../lib/preferences'

const props = defineProps({ error: Boolean })
const emit = defineEmits(['close'])
const dialog = ref(null)
const titleId = useId()
const text = ref('')
const action = ref('')
let resolveAnswer

function finish(accepted) {
  if (dialog.value?.open) dialog.value.close()
  const done = resolveAnswer
  resolveAnswer = undefined
  done?.(accepted)
  if (!accepted) emit('close')
}

function onNativeClose() {
  if (!resolveAnswer) return
  const done = resolveAnswer
  resolveAnswer = undefined
  done(false)
}

function showSafely() {
  const el = dialog.value
  if (el && !el.open) el.showModal()
}

function ask(message, label) {
  if (resolveAnswer) return Promise.resolve(false)
  text.value = message
  action.value = label
  showSafely()
  return new Promise((resolve) => { resolveAnswer = resolve })
}

onMounted(() => { if (props.error) showSafely() })
onBeforeUnmount(() => {
  if (dialog.value?.open) dialog.value.close()
  const done = resolveAnswer
  resolveAnswer = undefined
  done?.(false)
})
defineExpose({ ask })
</script>

<template>
  <dialog ref="dialog" :aria-labelledby="titleId" class="m-auto w-[min(27rem,calc(100%-2rem))] rounded-2xl border border-slate-200 bg-white p-6 text-slate-800 shadow-xl backdrop:bg-slate-900/45" @cancel.prevent="finish(false)" @close="onNativeClose">
    <h2 :id="titleId" class="text-lg font-bold" :class="error ? 'text-red-800' : 'text-primary-900'">{{ error ? tr('เกิดข้อผิดพลาด', 'Error') : tr('ยืนยันการทำรายการ', 'Confirm Action') }}</h2>
    <div class="mt-3 break-words"><slot>{{ text }}</slot></div>
    <div class="mt-5 flex justify-end gap-2">
      <button type="button" autofocus class="btn-ghost" @click="finish(false)">{{ error ? tr('ปิด', 'Close') : tr('ยกเลิก', 'Cancel') }}</button>
      <button v-if="!error" type="button" class="btn" @click="finish(true)">{{ action }}</button>
    </div>
  </dialog>
</template>
