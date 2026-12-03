<script setup>
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'

const props = defineProps({ error: Boolean })
const dialog = ref(null)
const titleId = useId()
const text = ref('')
const action = ref('')
let resolveAnswer

function finish(accepted) {
  dialog.value?.close()
  resolveAnswer?.(accepted)
  resolveAnswer = undefined
}
function ask(message, label) {
  if (resolveAnswer) return Promise.resolve(false)
  text.value = message
  action.value = label
  dialog.value.showModal()
  return new Promise((resolve) => { resolveAnswer = resolve })
}
onMounted(() => { if (props.error) dialog.value.showModal() })
onBeforeUnmount(() => resolveAnswer?.(false))
defineExpose({ ask })
</script>

<template>
  <dialog ref="dialog" :aria-labelledby="titleId" class="m-auto w-[min(27rem,calc(100%-2rem))] rounded-2xl border border-slate-200 bg-white p-6 text-slate-800 shadow-xl backdrop:bg-slate-900/45" @cancel.prevent="finish(false)">
    <h2 :id="titleId" class="text-lg font-bold" :class="error ? 'text-red-800' : 'text-primary-900'">{{ error ? 'เกิดข้อผิดพลาด' : 'ยืนยันการทำรายการ' }}</h2>
    <div class="mt-3 break-words"><slot>{{ text }}</slot></div>
    <div class="mt-5 flex justify-end gap-2">
      <button type="button" autofocus class="btn-ghost" @click="finish(false)">{{ error ? 'ปิด' : 'ยกเลิก' }}</button>
      <button v-if="!error" type="button" class="btn" @click="finish(true)">{{ action }}</button>
    </div>
  </dialog>
</template>
