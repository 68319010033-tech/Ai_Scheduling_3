// โครงสร้างไฟล์ CSV 7 ไฟล์ตามโจทย์ AI60-03
export const TYPES = {
  teacher: { label: 'ครู', file: 'teacher.csv', columns: ['teacher_id', 'teacher_name', 'role'] },
  room: { label: 'ห้อง', file: 'room.csv', columns: ['room_id', 'room_name', 'room_type', 'capacity'] },
  student_group: { label: 'กลุ่มเรียน', file: 'student_group.csv', columns: ['group_id', 'group_name', 'student_count', 'advisor'] },
  subject: { label: 'รายวิชา', file: 'subject.csv', columns: ['subject_id', 'subject_name', 'theory', 'practice', 'credit'] },
  teach: { label: 'สิทธิ์การสอน', file: 'teach.csv', columns: ['teacher_id', 'subject_id'] },
  register: { label: 'การลงทะเบียน', file: 'register.csv', columns: ['group_id', 'subject_id'] },
  timeslot: { label: 'คาบเรียน', file: 'timeslot.csv', columns: ['timeslot_id', 'day', 'period', 'start', 'end'] },
}

export const TYPE_KEYS = Object.keys(TYPES)

// ตรวจชนิดไฟล์จากหัวตาราง (ไม่พึ่งชื่อไฟล์)
export function detectType(headers) {
  const set = new Set(headers)
  const exact = TYPE_KEYS.find((k) => TYPES[k].columns.length === set.size && TYPES[k].columns.every((c) => set.has(c)))
  if (exact) return exact
  // กรณีหัวตารางมีคอลัมน์เกิน เลือกชนิดที่ครบและมีคอลัมน์มากที่สุด
  const hits = TYPE_KEYS.filter((k) => TYPES[k].columns.every((c) => set.has(c)))
  hits.sort((a, b) => TYPES[b].columns.length - TYPES[a].columns.length)
  return hits[0] ?? null
}
