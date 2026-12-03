export const MANDATORY_RULES = [
  {
    id: 'hard.complete_workload',
    code: 'H1',
    nameTh: 'จัดคาบครบตามการลงทะเบียน',
    nameEn: 'Complete registered workload',
    description:
      'จัดทุกคู่ group_id–subject_id ที่ลงทะเบียนให้ครบ theory + practice คาบต่อสัปดาห์ ไม่เพิ่มวิชาที่ไม่ได้ลงทะเบียน',
    mandatory: true,
    supported: true,
  },
  {
    id: 'hard.no_lunch_period',
    code: 'H2',
    nameTh: 'ห้ามจัดคาบพักกลางวัน (คาบ 5)',
    nameEn: 'Exclude lunch period (period 5)',
    description: 'ห้ามจัดคาบที่ 5 ของทุกวัน (พัก 12.00–13.00 น.)',
    mandatory: true,
    supported: true,
  },
  {
    id: 'hard.no_group_overlap',
    code: 'H3',
    nameTh: 'กลุ่มเรียนไม่ซ้อนทับและไม่เกิน 10 คาบต่อวัน',
    nameEn: 'No group overlap & max 10 periods/day',
    description: 'กลุ่มเรียนหนึ่งกลุ่มเรียนได้เพียงหนึ่งวิชาต่อคาบ และไม่เกิน 10 คาบต่อวัน',
    mandatory: true,
    supported: true,
  },
  {
    id: 'hard.no_teacher_overlap',
    code: 'H4',
    nameTh: 'ครูไม่สอนซ้อนทับ',
    nameEn: 'No teacher overlap',
    description: 'ครูหนึ่งคนสอนได้เพียงหนึ่งกลุ่มต่อคาบ',
    mandatory: true,
    supported: true,
  },
  {
    id: 'hard.no_room_overlap',
    code: 'H5',
    nameTh: 'ห้องไม่ซ้อนทับและไม่รวมกลุ่มเรียน',
    nameEn: 'No room overlap & no merged groups',
    description: 'ห้องหนึ่งห้องใช้ได้เพียงหนึ่งกลุ่มต่อคาบ ไม่อนุญาตให้รวมกลุ่มเรียน',
    mandatory: true,
    supported: true,
  },
  {
    id: 'hard.eligible_teacher',
    code: 'H6',
    nameTh: 'ครูมีสิทธิ์สอนตาม teach.csv',
    nameEn: 'Eligible teacher only',
    description: 'ครูต้องมีสิทธิ์สอนวิชานั้นตาม teach.csv',
    mandatory: true,
    supported: true,
  },
  {
    id: 'hard.room_capacity',
    code: 'H7',
    nameTh: 'ความจุห้องเพียงพอต่อจำนวนผู้เรียน',
    nameEn: 'Room capacity >= student_count',
    description: 'ห้องต้องมี capacity ไม่น้อยกว่า student_count ของกลุ่ม',
    mandatory: true,
    supported: true,
  },
  {
    id: 'hard.valid_references',
    code: 'H8',
    nameTh: 'รหัสทั้งหมดตรงกับข้อมูลต้นทาง',
    nameEn: 'Valid IDs & timeslots',
    description: 'รหัสทั้งหมดต้องมีอยู่ในไฟล์ต้นทางและใช้ช่วงเวลาที่กำหนดเท่านั้น',
    mandatory: true,
    supported: true,
  },
]

