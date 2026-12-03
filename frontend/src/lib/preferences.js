import { computed, ref } from 'vue'

const THEME_KEY = 'app-theme'
const LANG_KEY = 'app-lang'

function readStorage(key) {
  try { return localStorage.getItem(key) } catch { return null }
}

function writeStorage(key, value) {
  try { localStorage.setItem(key, value) } catch { /* ignore */ }
}

function detectInitialTheme() {
  const saved = readStorage(THEME_KEY)
  if (saved === 'light' || saved === 'dark') return saved
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark'
  }
  return 'light'
}

function detectInitialLang() {
  const saved = readStorage(LANG_KEY)
  return saved === 'en' ? 'en' : 'th'
}

export const theme = ref(detectInitialTheme())
export const lang = ref(detectInitialLang())
export const isDark = computed(() => theme.value === 'dark')
export const isEn = computed(() => lang.value === 'en')

export function applyTheme(value = theme.value) {
  if (typeof document === 'undefined') return
  const mode = value === 'dark' ? 'dark' : 'light'
  document.documentElement.dataset.theme = mode
  document.documentElement.classList.toggle('dark', mode === 'dark')
  document.documentElement.style.colorScheme = mode
}

export function applyLang(value = lang.value) {
  if (typeof document === 'undefined') return
  const code = value === 'en' ? 'en' : 'th'
  document.documentElement.lang = code
  document.title = code === 'en' ? 'AI Scheduling System' : 'ระบบจัดตารางเรียนอัตโนมัติ'
}

export function setTheme(next) {
  const mode = next === 'dark' ? 'dark' : 'light'
  theme.value = mode
  writeStorage(THEME_KEY, mode)
  applyTheme(mode)
}

export function toggleTheme() {
  setTheme(theme.value === 'dark' ? 'light' : 'dark')
}

export function setLang(next) {
  const code = next === 'en' ? 'en' : 'th'
  lang.value = code
  writeStorage(LANG_KEY, code)
  applyLang(code)
}

export function toggleLang() {
  setLang(lang.value === 'en' ? 'th' : 'en')
}

export function initPreferences() {
  applyTheme(theme.value)
  applyLang(lang.value)
}

/**
 * ตัวช่วยเลือกข้อความไทย/อังกฤษแบบ reactive (อ่าน lang.value โดยตรง)
 */
export function tr(th, en) {
  return lang.value === 'en' ? en : th
}

const DAY_MAP = {
  Mon: ['จันทร์', 'Mon'],
  Tue: ['อังคาร', 'Tue'],
  Wed: ['พุธ', 'Wed'],
  Thu: ['พฤหัสบดี', 'Thu'],
  Fri: ['ศุกร์', 'Fri'],
}

const DAY_FULL_MAP = {
  Mon: ['วันจันทร์', 'Monday'],
  Tue: ['วันอังคาร', 'Tuesday'],
  Wed: ['วันพุธ', 'Wednesday'],
  Thu: ['วันพฤหัสบดี', 'Thursday'],
  Fri: ['วันศุกร์', 'Friday'],
}

export function dayName(day) {
  const pair = DAY_MAP[day]
  return pair ? (lang.value === 'en' ? pair[1] : pair[0]) : day
}

export function dayFullName(day) {
  const pair = DAY_FULL_MAP[day]
  return pair ? (lang.value === 'en' ? pair[1] : pair[0]) : day
}

const TYPE_LABELS = {
  teacher: ['ครู', 'Teachers'],
  room: ['ห้อง', 'Rooms'],
  student_group: ['กลุ่มเรียน', 'Class Groups'],
  subject: ['รายวิชา', 'Subjects'],
  teach: ['สิทธิ์การสอน', 'Teaching Eligibility'],
  register: ['การลงทะเบียน', 'Registrations'],
  timeslot: ['คาบเรียน', 'Timeslots'],
}

export function typeLabel(type) {
  const pair = TYPE_LABELS[type]
  return pair ? (lang.value === 'en' ? pair[1] : pair[0]) : type
}

const MODE_LABELS = {
  group: ['กลุ่มเรียน', 'Class Group'],
  teacher: ['ครู', 'Teacher'],
  room: ['ห้อง', 'Room'],
}

export function modeLabel(mode) {
  const pair = MODE_LABELS[mode]
  return pair ? (lang.value === 'en' ? pair[1] : pair[0]) : mode
}

