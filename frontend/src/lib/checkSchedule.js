// ตรวจ output.csv ตามข้อกำหนด H1–H8 และเงื่อนไขพิเศษ A–E ที่เลือก
export const COLS = ['group_id', 'timeslot_id', 'subject_id', 'teacher_id', 'room_id']

export const RULES = [
  ['H1', 'ครบ theory + practice และไม่เพิ่มวิชานอกทะเบียน'],
  ['H2', 'ไม่จัดคาบ 5'],
  ['H3', 'กลุ่มเรียน 1 วิชาต่อคาบ ไม่เกิน 10 คาบต่อวัน'],
  ['H4', 'ครู 1 กลุ่มต่อคาบ'],
  ['H5', 'ห้อง 1 กลุ่มต่อคาบ'],
  ['H6', 'ครูมีสิทธิ์สอนวิชานั้น'],
  ['H7', 'ความจุห้องพอสำหรับกลุ่ม'],
  ['H8', 'รหัสทั้งหมดมีอยู่ในข้อมูลต้นทาง'],
  ['A', 'ประเภทห้อง Theory/Lab'],
  ['B', 'ครู Leader ไม่สอนวันอังคาร คาบ 8'],
  ['C', 'HR01 สอนโดยครูที่ปรึกษา'],
  ['D', 'ACT01 วันพุธ คาบ 8–9 ครูและห้องเดิม'],
  ['E', 'วิชาปฏิบัติเป็นบล็อกเดียว ติดกัน ไม่ข้ามพัก'],
]

