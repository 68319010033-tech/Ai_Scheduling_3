<script setup>
import { ref } from 'vue'
import { useDataset } from '../stores/dataset'
import { downloadBlob } from '../lib/csv'
import { saveScheduleResult, scheduleResult } from '../lib/scheduleResult'
import { makeBackup, readBackup } from '../lib/savedWorkspace'

const store = useDataset()
const pending = ref(false)
const candidate = ref(null)
const notice = ref('')
const error = ref('')

function backup(part) {
  notice.value = ''
  error.value = ''
  try {
    const draft = part === 'data' ? { tables: store.tables, log: store.log } : { tables: {} }
    const data = makeBackup(draft, part === 'schedule' ? scheduleResult.value : null)
    downloadBlob(`ai60-${part}.json`, new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    notice.value = 'สร้างไฟล์สำรอง JSON แล้ว'
  } catch (cause) { error.value = cause.message }
}

async function selectBackup(event) {
  const file = event.target.files[0]
  event.target.value = ''
  if (!file || pending.value) return
  candidate.value = null
  notice.value = ''
  error.value = ''
  pending.value = true
  try {
    candidate.value = { filename: file.name, ...await readBackup(file) }
  } catch (cause) {
    error.value = cause instanceof SyntaxError ? 'อ่าน JSON ไม่ได้ กรุณาเลือกไฟล์สำรองที่ถูกต้อง' : cause.message
  } finally { pending.value = false }
}

function restore() {
  if (!candidate.value || pending.value) return
  const { draft, schedule } = candidate.value
  if (draft) store.replaceDraft(draft.tables, draft.log)
  if (schedule) saveScheduleResult(schedule)
  candidate.value = null
  notice.value = 'กู้คืนข้อมูลในเบราว์เซอร์แล้ว'
}
</script>

<template>
  <section class="card mt-5">
    <h2 class="text-lg font-bold">สำรองและกู้คืน JSON</h2>
    <p class="mt-1 text-sm text-slate-600">ดาวน์โหลดร่างข้อมูลพร้อมบันทึกการแก้ไข หรือตารางที่เปิดอยู่ การกู้คืนมีผลในเบราว์เซอร์นี้</p>
    <div class="mt-3 flex flex-wrap gap-2">
      <button type="button" class="btn-ghost" :disabled="pending || !Object.keys(store.tables).length" @click="backup('data')">สำรองชุดข้อมูล</button>
      <button type="button" class="btn-ghost" :disabled="pending || !scheduleResult" @click="backup('schedule')">สำรองตารางเรียน</button>
      <label class="btn-ghost cursor-pointer focus-within:outline-2 focus-within:outline-emerald-700">
        เลือกไฟล์ JSON เพื่อกู้คืน
        <input class="sr-only" type="file" accept=".json,application/json" :disabled="pending" @change="selectBackup" />
      </label>
    </div>
    <p v-if="pending || notice" role="status" class="mt-2 text-sm text-primary-900">{{ pending ? 'กำลังตรวจไฟล์สำรอง…' : notice }}</p>
    <p v-if="error" role="alert" class="mt-2 text-sm text-red-700">{{ error }}</p>
    <div v-if="candidate" class="mt-4 border-t border-slate-200 pt-3">
      <p class="break-words font-semibold">{{ candidate.filename }}</p>
      <p class="mt-1 text-sm text-slate-600">กู้คืนแล้วจะแทนที่ {{ [candidate.draft && 'ร่างข้อมูล', candidate.schedule && 'ตารางที่เปิดอยู่'].filter(Boolean).join('และ') }}</p>
      <div class="mt-3 flex flex-wrap gap-2">
        <button type="button" class="btn" @click="restore">ยืนยันกู้คืน</button>
        <button type="button" class="btn-ghost" @click="candidate = null">ยกเลิก</button>
      </div>
    </div>
  </section>
</template>
