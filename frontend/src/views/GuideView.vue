<script setup>
import { computed } from 'vue'
import { ArrowRight } from 'lucide-vue-next'
import WorkflowHeader from '../components/WorkflowHeader.vue'
import { tr } from '../lib/preferences'
import { TYPES } from '../lib/schema'

const steps = computed(() => [
  {
    path: '/upload',
    title: tr('นำเข้าไฟล์ CSV', 'Import CSV files'),
    body: tr('เลือกไฟล์ทั้ง 7 รายการด้านล่างในหน้านำเข้าข้อมูล เมื่อนำเข้าแล้ว สามารถดาวน์โหลดข้อมูล CSV จากการ์ดของไฟล์นั้นได้', 'Select the seven files listed below on the Upload page. After importing a file, use its download button to save the current CSV data.'),
  },
  {
    path: '/validate',
    title: tr('ตรวจและแก้ข้อมูล', 'Check and correct data'),
    body: tr('ดู “รายการที่พบ” แล้วกด “แก้เอง” เพื่อไปยังช่องที่มีปัญหา หากมีปุ่ม “ให้ระบบแก้” ให้อ่านค่าที่เสนอแล้วกดยืนยัน เมื่อข้อมูลผ่านแล้ว ตั้งชื่อและกด “บันทึกชุดใหม่” เพื่อเปิดใช้อีกครั้ง', 'Review the issues and choose manual editing to jump to a cell. When an automatic correction is available, review it before confirming. Once validation passes, name and save the dataset to reuse it.'),
  },
  {
    path: '/generate',
    title: tr('เลือกเงื่อนไขและเริ่มจัดตาราง', 'Choose rules and generate'),
    body: tr('ติ๊กเงื่อนไขพิเศษ 2 ข้อตามที่จับสลาก แล้วกด “เริ่มจัดตาราง” ดูสถานะรอคิวและกำลังคำนวณในการ์ดการประมวลผล เมื่อสำเร็จให้กด “ดูตารางเรียน”', 'Select the two assigned rules and start generation. The processing panel shows when the job is queued or running. Open the timetable when the job succeeds.'),
  },
  {
    path: '/timetable',
    title: tr('ดู ย้าย และบันทึกคาบเรียน', 'View, edit and save a timetable'),
    body: tr('เลือกมุมมองกลุ่มเรียน ครู หรือห้อง แล้วแตะคาบเพื่อดูรายละเอียด หากต้องการย้าย ให้เปิด “โหมดย้ายคาบ” เลือกคาบแล้วแตะช่องสีเขียว ช่องสีแดงบอกสาเหตุที่วางไม่ได้ เมื่อต้องการเก็บตารางไว้ ให้ตั้งชื่อแล้วกด “บันทึกตารางนี้”', 'Choose a group, teacher or room and select a lesson for details. To move a lesson, enable move mode, select the lesson and choose a green slot. Red slots explain conflicts. Enter a name and save the timetable to reopen it later.'),
  },
  {
    path: '/export',
    title: tr('ตรวจผลและส่งออก', 'Review and export'),
    body: tr('เมื่อผลตรวจขึ้นว่า “พร้อมส่งออก” เลือก output.csv สำหรับส่งผลจัดตาราง หรือเลือก Excel และ Word เพื่อแก้ไขเอกสารต่อ สำหรับ PDF ให้เลือกกลุ่มเรียน ครู หรือห้อง แล้วกด “ดาวน์โหลด PDF” เพื่อบันทึกไฟล์ลงเครื่องโดยตรง', 'When validation shows the timetable is ready, choose output.csv for submission, or Excel or Word for an editable document. For PDF, select groups, teachers or rooms and click Download PDF to save the file directly.'),
  },
])
</script>

<template>
  <div class="workspace">
    <WorkflowHeader :title="tr('คู่มือการใช้งาน', 'User guide')" :description="tr('เลือกขั้นตอนเพื่อเปิดหน้าที่ต้องการใช้งาน', 'Choose a step to open its workspace.')" />
    <ol class="mt-4 grid gap-3">
      <li v-for="(step, index) in steps" :key="step.path" class="card">
        <h2 class="text-lg font-bold">
          <RouterLink :to="step.path" class="inline-flex items-center gap-2 text-primary-800 hover:underline">
            {{ index + 1 }}. {{ step.title }} <ArrowRight class="size-4" aria-hidden="true" />
          </RouterLink>
        </h2>
        <p class="mt-2 max-w-4xl leading-relaxed">{{ step.body }}</p>
        <ul v-if="step.path === '/upload'" class="mt-3 flex flex-wrap gap-2" :aria-label="tr('ไฟล์ที่ต้องนำเข้า', 'Required files')">
          <li v-for="type in TYPES" :key="type.file" class="rounded-lg border border-slate-300 px-2 py-1 font-mono text-sm">{{ type.file }}</li>
        </ul>
      </li>
    </ol>
  </div>
</template>