export function checkSchedule(rows, T, on = {}) {
  const bad = {}
  const add = (id, msg) => (bad[id] ??= []).push(msg)
  const S = Object.fromEntries(T.subject.map((s) => [s.subject_id, { th: +s.theory, pr: +s.practice }]))
  const slot = Object.fromEntries(T.timeslot.map((s) => [s.timeslot_id, { day: s.day, p: +s.period }]))
  const role = Object.fromEntries(T.teacher.map((t) => [t.teacher_id, t.role]))
  const room = Object.fromEntries(T.room.map((r) => [r.room_id, { type: r.room_type, cap: +r.capacity }]))
  const grp = Object.fromEntries(T.student_group.map((g) => [g.group_id, { n: +g.student_count, adv: g.advisor }]))
  const can = new Set(T.teach.map((t) => `${t.teacher_id}|${t.subject_id}`))
  const reg = new Set(T.register.map((r) => `${r.group_id}|${r.subject_id}`))

  const gSlot = new Map(), tSlot = new Map(), rSlot = new Map(), perDay = new Map(), blocks = new Map()

  rows.forEach((r, i) => {
    const at = `แถว ${i + 1}`
    const s = slot[r.timeslot_id]
    let ok = true
    if (!grp[r.group_id]) { add('H8', `${at}: group_id ${r.group_id} ไม่มีในข้อมูล`); ok = false }
    if (!s) { add('H8', `${at}: timeslot_id ${r.timeslot_id} ไม่มีในข้อมูล`); ok = false }
    if (!S[r.subject_id]) { add('H8', `${at}: subject_id ${r.subject_id} ไม่มีในข้อมูล`); ok = false }
    if (!role[r.teacher_id]) { add('H8', `${at}: teacher_id ${r.teacher_id} ไม่มีในข้อมูล`); ok = false }
    if (!room[r.room_id]) { add('H8', `${at}: room_id ${r.room_id} ไม่มีในข้อมูล`); ok = false }
    if (!ok) return

    if (s.p === 5) add('H2', `${at}: ${r.group_id} อยู่คาบ 5 (${s.day})`)

    const gk = `${r.group_id}|${r.timeslot_id}`
    if (gSlot.has(gk)) add('H3', `${at}: ${r.group_id} มีมากกว่า 1 วิชาในคาบเดียว (timeslot ${r.timeslot_id})`)
    gSlot.set(gk, true)
    const dk = `${r.group_id}|${s.day}`
    perDay.set(dk, (perDay.get(dk) ?? 0) + 1)

    const tk = `${r.teacher_id}|${r.timeslot_id}`
    if (tSlot.has(tk) && tSlot.get(tk) !== r.group_id) add('H4', `${at}: ครู ${r.teacher_id} สอน ${tSlot.get(tk)} และ ${r.group_id} พร้อมกัน (timeslot ${r.timeslot_id})`)
    tSlot.set(tk, r.group_id)

    const rk = `${r.room_id}|${r.timeslot_id}`
    if (rSlot.has(rk)) add('H5', `${at}: ห้อง ${r.room_id} ถูกใช้ซ้ำ (timeslot ${r.timeslot_id})`)
    rSlot.set(rk, r.group_id)

    if (!can.has(`${r.teacher_id}|${r.subject_id}`)) add('H6', `${at}: ครู ${r.teacher_id} ไม่มีสิทธิ์สอน ${r.subject_id}`)
    if (!reg.has(`${r.group_id}|${r.subject_id}`)) add('H1', `${at}: ${r.group_id} ไม่ได้ลงทะเบียน ${r.subject_id}`)
    if (room[r.room_id].cap < grp[r.group_id].n) add('H7', `${at}: ห้อง ${r.room_id} จุ ${room[r.room_id].cap} < ${grp[r.group_id].n} คน (${r.group_id})`)

    const bk = `${r.group_id}|${r.subject_id}`
    if (!blocks.has(bk)) blocks.set(bk, [])
    blocks.get(bk).push({ ...s, teacher: r.teacher_id, room: r.room_id })

    const sub = S[r.subject_id]
    if (on.A && r.subject_id !== 'HR01' && r.subject_id !== 'ACT01') {
      const need = sub.pr > 0 ? 'Lab' : 'Theory'
      if (room[r.room_id].type !== need) add('A', `${at}: ${r.subject_id} ต้องใช้ห้อง ${need} แต่ใช้ ${r.room_id} (${room[r.room_id].type})`)
    }
    if (on.B && role[r.teacher_id] === 'Leader' && s.day === 'Tue' && s.p === 8) add('B', `${at}: ครู Leader ${r.teacher_id} สอนวันอังคาร คาบ 8`)
    if (on.C && r.subject_id === 'HR01' && r.teacher_id !== grp[r.group_id].adv) add('C', `${at}: HR01 ของ ${r.group_id} ต้องสอนโดย ${grp[r.group_id].adv} แต่เป็น ${r.teacher_id}`)
  })

  for (const [k, n] of perDay) if (n > 10) add('H3', `${k.replace('|', ' วัน ')} มี ${n} คาบ (เกิน 10)`)

  // H1: จำนวนคาบของทุกคู่ที่ลงทะเบียน
  for (const k of reg) {
    const [g, s] = k.split('|')
    if (!S[s]) continue
    const need = S[s].th + S[s].pr
    const have = blocks.get(k)?.length ?? 0
    if (have !== need) add('H1', `${g} ${s}: จัด ${have} คาบ ต้องการ ${need}`)
  }

  // D และ E ตรวจระดับบล็อก
  for (const [k, b] of blocks) {
    const [g, s] = k.split('|')
    const sameTR = b.every((x) => x.teacher === b[0].teacher && x.room === b[0].room)
    const sameDay = b.every((x) => x.day === b[0].day)
    const ps = b.map((x) => x.p).sort((x, y) => x - y)
    const consecutive = ps.every((p, i) => i === 0 || p === ps[i - 1] + 1)
    if (on.D && s === 'ACT01') {
      if (!(sameDay && b[0].day === 'Wed' && ps.join() === '8,9' && sameTR)) add('D', `${g} ACT01: ต้องวันพุธ คาบ 8–9 ครูและห้องเดิม (ตอนนี้ ${b[0].day} คาบ ${ps.join(',')})`)
    }
    if (on.E && s !== 'ACT01' && S[s]?.pr > 0) {
      const crossLunch = ps[0] < 5 && ps[ps.length - 1] > 5
      if (!sameDay || !consecutive || crossLunch || !sameTR) add('E', `${g} ${s}: ต้องเป็นบล็อกเดียว ติดกัน ไม่ข้ามพัก ครูและห้องเดิม`)
    }
  }

  return RULES.map(([id, title]) => {
    const optional = 'ABCDE'.includes(id)
    const list = bad[id] ?? []
    return { id, title, state: optional && !on[id] ? 'off' : list.length ? 'fail' : 'pass', count: list.length, examples: list.slice(0, 5) }
  })
}