export const RULE_INFO = {
  H1: {
    th: 'ครบ theory + practice และไม่เพิ่มวิชานอกทะเบียน',
    en: 'Complete theory + practice periods with no unregistered subjects',
  },
  H2: {
    th: 'ไม่จัดคาบ 5',
    en: 'No lessons scheduled in period 5 (lunch break)',
  },
  H3: {
    th: 'กลุ่มเรียน 1 วิชาต่อคาบ ไม่เกิน 10 คาบต่อวัน',
    en: 'One subject per group per period, max 10 periods/day',
  },
  H4: {
    th: 'ครู 1 กลุ่มต่อคาบ',
    en: 'One group per teacher per period',
  },
  H5: {
    th: 'ห้อง 1 กลุ่มต่อคาบ',
    en: 'One group per room per period (no merged groups)',
  },
  H6: {
    th: 'ครูมีสิทธิ์สอนวิชานั้น',
    en: 'Teacher must be eligible for the subject (teach.csv)',
  },
  H7: {
    th: 'ความจุห้องพอสำหรับกลุ่ม',
    en: 'Room capacity must meet group student count',
  },
  H8: {
    th: 'รหัสทั้งหมดมีอยู่ในข้อมูลต้นทาง',
    en: 'All IDs must exist in source files and valid timeslots',
  },
  A: {
    th: 'ประเภทห้อง',
    en: 'Room Type Match',
    descTh: 'practice = 0 ใช้ห้อง Theory, practice > 0 ใช้ห้อง Lab (ยกเว้น HR01, ACT01)',
    descEn: 'practice = 0 uses Theory room; practice > 0 uses Lab room (except HR01, ACT01)',
    shortTh: 'ประเภทห้อง Theory/Lab',
    shortEn: 'Theory/Lab room type matching',
  },
  B: {
    th: 'ประชุมหัวหน้า',
    en: 'Leader Meeting',
    descTh: 'ครู Leader ห้ามสอนวันอังคาร คาบ 8',
    descEn: 'Teachers with role = Leader cannot teach on Tuesday period 8',
    shortTh: 'ครู Leader ไม่สอนวันอังคาร คาบ 8',
    shortEn: 'Leader teachers blocked on Tue period 8',
  },
  C: {
    th: 'โฮมรูม',
    en: 'Homeroom',
    descTh: 'HR01 1 คาบต่อกลุ่ม สอนโดยครูที่ปรึกษาของกลุ่ม',
    descEn: 'HR01 (1 period/group) must be taught by the group advisor',
    shortTh: 'HR01 สอนโดยครูที่ปรึกษา',
    shortEn: 'HR01 taught by group advisor',
  },
  D: {
    th: 'กิจกรรม',
    en: 'Activity Lock',
    descTh: 'ACT01 2 คาบ วันพุธ คาบ 8–9 ติดกัน ครูและห้องเดิม',
    descEn: 'ACT01 (2 periods/group) locked to Wed periods 8–9, same teacher & room',
    shortTh: 'ACT01 วันพุธ คาบ 8–9 ครูและห้องเดิม',
    shortEn: 'ACT01 locked to Wed periods 8–9 (same teacher & room)',
  },
  E: {
    th: 'ปฏิบัติต่อเนื่อง',
    en: 'Consecutive Practice',
    descTh: 'วิชาที่มีปฏิบัติ (ยกเว้น ACT01) จัด theory + practice ติดกัน ไม่ข้ามพัก ครูและห้องเดิม',
    descEn: 'Subjects with practice > 0 (except ACT01) scheduled in one contiguous block, no lunch crossing, same teacher & room',
    shortTh: 'วิชาปฏิบัติเป็นบล็อกเดียว ติดกัน ไม่ข้ามพัก',
    shortEn: 'Practical subjects in one contiguous block without crossing lunch',
  },
}

export function ruleTitle(code, fallback = '') {
  const info = RULE_INFO[code]
  if (!info) return fallback || code
  if (lang.value === 'en') return info.shortEn ?? info.en
  return info.shortTh ?? info.th
}

export function ruleHeading(code) {
  const info = RULE_INFO[code]
  if (!info) return code
  return lang.value === 'en' ? info.en : info.th
}

export function ruleDesc(code) {
  const info = RULE_INFO[code]
  if (!info) return ''
  return lang.value === 'en' ? (info.descEn ?? info.en) : (info.descTh ?? info.th)
}

initPreferences()