export const OPTIONAL_RULES = [
  {
    id: 'room.type_match',
    code: 'A',
    nameTh: 'ประเภทห้องเรียน (Theory / Lab)',
    nameEn: 'Room type match (Condition A)',
    description:
      'วิชาที่ practice = 0 ใช้ห้อง Theory; วิชาที่ practice > 0 ใช้ห้อง Lab ทุกคาบ ยกเว้น HR01 และ ACT01 ใช้ห้องใดก็ได้ที่ความจุเพียงพอ',
    mandatory: false,
    supported: true,
    defaultEnabled: false,
  },
  {
    id: 'teacher.leader_meeting',
    code: 'B',
    nameTh: 'ประชุมหัวหน้า (อังคาร คาบ 8)',
    nameEn: 'Leader meeting Tue P8 (Condition B)',
    description: 'ครู role = Leader ห้ามสอนวันอังคาร คาบ 8 (15.00–16.00 น.)',
    mandatory: false,
    supported: true,
    defaultEnabled: false,
  },
  {
    id: 'class.homeroom',
    code: 'C',
    nameTh: 'โฮมรูมโดยครูที่ปรึกษา (HR01)',
    nameEn: 'Homeroom by advisor (Condition C)',
    description: 'HR01 จำนวน 1 คาบต่อกลุ่ม ต้องสอนโดยครู advisor ของกลุ่มนั้น',
    mandatory: false,
    supported: true,
    defaultEnabled: false,
  },
  {
    id: 'time.activity_lock',
    code: 'D',
    nameTh: 'กิจกรรมวันพุธ คาบ 8–9 ต่อเนื่อง (ACT01)',
    nameEn: 'Activity lock Wed P8-P9 (Condition D)',
    description: 'ACT01 จำนวน 2 คาบต่อกลุ่ม ต้องอยู่วันพุธ คาบ 8–9 ต่อเนื่อง ครูและห้องเดิม',
    mandatory: false,
    supported: true,
    defaultEnabled: false,
  },
  {
    id: 'block.consecutive_practice',
    code: 'E',
    nameTh: 'ปฏิบัติต่อเนื่องเป็นบล็อกเดียว',
    nameEn: 'Consecutive practice block (Condition E)',
    description:
      'ทุกวิชาที่ practice > 0 ยกเว้น ACT01 ต้องจัด theory + practice เป็นบล็อกเดียวในวันเดียว คาบติดกัน ไม่ข้ามคาบพัก และใช้ครูและห้องเดิม',
    mandatory: false,
    supported: true,
    defaultEnabled: false,
  },
]

const CODE_TO_ID = new Map(OPTIONAL_RULES.map((r) => [r.code.toUpperCase(), r.id]))
const VALID_OPTIONAL_IDS = new Set(OPTIONAL_RULES.map((r) => r.id))

/**
 * Normalize an incoming rules payload (map of { ruleIdOrCode: boolean } or array of IDs/codes)
 * into both a canonical HTTP map and an RTDB-safe enabledRuleIds list.
 */
export function normalizeRulesInput(input) {
  const map = {}
  for (const rule of OPTIONAL_RULES) {
    map[rule.id] = Boolean(rule.defaultEnabled)
  }

  const unknown = []

  if (Array.isArray(input)) {
    for (const rawKey of input) {
      const key = String(rawKey || '').trim()
      const resolved = VALID_OPTIONAL_IDS.has(key) ? key : CODE_TO_ID.get(key.toUpperCase())
      if (resolved) {
        map[resolved] = true
      } else if (key) {
        unknown.push(key)
      }
    }
  } else if (input && typeof input === 'object') {
    for (const [rawKey, rawVal] of Object.entries(input)) {
      const key = String(rawKey || '').trim()
      const resolved = VALID_OPTIONAL_IDS.has(key) ? key : CODE_TO_ID.get(key.toUpperCase())
      if (resolved) {
        map[resolved] = Boolean(rawVal)
      } else if (key) {
        unknown.push(key)
      }
    }
  }

  const enabledRuleIds = OPTIONAL_RULES.filter((r) => map[r.id]).map((r) => r.id)
  const enabledCodes = OPTIONAL_RULES.filter((r) => map[r.id]).map((r) => r.code)

  return {
    rulesMap: map,
    enabledRuleIds,
    enabledCodes,
    unknown,
  }
}

export function ruleIdsToMap(enabledRuleIds = []) {
  const set = new Set(Array.isArray(enabledRuleIds) ? enabledRuleIds : [])
  const map = {}
  for (const rule of OPTIONAL_RULES) {
    map[rule.id] = set.has(rule.id)
  }
  return map
}
