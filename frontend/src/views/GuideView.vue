<script setup>
import { computed } from 'vue'
import { ArrowRight, BookOpen, CalendarDays, Cpu, Download, FileText, ShieldCheck, UploadCloud } from 'lucide-vue-next'
import { tr, typeLabel } from '../lib/preferences'
import { TYPES } from '../lib/schema'

const steps = computed(() => [
  {
    path: '/upload',
    title: tr('นำเข้าไฟล์ CSV', 'Import CSV files'),
    icon: UploadCloud,
    action: tr('ไปหน้านำเข้าข้อมูล', 'Open Upload'),
    description: tr('เตรียมข้อมูลต้นทางให้ครบทั้ง 7 ประเภท', 'Prepare all seven input files.'),
    instructions: [
      tr('เลือกหรือลากไฟล์ CSV ลงในหน้านำเข้าข้อมูล', 'Select or drop your CSV files on the Upload page.'),
      tr('ตรวจสอบว่าไฟล์เข้าครบทั้ง 7 ประเภท', 'Check that all seven file types are present.'),
      tr('ดาวน์โหลดข้อมูล CSV จากการ์ดของไฟล์ได้หลังนำเข้า', 'Download the current CSV from its card after importing.'),
    ],
  },
  {
    path: '/validate',
    title: tr('ตรวจและแก้ข้อมูล', 'Check and correct data'),
    icon: ShieldCheck,
    action: tr('ไปหน้าตรวจสอบ', 'Open Validate'),
    description: tr('แก้ไขข้อมูลให้พร้อมก่อนเริ่มคำนวณ', 'Resolve issues before generating a timetable.'),
    instructions: [
      tr('ดูรายการที่พบ แล้วกด “แก้เอง” เพื่อไปยังช่องที่มีปัญหา', 'Review the issues and choose manual editing to jump to the affected cell.'),
      tr('หากมีปุ่ม “ให้ระบบแก้” ให้อ่านค่าที่เสนอแล้วกดยืนยัน', 'Review any suggested automatic correction before confirming.'),
      tr('เมื่อข้อมูลผ่านแล้ว ตั้งชื่อและกด “บันทึกชุดใหม่” เพื่อใช้ซ้ำ', 'Once validation passes, name and save the dataset for reuse.'),
    ],
  },
  {
    path: '/generate',
    title: tr('เลือกเงื่อนไขและเริ่มจัดตาราง', 'Choose rules and generate'),
    icon: Cpu,
    action: tr('ไปหน้าจัดตาราง', 'Open Generate'),
    description: tr('กำหนดเงื่อนไขให้ระบบค้นหาตารางที่เหมาะสม', 'Choose rules and let the solver find a timetable.'),
    instructions: [
      tr('เลือกเงื่อนไขพิเศษ 2 ข้อตามที่จับสลาก', 'Select the two assigned rules.'),
      tr('กด “เริ่มจัดตาราง” และติดตามสถานะการประมวลผล', 'Start generation and follow the processing status.'),
      tr('เมื่อสำเร็จ ให้กด “ดูตารางเรียน”', 'Open the timetable when the job succeeds.'),
    ],
  },
  {
    path: '/timetable',
    title: tr('ดู ย้าย และบันทึกคาบเรียน', 'View, edit and save a timetable'),
    icon: CalendarDays,
    action: tr('ไปหน้าตารางเรียน', 'Open Timetable'),
    description: tr('ดูผลลัพธ์และปรับตำแหน่งคาบเรียน', 'Explore the result and adjust lesson placement.'),
    instructions: [
      tr('เลือกกลุ่มเรียน ครู หรือห้อง แล้วแตะคาบเพื่อดูรายละเอียด', 'Choose a group, teacher or room, then select a lesson for details.'),
      tr('เปิด “โหมดย้ายคาบ” เลือกคาบและช่องสีเขียว ช่องสีแดงจะแจ้งสาเหตุที่วางไม่ได้', 'In move mode, select a lesson and a green slot. Red slots explain conflicts.'),
      tr('ตั้งชื่อและกด “บันทึกตารางนี้” เพื่อเปิดใช้อีกครั้ง', 'Name and save the timetable to reopen it later.'),
    ],
  },
  {
    path: '/export',
    title: tr('ตรวจผลและส่งออก', 'Review and export'),
    icon: Download,
    action: tr('ไปหน้าส่งออก', 'Open Export'),
    description: tr('ตรวจผลและดาวน์โหลดไฟล์ที่ต้องการ', 'Review validation and download your files.'),
    instructions: [
      tr('ตรวจให้แน่ใจว่าผลขึ้นว่า “พร้อมส่งออก”', 'Make sure validation shows the timetable is ready.'),
      tr('เลือก output.csv สำหรับส่งผล หรือ Excel และ Word สำหรับแก้ไขต่อ', 'Choose output.csv for submission, or Excel and Word for editing.'),
      tr('สำหรับ PDF เลือกกลุ่มเรียน ครู หรือห้อง แล้วกดดาวน์โหลด PDF', 'For PDF, select groups, teachers or rooms and click Download PDF.'),
    ],
  },
])
</script>

<template>
  <div class="workspace">
    <header class="guide-hero relative overflow-hidden rounded-2xl p-6 sm:p-8">
      <BookOpen class="pointer-events-none absolute -right-6 -bottom-12 size-56 rotate-[-12deg] text-white/10 sm:size-72" aria-hidden="true" />
      <div class="relative">
        <p class="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-emerald-100"><BookOpen class="size-4" aria-hidden="true" /> {{ tr('เริ่มต้นใช้งาน', 'Getting started') }}</p>
        <h1 class="mt-4 text-2xl font-bold !text-white sm:text-3xl">{{ tr('คู่มือการใช้งาน', 'User guide') }}</h1>
        <p class="mt-2 max-w-2xl text-sm text-emerald-100 sm:text-base">{{ tr('จัดตารางเรียนและตารางสอนอัตโนมัติใน 5 ขั้นตอน ตั้งแต่เตรียมข้อมูลจนถึงส่งออกผลลัพธ์', 'Create a timetable in five steps, from preparing input data to exporting the result.') }}</p>
        <RouterLink to="/upload" class="guide-start mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold">{{ tr('เริ่มใช้งาน', 'Get started') }} <ArrowRight class="size-4" aria-hidden="true" /></RouterLink>
      </div>
    </header>
    <div class="mt-6 mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-lg font-bold">{{ tr('ขั้นตอนการใช้งาน', 'How it works') }}</h2>
      <span class="text-xs font-medium text-slate-500">{{ tr('5 ขั้นตอน · เลือกเพื่อเปิดหน้าใช้งาน', '5 steps · Open any workspace') }}</span>
    </div>
    <ol class="grid gap-4 lg:grid-cols-2">
      <li v-for="(step, index) in steps" :key="step.path" class="card flex min-w-0 flex-col" :class="{ 'lg:col-span-2': index === 0 }">
        <div class="flex items-center gap-3">
          <span class="icon-tile !size-12"><component :is="step.icon" class="size-6" aria-hidden="true" /></span>
          <div class="min-w-0 flex-1">
            <p class="section-label">{{ tr('ขั้นตอน', 'Step') }} {{ String(index + 1).padStart(2, '0') }}</p>
            <h3 class="mt-0.5 text-lg font-bold">{{ step.title }}</h3>
          </div>
        </div>
        <p class="mt-3 text-sm text-slate-600">{{ step.description }}</p>
        <div class="mt-4 flex-1" :class="{ 'grid gap-5 xl:grid-cols-[1fr_1.2fr]': index === 0 }">
          <ol class="space-y-2.5">
            <li v-for="(instruction, n) in step.instructions" :key="n" class="flex items-start gap-2.5 text-sm leading-relaxed">
              <span class="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-primary-50 text-xs font-bold text-primary-700">{{ n + 1 }}</span>
              <span>{{ instruction }}</span>
            </li>
          </ol>
          <div v-if="index === 0" class="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 xl:mt-0 sm:p-4">
            <p class="mb-3 text-sm font-bold text-primary-900">{{ tr('ไฟล์ที่ต้องเตรียม (7 ไฟล์)', 'Required files (7)') }}</p>
            <ul class="grid gap-2 sm:grid-cols-2" :aria-label="tr('ไฟล์ที่ต้องนำเข้า', 'Required files')">
              <li v-for="(type, key) in TYPES" :key="type.file" class="flex min-w-0 items-center gap-2 rounded-lg border border-slate-200 bg-white p-2">
                <FileText class="size-4 shrink-0 text-primary-700" aria-hidden="true" />
                <div class="min-w-0"><p class="break-all font-mono text-xs font-semibold">{{ type.file }}</p><p class="text-[11px] text-slate-500">{{ typeLabel(key) }}</p></div>
              </li>
            </ul>
          </div>
        </div>
        <div class="mt-5 border-t border-slate-200 pt-4">
          <RouterLink :to="step.path" class="btn-ghost w-full justify-between sm:w-auto">{{ step.action }} <ArrowRight class="size-4" aria-hidden="true" /></RouterLink>
        </div>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.guide-hero { background: linear-gradient(115deg, #064e3b, #065f46 55%, #0f766e); }
.guide-start { color: #064e3b; background: #fff; transition: background .18s; }
.guide-start:hover { background: #d1fae5; }
</style>
