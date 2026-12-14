import json
import math
import random
import sys
import threading
import time
from collections import defaultdict
from ortools.sat.python import cp_model


DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']

RULE_LABELS = {
    'A': 'เงื่อนไข A (ประเภทห้อง Theory/Lab)',
    'B': 'เงื่อนไข B (ประชุมหัวหน้า อังคาร คาบ 8)',
    'C': 'เงื่อนไข C (โฮมรูม HR01 โดยครูที่ปรึกษา)',
    'D': 'เงื่อนไข D (กิจกรรม ACT01 พุธ คาบ 8–9)',
    'E': 'เงื่อนไข E (ปฏิบัติต่อเนื่องเป็นบล็อกเดียว)',
}


class BoundedPolishCallback(cp_model.CpSolverSolutionCallback):
    """Allow brief soft-objective optimization polish after the first feasible solution without stalling."""

    def __init__(self, polish_seconds=0.35):
        super().__init__()
        self._polish_seconds = polish_seconds
        self._first_solution_time = None
        self._timer = None
        self.solution_count = 0

    def on_solution_callback(self):
        self.solution_count += 1
        now = time.perf_counter()
        if self._first_solution_time is None:
            self._first_solution_time = now
            if self._polish_seconds > 0:
                self._timer = threading.Timer(self._polish_seconds, self.StopSearch)
                self._timer.daemon = True
                self._timer.start()
        elif (now - self._first_solution_time) >= self._polish_seconds:
            self.StopSearch()

    def close(self):
        if self._timer is not None:
            self._timer.cancel()
            self._timer = None


def parse_int(val, default=0):
    try:
        return int(str(val).strip())
    except Exception:
        return default


def make_diag(code, problem, where, how_to_fix):
    return {
        'code': code,
        'message': problem,
        'problem': problem,
        'where': where,
        'howToFix': how_to_fix,
        'fix': how_to_fix,
    }


def build_timeline(timeslot_rows):
    """Map (day, period) onto an integer timeline where consecutive periods on the same day are adjacent."""
    days_present = []
    seen_days = set()
    for row in timeslot_rows:
        d = str(row.get('day', '')).strip()
        if d and d not in seen_days:
            seen_days.add(d)
            days_present.append(d)

    days_sorted = sorted(
        days_present,
        key=lambda d: (DAY_ORDER.index(d) if d in DAY_ORDER else 999, d),
    )
    day_to_idx = {d: i for i, d in enumerate(days_sorted)}

    max_period = max((parse_int(r.get('period'), 0) for r in timeslot_rows), default=10)
    stride = max_period + 3

    slot_by_pos = {}
    pos_by_day_period = {}
    slot_meta = {}

    for row in timeslot_rows:
        tid = str(row.get('timeslot_id', '')).strip()
        day = str(row.get('day', '')).strip()
        period = parse_int(row.get('period'), 0)
        if not tid or day not in day_to_idx or period <= 0:
            continue
        pos = day_to_idx[day] * stride + (period - 1)
        meta = {
            'timeslot_id': tid,
            'day': day,
            'day_idx': day_to_idx[day],
            'period': period,
            'start': str(row.get('start', '')).strip(),
            'end': str(row.get('end', '')).strip(),
            'pos': pos,
        }
        slot_by_pos[pos] = meta
        pos_by_day_period[(day, period)] = pos
        slot_meta[tid] = meta

    return {
        'days': days_sorted,
        'day_to_idx': day_to_idx,
        'max_period': max_period,
        'stride': stride,
        'slot_by_pos': slot_by_pos,
        'pos_by_day_period': pos_by_day_period,
        'slot_meta': slot_meta,
    }


def _compute_contiguous_segments(timeline, max_period_cap=None):
    """Return lengths of contiguous non-lunch period runs per day (e.g. [4, 7, 4, 7, ...])."""
    slot_by_pos = timeline['slot_by_pos']
    segments = []
    for day in timeline['days']:
        periods = sorted(
            m['period']
            for m in slot_by_pos.values()
            if m['day'] == day
            and m['period'] != 5
            and (max_period_cap is None or m['period'] <= max_period_cap)
        )
        run = 0
        prev = None
        for p in periods:
            if prev is not None and p == prev + 1:
                run += 1
            else:
                if run > 0:
                    segments.append(run)
                run = 1
            prev = p
        if run > 0:
            segments.append(run)
    return segments


def _split_non_mandatory_lengths(subj, max_chunk=4):
    """Split long (>4) non-mandatory subjects into compact sub-blocks that fit both morning and afternoon."""
    total = subj['total']
    if total <= max_chunk:
        return [total]
    th = subj['theory']
    pr = subj['practice']
    if th > 0 and pr > 0 and th <= max_chunk and pr <= max_chunk:
        return [th, pr]
    chunks = []
    rem = total
    while rem > max_chunk:
        take = (rem + 1) // 2 if rem <= max_chunk * 2 else max_chunk
        chunks.append(take)
        rem -= take
    if rem > 0:
        chunks.append(rem)
    return chunks


def _check_pigeonhole_capacities(*, events, timeline, teachers, rules_enabled, max_period_cap=None):
    """Fast mathematical capacity pre-checks (weekly workload + mandatory long-block pigeonhole)."""
    findings = []
    slot_by_pos = timeline['slot_by_pos']
    teaching_slots = [
        m
        for m in slot_by_pos.values()
        if m['period'] != 5 and (max_period_cap is None or m['period'] <= max_period_cap)
    ]
    max_group_weekly_cap = sum(
        min(10, sum(1 for m in teaching_slots if m['day'] == d)) for d in timeline['days']
    )

    # 1. Group total weekly workload vs H2+H3 cap
    group_demand = defaultdict(int)
    for ev in events:
        group_demand[ev['group_id']] += ev['length']
    for gid, demand in sorted(group_demand.items()):
        if demand > max_group_weekly_cap:
            findings.append(
                make_diag(
                    'GROUP_WORKLOAD_OVERFLOW',
                    f'กลุ่ม {gid} มีภาระเรียนรวม {demand} คาบ/สัปดาห์ ซึ่งเกินจำนวนคาบสูงสุดที่จัดได้ ({max_group_weekly_cap} คาบ/สัปดาห์ ตาม H2+H3)',
                    {
                        'table': 'register.csv / timeslot.csv',
                        'groupId': gid,
                        'requiredPeriods': demand,
                        'availableSlots': max_group_weekly_cap,
                        'rule': 'H1 + H2 + H3',
                    },
                    f'ลดจำนวนวิชาหรือคาบเรียนของกลุ่ม {gid} ให้ไม่เกิน {max_group_weekly_cap} คาบ หรือใช้ timeslot.csv ที่มีคาบเรียนมากขึ้น (เช่น 12 คาบ/วัน)',
                )
            )

    # 2. Mandatory long-block pigeonhole check (e.g. Rule E blocks of length >= 5 vs only 5 afternoons/week)
    segments = _compute_contiguous_segments(timeline, max_period_cap=max_period_cap)
    mandatory_by_group = defaultdict(list)
    mandatory_by_teacher = defaultdict(list)
    for ev in events:
        if ev['kind'] in ('practice_block', 'activity_block'):
            mandatory_by_group[ev['group_id']].append(ev)
            if len(ev['teachers']) == 1:
                mandatory_by_teacher[ev['teachers'][0]].append(ev)

    for gid, m_events in sorted(mandatory_by_group.items()):
        for min_len in sorted({ev['length'] for ev in m_events}, reverse=True):
            ge_events = [ev for ev in m_events if ev['length'] >= min_len]
            max_fit = sum(seg // min_len for seg in segments)
            if len(ge_events) > max_fit:
                subjs = sorted({ev['subject_id'] for ev in ge_events})
                findings.append(
                    make_diag(
                        'CONSECUTIVE_BLOCK_SLOT_OVERFLOW',
                        f'กลุ่ม {gid} มีวิชาที่ต้องจัดบล็อกต่อเนื่องยาว >= {min_len} คาบ จำนวน {len(ge_events)} วิชา ({", ".join(subjs)}) แต่ทั้งสัปดาห์มีช่วงเวลาต่อเนื่องที่ไม่ข้ามพักเที่ยง (คาบ 5) รองรับบล็อกยาว >= {min_len} คาบได้สูงสุดเพียง {max_fit} ช่วง',
                        {
                            'table': 'register.csv / subject.csv / timeslot.csv',
                            'groupId': gid,
                            'minBlockLength': min_len,
                            'requiredBlocks': len(ge_events),
                            'availableBlockSlots': max_fit,
                            'subjects': subjs,
                            'rule': 'E + H2',
                        },
                        f'ปิดเงื่อนไข E เพื่อให้ระบบแยกคาบทฤษฎี/ปฏิบัติออกเป็น 2 ช่วง (เช่น 1+4 หรือ 3+3), หรือลดจำนวนวิชาที่มีคาบต่อเนื่อง >= {min_len} คาบของกลุ่ม {gid} ให้ไม่เกิน {max_fit} วิชา',
                    )
                )
                break

    for tid, m_events in sorted(mandatory_by_teacher.items()):
        for min_len in sorted({ev['length'] for ev in m_events}, reverse=True):
            ge_events = [ev for ev in m_events if ev['length'] >= min_len]
            max_fit = sum(seg // min_len for seg in segments)
            if len(ge_events) > max_fit:
                subjs = sorted({ev['subject_id'] for ev in ge_events})
                findings.append(
                    make_diag(
                        'TEACHER_CONSECUTIVE_BLOCK_OVERFLOW',
                        f'ครู {tid} ต้องสอนบังคับแบบบล็อกต่อเนื่องยาว >= {min_len} คาบ จำนวน {len(ge_events)} บล็อก ({", ".join(subjs)}) ซึ่งเกินช่วงเวลาต่อเนื่องสูงสุดต่อสัปดาห์ ({max_fit} ช่วง)',
                        {
                            'table': 'teach.csv / subject.csv / timeslot.csv',
                            'teacherId': tid,
                            'minBlockLength': min_len,
                            'requiredBlocks': len(ge_events),
                            'availableBlockSlots': max_fit,
                            'subjects': subjs,
                            'rule': 'E + H4 + H6',
                        },
                        f'เพิ่มครูผู้มีสิทธิ์สอนใน teach.csv เพื่อช่วยแบ่งวิชาจากครู {tid} หรือปิดเงื่อนไข E',
                    )
                )
                break

    return findings


def _compile_custom_constraints(custom_constraints, teachers, timeline):
    """Compile normalized custom manual constraints into fast lookup structures for CP-SAT."""
    slot_by_pos = timeline['slot_by_pos']
    blocked_teacher_pos = defaultdict(set)
    blocked_room_pos = defaultdict(set)
    blocked_group_pos = defaultdict(set)
    pin_rules = []
    group_daily_caps = {}
    teacher_daily_caps = {}
    active_count = 0

    for c in custom_constraints or []:
        if not isinstance(c, dict) or c.get('enabled') is False:
            continue
        ctype = str(c.get('type', '')).strip().lower()
        p = c.get('params') or {}
        label = str(c.get('label') or ctype).strip()
        active_count += 1

        if ctype in ('teacher_unavailable', 'room_unavailable', 'group_unavailable'):
            day = str(p.get('day', '')).strip()
            periods = set(parse_int(x, 0) for x in (p.get('periods') or []) if parse_int(x, 0) > 0)
            matching_pos = {
                pos
                for pos, meta in slot_by_pos.items()
                if meta['day'] == day
                and meta['period'] != 5
                and (not periods or meta['period'] in periods)
            }
            if ctype == 'teacher_unavailable':
                tid = str(p.get('teacherId', '')).strip()
                role = str(p.get('role', '')).strip()
                if tid:
                    blocked_teacher_pos[tid].update(matching_pos)
                if role:
                    for t_id, t_info in teachers.items():
                        if t_info.get('role') == role:
                            blocked_teacher_pos[t_id].update(matching_pos)
            elif ctype == 'room_unavailable':
                rid = str(p.get('roomId', '')).strip()
                if rid:
                    blocked_room_pos[rid].update(matching_pos)
            elif ctype == 'group_unavailable':
                gid = str(p.get('groupId', '')).strip()
                if gid:
                    blocked_group_pos[gid].update(matching_pos)
        elif ctype == 'pin_slot':
            pin_rules.append({
                'label': label,
                'subjectId': str(p.get('subjectId', '')).strip(),
                'groupId': str(p.get('groupId', '')).strip(),
                'day': str(p.get('day', '')).strip(),
                'startPeriod': parse_int(p.get('startPeriod'), 0) or None,
                'periods': [parse_int(x, 0) for x in (p.get('periods') or []) if parse_int(x, 0) > 0],
                'teacherId': str(p.get('teacherId', '')).strip(),
                'roomId': str(p.get('roomId', '')).strip(),
            })
        elif ctype == 'max_periods_per_day':
            target_type = str(p.get('targetType', '')).strip().lower()
            target_id = str(p.get('targetId', '')).strip()
            max_p = parse_int(p.get('maxPeriods'), 10)
            day = str(p.get('day', '')).strip()
            target_days = [day] if day else list(timeline['days'])
            if target_type == 'group' and target_id:
                for d in target_days:
                    prev = group_daily_caps.get((target_id, d), 10)
                    group_daily_caps[(target_id, d)] = min(prev, max_p)
            elif target_type == 'teacher' and target_id:
                for d in target_days:
                    prev = teacher_daily_caps.get((target_id, d), 99)
                    teacher_daily_caps[(target_id, d)] = min(prev, max_p)

    return {
        'active_count': active_count,
        'blocked_teacher_pos': blocked_teacher_pos,
        'blocked_room_pos': blocked_room_pos,
        'blocked_group_pos': blocked_group_pos,
        'pin_rules': pin_rules,
        'group_daily_caps': group_daily_caps,
        'teacher_daily_caps': teacher_daily_caps,
    }


def _apply_custom_constraints_to_events(events, custom_ctx, timeline):
    """Apply group_unavailable and pin_slot filters to event domains; returns new diagnostics."""
    if not custom_ctx or custom_ctx['active_count'] == 0:
        return []
    slot_by_pos = timeline['slot_by_pos']
    blocked_group_pos = custom_ctx['blocked_group_pos']
    pin_rules = custom_ctx['pin_rules']
    diagnostics = []

    for ev in events:
        gid = ev['group_id']
        sid = ev['subject_id']
        L = ev['length']
        b_g = blocked_group_pos.get(gid)
        if b_g:
            ev['valid_starts'] = [
                pos for pos in ev['valid_starts'] if not any((pos + k) in b_g for k in range(L))
            ]
            if not ev['valid_starts']:
                diagnostics.append(
                    make_diag(
                        'CUSTOM_GROUP_UNAVAILABLE_CONFLICT',
                        f'เงื่อนไขเพิ่มเติม (กลุ่ม {gid} งดเรียน) ทำให้ไม่เหลือช่วงเวลาที่จัดวิชา {sid} ({L} คาบ) ได้',
                        {'groupId': gid, 'subjectId': sid, 'rule': 'CUSTOM'},
                        f'ปรับหรือปิดเงื่อนไข group_unavailable ของกลุ่ม {gid}',
                    )
                )

        for pin in pin_rules:
            if pin['subjectId'] != sid:
                continue
            if pin['groupId'] and pin['groupId'] != gid:
                continue

            if pin['teacherId']:
                ev['teachers'] = [t for t in ev['teachers'] if t == pin['teacherId']]
                if not ev['teachers']:
                    diagnostics.append(
                        make_diag(
                            'CUSTOM_PIN_TEACHER_INELIGIBLE',
                            f'[{pin["label"]}] ครู {pin["teacherId"]} ไม่มีสิทธิ์สอนวิชา {sid} หรือขัดกับเงื่อนไขอื่น',
                            {'groupId': gid, 'subjectId': sid, 'teacherId': pin['teacherId'], 'rule': 'CUSTOM'},
                            f'เพิ่มสิทธิ์สอนใน teach.csv หรือแก้ไขเงื่อนไขล็อกครู ({pin["label"]})',
                        )
                    )
            if pin['roomId']:
                ev['rooms'] = [r for r in ev['rooms'] if r == pin['roomId']]
                if not ev['rooms']:
                    diagnostics.append(
                        make_diag(
                            'CUSTOM_PIN_ROOM_INELIGIBLE',
                            f'[{pin["label"]}] ห้อง {pin["roomId"]} ไม่ผ่านความจุหรือประเภทห้องสำหรับกลุ่ม {gid} วิชา {sid}',
                            {'groupId': gid, 'subjectId': sid, 'roomId': pin['roomId'], 'rule': 'CUSTOM'},
                            f'ตรวจสอบความจุ/ประเภทห้อง หรือแก้ไขเงื่อนไขล็อกห้อง ({pin["label"]})',
                        )
                    )
            if pin['day']:
                ev['valid_starts'] = [
                    pos for pos in ev['valid_starts'] if slot_by_pos[pos]['day'] == pin['day']
                ]
            if pin['periods']:
                p_set = set(pin['periods'])
                ev['valid_starts'] = [
                    pos
                    for pos in ev['valid_starts']
                    if all(slot_by_pos[pos + k]['period'] in p_set for k in range(L))
                ]
            elif pin['startPeriod']:
                ev['valid_starts'] = [
                    pos
                    for pos in ev['valid_starts']
                    if slot_by_pos[pos]['period'] == pin['startPeriod']
                ]

            if not ev['valid_starts']:
                diagnostics.append(
                    make_diag(
                        'CUSTOM_PIN_SLOT_CONFLICT',
                        f'[{pin["label"]}] ไม่พบช่วงเวลาที่จัดกลุ่ม {gid} วิชา {sid} ({L} คาบ) ตามที่ล็อกไว้ได้',
                        {'groupId': gid, 'subjectId': sid, 'rule': 'CUSTOM'},
                        f'ตรวจสอบวัน/คาบที่ล็อกในเงื่อนไข ({pin["label"]}) หรือปิดเงื่อนไขชั่วคราว',
                    )
                )

    return diagnostics


def _build_events(
    *,
    register_raw,
    groups,
    subjects,
    eligible_teachers,
    rooms,
    pos_by_day_period,
    get_valid_starts,
    rule_a,
    rule_c,
    rule_d,
    rule_e,
    pack_non_mandatory_blocks,
    max_period_cap=None,
):
    diagnostics = []
    events = []
    seen_reg = set()

    for reg in register_raw:
        gid = str(reg.get('group_id', '')).strip()
        sid = str(reg.get('subject_id', '')).strip()
        if (gid, sid) in seen_reg:
            continue
        seen_reg.add((gid, sid))

        if gid not in groups or sid not in subjects:
            diagnostics.append(
                make_diag(
                    'INVALID_REGISTRATION',
                    f'ไม่พบกลุ่มเรียน "{gid}" หรือรายวิชา "{sid}" ในข้อมูลหลัก (H8)',
                    {'table': 'register.csv', 'groupId': gid, 'subjectId': sid, 'rule': 'H8'},
                    f'เพิ่มกลุ่ม "{gid}" ใน student_group.csv และวิชา "{sid}" ใน subject.csv หรือแก้ไขแถวใน register.csv',
                )
            )
            continue

        group = groups[gid]
        subj = subjects[sid]
        total = subj['total']
        if total <= 0:
            diagnostics.append(
                make_diag(
                    'ZERO_PERIOD_SUBJECT',
                    f'รายวิชา "{sid}" มีจำนวนคาบรวม (theory + practice) เท่ากับ 0 คาบ',
                    {'table': 'subject.csv', 'subjectId': sid, 'groupId': gid, 'rule': 'H1'},
                    f'แก้ไขค่า theory หรือ practice ของวิชา "{sid}" ใน subject.csv ให้รวมกันมากกว่า 0',
                )
            )
            continue

        cand_teachers = list(eligible_teachers.get(sid, []))
        if rule_c and sid == 'HR01':
            adv = group['advisor']
            if adv in cand_teachers:
                cand_teachers = [adv]
            else:
                diagnostics.append(
                    make_diag(
                        'ADVISOR_NOT_ELIGIBLE_FOR_HR01',
                        f'กลุ่ม {gid} มีครูที่ปรึกษา {adv or "(ว่าง)"} ซึ่งไม่มีสิทธิ์สอน HR01 ใน teach.csv (ขัดเงื่อนไข C + H6)',
                        {
                            'table': 'teach.csv / student_group.csv',
                            'groupId': gid,
                            'subjectId': 'HR01',
                            'teacherId': adv,
                            'rule': 'C',
                        },
                        f'เพิ่มคู่ ({adv}, HR01) ใน teach.csv หรือเปลี่ยนครูที่ปรึกษาของกลุ่ม {gid} ให้เป็นผู้มีสิทธิ์สอน HR01 หรือปิดเงื่อนไข C',
                    )
                )
                cand_teachers = []

        if not cand_teachers and not (rule_c and sid == 'HR01'):
            diagnostics.append(
                make_diag(
                    'NO_ELIGIBLE_TEACHER',
                    f'ไม่มีครูที่มีสิทธิ์สอนวิชา {sid} ให้กลุ่ม {gid} (H6)',
                    {'table': 'teach.csv', 'groupId': gid, 'subjectId': sid, 'rule': 'H6'},
                    f'เพิ่มครูผู้มีสิทธิ์สอนวิชา {sid} อย่างน้อย 1 คนใน teach.csv',
                )
            )

        needed_type = None
        if rule_a and sid not in ('HR01', 'ACT01'):
            needed_type = 'Lab' if subj['practice'] > 0 else 'Theory'

        cand_rooms = []
        for rid, room in rooms.items():
            if room['capacity'] < group['student_count']:
                continue
            if needed_type and room['room_type'] != needed_type:
                continue
            cand_rooms.append(rid)

        if not cand_rooms:
            rule_ref = 'A + H7' if needed_type else 'H7'
            type_desc = f'ประเภท {needed_type} ' if needed_type else ''
            diagnostics.append(
                make_diag(
                    'NO_ELIGIBLE_ROOM',
                    f'ไม่มีห้องเรียน{type_desc}ที่จุผู้เรียนได้ >= {group["student_count"]} คน สำหรับกลุ่ม {gid} วิชา {sid} ({rule_ref})',
                    {
                        'table': 'room.csv',
                        'groupId': gid,
                        'subjectId': sid,
                        'studentCount': group['student_count'],
                        'requiredRoomType': needed_type or 'Any',
                        'rule': rule_ref,
                    },
                    (
                        f'เพิ่มห้องประเภท {needed_type} ที่มีความจุ >= {group["student_count"]} ใน room.csv, ปรับความจุห้อง, หรือปิดเงื่อนไข A'
                        if needed_type
                        else f'เพิ่มห้องเรียนหรือปรับความจุใน room.csv ให้ >= {group["student_count"]} ที่นั่ง'
                    ),
                )
            )

        if rule_d and sid == 'ACT01':
            wed_p8 = pos_by_day_period.get(('Wed', 8))
            wed_p9 = pos_by_day_period.get(('Wed', 9))
            if wed_p8 is None or wed_p9 is None or wed_p9 != wed_p8 + 1 or total != 2:
                diagnostics.append(
                    make_diag(
                        'ACTIVITY_SLOT_UNAVAILABLE',
                        f'ไม่สามารถล็อก ACT01 วันพุธ คาบ 8–9 สำหรับกลุ่ม {gid} ได้ (total={total}, ตรวจสอบช่วงเวลา Wed คาบ 8–9)',
                        {
                            'table': 'timeslot.csv / subject.csv',
                            'groupId': gid,
                            'subjectId': 'ACT01',
                            'slot': 'Wed P8-P9',
                            'rule': 'D',
                        },
                        'ตรวจสอบว่า timeslot.csv มีวัน Wed คาบ 8 และ 9 และวิชา ACT01 มีคาบรวม 2 คาบ หรือปิดเงื่อนไข D',
                    )
                )
                starts = []
            else:
                starts = [wed_p8]
            events.append({
                'event_id': f'ev_{gid}_{sid}_act',
                'group_id': gid,
                'subject_id': sid,
                'length': total,
                'valid_starts': starts,
                'teachers': cand_teachers,
                'rooms': cand_rooms,
                'kind': 'activity_block',
                'reg_key': (gid, sid),
            })
        elif rule_e and subj['practice'] > 0 and sid != 'ACT01':
            starts = get_valid_starts(total, max_period_cap)
            if not starts:
                diagnostics.append(
                    make_diag(
                        'NO_CONSECUTIVE_BLOCK_SLOT',
                        f'ไม่มีช่วงเวลาติดกันยาว {total} คาบที่ไม่ข้ามคาบพัก (คาบ 5) สำหรับกลุ่ม {gid} วิชา {sid} (เงื่อนไข E)',
                        {
                            'table': 'timeslot.csv / subject.csv',
                            'groupId': gid,
                            'subjectId': sid,
                            'blockLength': total,
                            'rule': 'E',
                        },
                        f'เพิ่มช่วงเวลาต่อเนื่องยาวอย่างน้อย {total} คาบในวันเดียวกันใน timeslot.csv, ตรวจสอบค่า theory+practice ของ {sid}, หรือปิดเงื่อนไข E',
                    )
                )
            events.append({
                'event_id': f'ev_{gid}_{sid}_blk',
                'group_id': gid,
                'subject_id': sid,
                'length': total,
                'valid_starts': starts,
                'teachers': cand_teachers,
                'rooms': cand_rooms,
                'kind': 'practice_block',
                'reg_key': (gid, sid),
            })
        elif pack_non_mandatory_blocks and total > 1:
            chunk_lens = _split_non_mandatory_lengths(subj, max_chunk=4)
            if all(len(get_valid_starts(cl, max_period_cap)) > 0 for cl in chunk_lens):
                for c_idx, cl in enumerate(chunk_lens):
                    suffix = f'_pack{c_idx + 1}' if len(chunk_lens) > 1 else '_pack'
                    events.append({
                        'event_id': f'ev_{gid}_{sid}{suffix}',
                        'group_id': gid,
                        'subject_id': sid,
                        'length': cl,
                        'valid_starts': get_valid_starts(cl, max_period_cap),
                        'teachers': cand_teachers,
                        'rooms': cand_rooms,
                        'kind': 'packed_block',
                        'reg_key': (gid, sid),
                    })
            else:
                starts = get_valid_starts(1, max_period_cap)
                for unit_idx in range(total):
                    events.append({
                        'event_id': f'ev_{gid}_{sid}_u{unit_idx + 1}',
                        'group_id': gid,
                        'subject_id': sid,
                        'length': 1,
                        'valid_starts': starts,
                        'teachers': cand_teachers,
                        'rooms': cand_rooms,
                        'kind': 'unit',
                        'reg_key': (gid, sid),
                        'unit_index': unit_idx,
                    })
        else:
            starts = get_valid_starts(1, max_period_cap)
            for unit_idx in range(total):
                events.append({
                    'event_id': f'ev_{gid}_{sid}_u{unit_idx + 1}',
                    'group_id': gid,
                    'subject_id': sid,
                    'length': 1,
                    'valid_starts': starts,
                    'teachers': cand_teachers,
                    'rooms': cand_rooms,
                    'kind': 'unit',
                    'reg_key': (gid, sid),
                    'unit_index': unit_idx,
                })

    return events, diagnostics


def _diagnose_combinatorial_infeasibility(
    *,
    events,
    teachers,
    rooms,
    groups,
    subjects,
    eligible_teachers,
    register_raw,
    timeline,
    rules_enabled,
    pos_by_day_period,
    get_valid_starts,
    seed,
    num_workers,
):
    """
    Pinpoint WHY CP-SAT failed, WHERE the bottleneck/conflict occurred, and HOW TO FIX it:
    1) Aggregate capacity/demand bottleneck checks (groups, teachers, rooms, ACT01 concurrency, HR01 advisor)
    2) Single-rule conflict isolation (checks which enabled rule A-E causes infeasibility)
    3) Slack-minimization CP-SAT pass to identify exact unschedulable (group_id, subject_id) blocks
    """
    findings = []
    slot_by_pos = timeline['slot_by_pos']
    teaching_slots = [m for m in slot_by_pos.values() if m['period'] != 5]
    total_teaching_slots = len(teaching_slots)
    max_group_weekly_cap = sum(
        min(10, sum(1 for m in teaching_slots if m['day'] == d)) for d in timeline['days']
    )

    # 1A. Group workload overflow
    group_demand = defaultdict(int)
    for ev in events:
        group_demand[ev['group_id']] += ev['length']
    for gid, demand in sorted(group_demand.items()):
        if demand > max_group_weekly_cap:
            findings.append(
                make_diag(
                    'GROUP_WORKLOAD_OVERFLOW',
                    f'กลุ่ม {gid} มีภาระเรียนรวม {demand} คาบ/สัปดาห์ ซึ่งเกินจำนวนคาบสูงสุดที่จัดได้ ({max_group_weekly_cap} คาบ/สัปดาห์ ตาม H2+H3)',
                    {'table': 'register.csv / timeslot.csv', 'groupId': gid, 'requiredPeriods': demand, 'availableSlots': max_group_weekly_cap, 'rule': 'H1 + H2 + H3'},
                    f'ลดจำนวนวิชาหรือคาบเรียนของกลุ่ม {gid} ให้ไม่เกิน {max_group_weekly_cap} คาบ หรือเพิ่มช่วงเวลาเรียนใน timeslot.csv',
                )
            )

    # 1B. Single-teacher forced overload (events with only 1 eligible teacher)
    forced_teacher_demand = defaultdict(int)
    forced_teacher_subjects = defaultdict(set)
    for ev in events:
        if len(ev['teachers']) == 1:
            tid = ev['teachers'][0]
            forced_teacher_demand[tid] += ev['length']
            forced_teacher_subjects[tid].add(ev['subject_id'])

    tue_p8_exists = ('Tue', 8) in pos_by_day_period
    for tid, demand in sorted(forced_teacher_demand.items()):
        avail = total_teaching_slots - (
            1 if rules_enabled['B'] and teachers.get(tid, {}).get('role') == 'Leader' and tue_p8_exists else 0
        )
        if demand > avail:
            subjs = sorted(forced_teacher_subjects[tid])
            findings.append(
                make_diag(
                    'TEACHER_WORKLOAD_OVERFLOW',
                    f'ครู {tid} ต้องรับภาระสอนบังคับรวม {demand} คาบ เกินจำนวนคาบว่างทั้งหมดที่มี ({avail} คาบ) ในวิชา {", ".join(subjs)}',
                    {'table': 'teach.csv / teacher.csv', 'teacherId': tid, 'subjects': subjs, 'requiredPeriods': demand, 'availableSlots': avail, 'rule': 'H4 + H6'},
                    f'เพิ่มครูผู้มีสิทธิ์สอนคนอื่นใน teach.csv ให้กับวิชา {", ".join(subjs)} เพื่อช่วยแบ่งภาระจากครู {tid}',
                )
            )

    # 1C. ACT01 concurrent bottleneck when Rule D is ON (all groups run simultaneously Wed P8-P9)
    if rules_enabled['D']:
        act_events = [ev for ev in events if ev['subject_id'] == 'ACT01']
        if act_events:
            act_teachers = sorted({t for ev in act_events for t in ev['teachers']})
            act_rooms = sorted({r for ev in act_events for r in ev['rooms']})
            if len(act_teachers) < len(act_events):
                findings.append(
                    make_diag(
                        'ACT01_TEACHER_SHORTAGE',
                        f'เงื่อนไข D บังคับให้ {len(act_events)} กลุ่มเรียน ACT01 พร้อมกันในวันพุธ คาบ 8–9 แต่มีครูผู้มีสิทธิ์สอน ACT01 เพียง {len(act_teachers)} คน ({", ".join(act_teachers)})',
                        {'table': 'teach.csv', 'subjectId': 'ACT01', 'slot': 'Wed P8-P9', 'groupsCount': len(act_events), 'eligibleTeachersCount': len(act_teachers), 'rule': 'D + H4'},
                        f'เพิ่มครูผู้มีสิทธิ์สอน ACT01 ใน teach.csv ให้ได้อย่างน้อย {len(act_events)} คน หรือปิดเงื่อนไข D',
                    )
                )
            if len(act_rooms) < len(act_events):
                findings.append(
                    make_diag(
                        'ACT01_ROOM_SHORTAGE',
                        f'เงื่อนไข D บังคับให้ {len(act_events)} กลุ่มเรียน ACT01 พร้อมกันในวันพุธ คาบ 8–9 แต่มีห้องเรียนที่รองรับได้เพียง {len(act_rooms)} ห้อง',
                        {'table': 'room.csv', 'subjectId': 'ACT01', 'slot': 'Wed P8-P9', 'groupsCount': len(act_events), 'eligibleRoomsCount': len(act_rooms), 'rule': 'D + H5 + H7'},
                        f'เพิ่มห้องเรียนที่มีความจุเพียงพอใน room.csv ให้ได้อย่างน้อย {len(act_events)} ห้อง หรือปิดเงื่อนไข D',
                    )
                )

    # 1D. Room-pool total capacity/type demand overflow
    if total_teaching_slots > 0:
        for rtype in (['Theory', 'Lab', 'Any'] if rules_enabled['A'] else ['Any']):
            if rtype == 'Any':
                req_p = sum(ev['length'] for ev in events)
                cap_p = len(rooms) * total_teaching_slots
            else:
                req_p = sum(
                    ev['length']
                    for ev in events
                    if ev['subject_id'] not in ('HR01', 'ACT01')
                    and (('Lab' if subjects[ev['subject_id']]['practice'] > 0 else 'Theory') == rtype)
                )
                cap_p = sum(1 for rm in rooms.values() if rm['room_type'] == rtype) * total_teaching_slots
            if req_p > cap_p:
                findings.append(
                    make_diag(
                        'ROOM_POOL_OVERFLOW',
                        f'ความต้องการใช้ห้องประเภท {rtype} รวม {req_p} คาบ เกินความจุรวมของห้องที่มีทั้งหมด ({cap_p} คาบ-ห้อง)',
                        {'table': 'room.csv', 'roomType': rtype, 'requiredPeriods': req_p, 'roomSlotCapacity': cap_p, 'rule': 'A + H5' if rtype != 'Any' else 'H5'},
                        f'เพิ่มห้องประเภท {rtype} ใน room.csv, เพิ่มช่วงเวลาใน timeslot.csv, หรือปิดเงื่อนไข A',
                    )
                )

    # 2. Single-rule conflict isolation (when any optional rules A-E are active)
    active_rules = [k for k, v in rules_enabled.items() if v]
    if active_rules:
        relaxable_rules = []
        for r_key in active_rules:
            test_rules = dict(rules_enabled)
            test_rules[r_key] = False
            ev_try, diag_try = _build_events(
                register_raw=register_raw,
                groups=groups,
                subjects=subjects,
                eligible_teachers=eligible_teachers,
                rooms=rooms,
                pos_by_day_period=pos_by_day_period,
                get_valid_starts=get_valid_starts,
                rule_a=test_rules['A'],
                rule_c=test_rules['C'],
                rule_d=test_rules['D'],
                rule_e=test_rules['E'],
                pack_non_mandatory_blocks=False,
                max_period_cap=None,
            )
            if not diag_try:
                st, _, _ = _solve_cp_model(
                    events=ev_try,
                    teachers=teachers,
                    timeline=timeline,
                    rule_b=test_rules['B'],
                    seed=seed,
                    time_limit=1.2,
                    num_workers=num_workers,
                    balance_teachers=False,
                    penalize_after_10=False,
                    polish_sec=0,
                )
                if st in ('OPTIMAL', 'FEASIBLE'):
                    relaxable_rules.append(r_key)

        if relaxable_rules:
            labels = [RULE_LABELS[k] for k in relaxable_rules]
            findings.append(
                make_diag(
                    'RULE_CONFLICT_ISOLATED',
                    f'พบจุดขัดแย้งหลักอยู่ที่ {", ".join(labels)} — หากปิดเงื่อนไขข้อใดข้อหนึ่งดังกล่าวจะสามารถจัดตารางได้สำเร็จ',
                    {'rules': relaxable_rules, 'enabledRules': active_rules},
                    f'ตรวจสอบข้อมูลที่เกี่ยวข้องกับ {", ".join(labels)} (เช่น ความจุ/ประเภทห้อง ครูผู้มีสิทธิ์สอน หรือช่วงเวลาล็อก) หรือทดลองปิดเงื่อนไข {", ".join(relaxable_rules)}',
                )
            )
        else:
            # Check if Baseline (all A-E off) works
            ev_base, diag_base = _build_events(
                register_raw=register_raw,
                groups=groups,
                subjects=subjects,
                eligible_teachers=eligible_teachers,
                rooms=rooms,
                pos_by_day_period=pos_by_day_period,
                get_valid_starts=get_valid_starts,
                rule_a=False,
                rule_c=False,
                rule_d=False,
                rule_e=False,
                pack_non_mandatory_blocks=False,
                max_period_cap=None,
            )
            if not diag_base:
                st_b, _, _ = _solve_cp_model(
                    events=ev_base,
                    teachers=teachers,
                    timeline=timeline,
                    rule_b=False,
                    seed=seed,
                    time_limit=1.2,
                    num_workers=num_workers,
                    balance_teachers=False,
                    penalize_after_10=False,
                    polish_sec=0,
                )
                if st_b in ('OPTIMAL', 'FEASIBLE'):
                    findings.append(
                        make_diag(
                            'MULTI_RULE_INTERACTION_CONFLICT',
                            f'เงื่อนไขพื้นฐาน (H1–H8) จัดได้ แต่การเปิดเงื่อนไขพิเศษพร้อมกัน ({", ".join(active_rules)}) ทำให้เกิดข้อขัดแย้งร่วมกัน',
                            {'enabledRules': active_rules},
                            f'ทดลองเปิดเงื่อนไขทีละข้อจาก {", ".join(active_rules)} หรือเพิ่มจำนวนครู/ห้องเรียนให้รองรับเงื่อนไขร่วมกันได้',
                        )
                    )

    # 3. Slack-minimization CP-SAT pass: find exact unschedulable (group_id, subject_id) blocks
    unplaced = _find_unschedulable_events(
        events=events,
        teachers=teachers,
        timeline=timeline,
        rule_b=rules_enabled['B'],
        seed=seed,
        num_workers=num_workers,
        time_limit=1.5,
    )
    if unplaced:
        samples = [
            f"{ev['group_id']} วิชา {ev['subject_id']} ({ev['length']} คาบ, ครูที่มีสิทธิ์: {', '.join(ev['teachers'][:4])}, ห้องที่รองรับ: {len(ev['rooms'])} ห้อง)"
            for ev in unplaced[:5]
        ]
        findings.append(
            make_diag(
                'UNSCHEDULABLE_BLOCKS_PINPOINTED',
                f'ไม่สามารถจัดลงตารางได้ {len(unplaced)} รายการ โดยจุดที่ติดขัดคือ: {"; ".join(samples)}',
                {
                    'table': 'register.csv / teach.csv / room.csv',
                    'unplacedBlocks': [
                        {
                            'groupId': ev['group_id'],
                            'subjectId': ev['subject_id'],
                            'length': ev['length'],
                            'eligibleTeachers': ev['teachers'],
                            'eligibleRoomsCount': len(ev['rooms']),
                        }
                        for ev in unplaced[:10]
                    ],
                },
                'เพิ่มครูผู้มีสิทธิ์สอนใน teach.csv, เพิ่มห้องเรียนที่รองรับความจุ/ประเภทใน room.csv, เพิ่มช่วงเวลาใน timeslot.csv, หรือผ่อนคลายเงื่อนไขที่ขัดแย้งสำหรับกลุ่ม/วิชาดังกล่าว',
            )
        )

    if not findings:
        findings.append(
            make_diag(
                'SOLVER_INFEASIBLE',
                'ไม่พบตารางที่สอดคล้องกับข้อกำหนดทั้งหมดพร้อมกันได้ (INFEASIBLE)',
                {'enabledRules': active_rules},
                'ตรวจสอบความแน่นของภาระครู ห้องเรียน และเงื่อนไขพิเศษที่เปิดอยู่ แล้วลองลดเงื่อนไขทีละข้อเพื่อตรวจหาจุดชน',
            )
        )

    return findings


def _find_unschedulable_events(*, events, teachers, timeline, rule_b, seed, num_workers, time_limit=1.5):
    """Run a fast optional-event CP-SAT pass maximizing scheduled events to pinpoint exact failing blocks."""
    slot_by_pos = timeline['slot_by_pos']
    pos_by_day_period = timeline['pos_by_day_period']
    max_dataset_period = timeline['max_period']

    model = cp_model.CpModel()
    active_bools = {}
    group_ivs = defaultdict(list)
    teacher_ivs = defaultdict(list)
    room_ivs = defaultdict(list)
    day_load_terms = defaultdict(list)

    non_lunch_per_day = defaultdict(int)
    for meta in slot_by_pos.values():
        if meta['period'] != 5:
            non_lunch_per_day[meta['day']] += 1
    need_daily_cap = any(cnt > 10 for cnt in non_lunch_per_day.values())

    for ev in events:
        if not ev['valid_starts'] or not ev['teachers'] or not ev['rooms']:
            continue
        eid = ev['event_id']
        L = ev['length']
        gid = ev['group_id']

        placed = model.NewBoolVar(f'pl_{eid}')
        active_bools[eid] = placed

        s_var = model.NewIntVarFromDomain(
            cp_model.Domain.FromValues(ev['valid_starts']),
            f'ds_{eid}',
        )
        group_ivs[gid].append(model.NewOptionalFixedSizeIntervalVar(s_var, L, placed, f'dg_{eid}'))

        if need_daily_cap:
            ev_day_bools = []
            for d_idx, day_name in enumerate(timeline['days']):
                d_lo = d_idx * timeline['stride']
                d_hi = d_lo + max_dataset_period - 1
                in_day = model.NewBoolVar(f'dind_{eid}_{day_name}')
                model.AddLinearConstraint(s_var, d_lo, d_hi).OnlyEnforceIf(in_day)
                ev_day_bools.append(in_day)
                day_load_terms[(gid, day_name)].append((in_day, L))
            model.Add(sum(ev_day_bools) == placed)

        t_vars = []
        for tid in ev['teachers']:
            b = model.NewBoolVar(f'dt_{eid}_{tid}')
            t_vars.append(b)
            teacher_ivs[tid].append(model.NewOptionalFixedSizeIntervalVar(s_var, L, b, f'dti_{eid}_{tid}'))
        model.Add(sum(t_vars) == placed)

        r_vars = []
        for rid in ev['rooms']:
            b = model.NewBoolVar(f'dr_{eid}_{rid}')
            r_vars.append(b)
            room_ivs[rid].append(model.NewOptionalFixedSizeIntervalVar(s_var, L, b, f'dri_{eid}_{rid}'))
        model.Add(sum(r_vars) == placed)

    if rule_b:
        tue_p8 = pos_by_day_period.get(('Tue', 8))
        if tue_p8 is not None:
            for tid, tinfo in teachers.items():
                if tinfo['role'] == 'Leader' and tid in teacher_ivs:
                    teacher_ivs[tid].append(model.NewFixedSizeIntervalVar(tue_p8, 1, f'dlm_{tid}'))

    for ivs in group_ivs.values():
        if len(ivs) > 1:
            model.AddNoOverlap(ivs)
    for ivs in teacher_ivs.values():
        if len(ivs) > 1:
            model.AddNoOverlap(ivs)
    for ivs in room_ivs.values():
        if len(ivs) > 1:
            model.AddNoOverlap(ivs)
    if need_daily_cap:
        for terms in day_load_terms.values():
            model.Add(sum(v * w for v, w in terms) <= 10)

    if not active_bools:
        return list(events)

    model.Maximize(sum(active_bools.values()))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.num_search_workers = num_workers
    solver.parameters.random_seed = seed
    st = solver.Solve(model)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return []

    return [ev for ev in events if ev['event_id'] not in active_bools or solver.Value(active_bools[ev['event_id']]) == 0]


def _build_explainable_notices(
    *,
    out_rows,
    out_events,
    timeline,
    rules_enabled,
    strategy,
):
    """Build transparent Thai + structured explanations of period-10 fit, late slots, and soft quality."""
    max_dataset_period = timeline['max_period']
    late_after_10 = [r for r in out_rows if r['period'] > 10]
    late_after_8 = [
        r for r in out_rows
        if r['period'] > 8 and not (rules_enabled.get('D') and r['subject_id'] == 'ACT01')
    ]

    teacher_loads = defaultdict(int)
    group_day_loads = defaultdict(int)
    for r in out_rows:
        teacher_loads[r['teacher_id']] += 1
        group_day_loads[(r['group_id'], r['day'])] += 1

    max_teacher_load = max(teacher_loads.values(), default=0)
    min_teacher_load = min(teacher_loads.values(), default=0)
    max_group_day_load = max(group_day_loads.values(), default=0)

    notices = []

    if max_dataset_period <= 10:
        notices.append({
            'level': 'info',
            'code': 'WITHIN_10_PERIODS',
            'message': f'จัดตารางทั้งหมด {len(out_rows)} คาบได้ครบภายในคาบ 1–{max_dataset_period} (ไม่เกิน 10 คาบ/วันต่อกลุ่มตาม H3, สูงสุด {max_group_day_load} คาบ/วัน, ภาระครูสูงสุด {max_teacher_load} คาบ/สัปดาห์)',
        })
    elif len(late_after_10) == 0:
        notices.append({
            'level': 'info',
            'code': 'FIT_WITHIN_10_PERIODS_SOFT',
            'message': f'ชุดข้อมูลมีช่วงเวลาถึงคาบ {max_dataset_period} แต่ AI จัดทั้งหมด {len(out_rows)} คาบให้อยู่ภายในคาบ 1–10 ได้ครบโดยไม่ต้องใช้คาบเกิน 10',
        })
    else:
        affected_groups = sorted({r['group_id'] for r in late_after_10})
        affected_examples = [
            f"{r['group_id']} วิชา {r['subject_id']} ({r['day']} คาบ {r['period']} ครู {r['teacher_id']} ห้อง {r['room_id']})"
            for r in late_after_10[:5]
        ]
        active_labels = [k for k, v in rules_enabled.items() if v]
        reason_hint = (
            f'เนื่องจากภาระงาน/การชนกันของครู ห้องเรียน หรือเงื่อนไขที่เปิด ({", ".join(active_labels)}) '
            'ทำให้ไม่สามารถจัดทุกคาบไว้ในคาบ 1–10 ได้ทั้งหมด แต่ยังคงไม่เกิน 10 คาบ/วันตาม H3'
            if active_labels
            else 'เนื่องจากภาระงานหรือการชนกันของครูและห้องเรียนในช่วงคาบ 1–10 แต่ยังคงไม่เกิน 10 คาบ/วันตาม H3'
        )
        notices.append({
            'level': 'warning',
            'code': 'SPILLED_PAST_PERIOD_10',
            'message': f'มี {len(late_after_10)} คาบ (กลุ่ม {", ".join(affected_groups)}) ที่ต้องจัดเกินคาบ 10: {reason_hint}',
            'affectedGroups': affected_groups,
            'examples': affected_examples,
        })

    if strategy == 'relaxed-unit-fallback':
        notices.append({
            'level': 'info',
            'code': 'RELAXED_FALLBACK_USED',
            'message': 'ระบบสลับใช้โหมดแยกคาบอัตโนมัติ (Stage 2) สำหรับวิชาที่ไม่บังคับติดกัน เนื่องจากข้อมูลมีความแน่นสูง',
        })

    soft_metrics = {
        'maxDatasetPeriod': max_dataset_period,
        'latePeriodsAfter10': len(late_after_10),
        'latePeriodsAfter8': len(late_after_8),
        'maxGroupDailyLoad': max_group_day_load,
        'maxTeacherLoad': max_teacher_load,
        'minActiveTeacherLoad': min_teacher_load,
        'totalBlocks': len(out_events),
    }

    return notices, soft_metrics


def _compute_teacher_load_bound(events):
    """Solve tiny teacher-assignment relaxation (<50ms) for a provably sound lower bound on max_teacher_load."""
    if not events:
        return 0, {}
    m = cp_model.CpModel()
    t_terms = defaultdict(list)
    ev_bvars = {}
    for ev in events:
        bvars = []
        for tid in ev['teachers']:
            b = m.NewBoolVar('tb')
            bvars.append((tid, b))
            t_terms[tid].append((b, ev['length']))
        m.AddExactlyOne([b for _, b in bvars])
        ev_bvars[ev['event_id']] = bvars
    cap = max((sum(w for _, w in ts) for ts in t_terms.values()), default=0)
    mx = m.NewIntVar(0, cap, 'mx_lb')
    for ts in t_terms.values():
        m.Add(sum(b * w for b, w in ts) <= mx)
    m.Minimize(mx)
    s = cp_model.CpSolver()
    s.parameters.max_time_in_seconds = 0.25
    s.parameters.num_search_workers = 1
    st = s.Solve(m)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return 0, {}
    lb = int(math.ceil(s.BestObjectiveBound() - 1e-6))
    preferred = {}
    for eid, bvars in ev_bvars.items():
        for tid, b in bvars:
            if s.Value(b) == 1:
                preferred[eid] = tid
                break
    return max(0, lb), preferred


def _build_warm_start_hints(
    *,
    events,
    teachers,
    rooms,
    timeline,
    rule_b,
    seed,
    preferred_teachers=None,
    custom_ctx=None,
):
    """Fast O(E) load-balanced constructive hint for CP-SAT warm-start (massive speedup on 0.1 vCPU cloud hosts)."""
    slot_by_pos = timeline['slot_by_pos']
    pos_by_day_period = timeline['pos_by_day_period']
    tue_p8 = pos_by_day_period.get(('Tue', 8))
    prefer_p10 = timeline['max_period'] > 10
    preferred_teachers = preferred_teachers or {}
    blocked_t_pos = custom_ctx['blocked_teacher_pos'] if custom_ctx else {}
    blocked_r_pos = custom_ctx['blocked_room_pos'] if custom_ctx else {}
    g_day_caps = custom_ctx['group_daily_caps'] if custom_ctx else {}
    t_day_caps = custom_ctx['teacher_daily_caps'] if custom_ctx else {}

    non_lunch_per_day = defaultdict(int)
    for meta in slot_by_pos.values():
        if meta['period'] != 5:
            non_lunch_per_day[meta['day']] += 1
    need_daily_cap = any(cnt > 10 for cnt in non_lunch_per_day.values()) or bool(g_day_caps)

    group_total = defaultdict(int)
    for ev in events:
        group_total[ev['group_id']] += ev['length']

    ordered = sorted(
        events,
        key=lambda e: (
            -group_total[e['group_id']],
            len(e['valid_starts']),
            -e['length'],
            len(e['teachers']),
            len(e['rooms']),
        ),
    )

    best_hints = {}
    best_score = (-1, -10**9, -10**9)

    for attempt in range(8):
        rng = random.Random(seed + attempt * 17)
        g_busy = set()
        t_busy = set()
        r_busy = set()
        t_load = defaultdict(int)
        g_day_load = defaultdict(int)
        t_day_load = defaultdict(int)
        hints = {}
        after_10_total = 0

        for ev in ordered:
            starts = list(ev['valid_starts'])
            rng.shuffle(starts)
            if prefer_p10:
                starts.sort(
                    key=lambda pos: max(
                        0, slot_by_pos[pos + ev['length'] - 1]['period'] - 10
                    )
                )
            pref_t = preferred_teachers.get(ev['event_id'])
            c_teachers = sorted(
                ev['teachers'],
                key=lambda t: (0 if t == pref_t else 1, t_load[t], t),
            )
            c_rooms = sorted(ev['rooms'], key=lambda r: (rooms[r]['capacity'], r))

            for pos in starts:
                day = slot_by_pos[pos]['day']
                g_cap = g_day_caps.get((ev['group_id'], day), 10)
                if need_daily_cap and g_day_load[(ev['group_id'], day)] + ev['length'] > g_cap:
                    continue
                span = [pos + k for k in range(ev['length'])]
                if any((ev['group_id'], p) in g_busy for p in span):
                    continue

                chosen_t = None
                for tid in c_teachers:
                    if rule_b and teachers[tid]['role'] == 'Leader' and tue_p8 in span:
                        continue
                    bt = blocked_t_pos.get(tid)
                    if bt and any(p in bt for p in span):
                        continue
                    t_cap = t_day_caps.get((tid, day))
                    if t_cap is not None and t_day_load[(tid, day)] + ev['length'] > t_cap:
                        continue
                    if not any((tid, p) in t_busy for p in span):
                        chosen_t = tid
                        break
                if not chosen_t:
                    continue

                chosen_r = None
                for rid in c_rooms:
                    br = blocked_r_pos.get(rid)
                    if br and any(p in br for p in span):
                        continue
                    if not any((rid, p) in r_busy for p in span):
                        chosen_r = rid
                        break
                if not chosen_r:
                    continue

                for p in span:
                    g_busy.add((ev['group_id'], p))
                    t_busy.add((chosen_t, p))
                    r_busy.add((chosen_r, p))
                after_10_total += max(0, slot_by_pos[pos + ev['length'] - 1]['period'] - 10)
                t_load[chosen_t] += ev['length']
                g_day_load[(ev['group_id'], day)] += ev['length']
                t_day_load[(chosen_t, day)] += ev['length']
                hints[ev['event_id']] = (pos, chosen_t, chosen_r)
                break

        max_t = max(t_load.values(), default=0)
        score = (len(hints), -after_10_total, -max_t)
        if score > best_score:
            best_score = score
            best_hints = hints
        if len(hints) == len(events) and (not prefer_p10 or after_10_total == 0):
            break

    # Canonicalize equal-length sibling hints so start[i] < start[i+1] symmetry-breaking is satisfied
    by_reg_len = defaultdict(list)
    for ev in events:
        if ev['event_id'] in best_hints:
            by_reg_len[(ev['reg_key'], ev['length'])].append(ev['event_id'])
    for eids in by_reg_len.values():
        if len(eids) > 1:
            sorted_vals = sorted((best_hints[eid] for eid in eids), key=lambda v: v[0])
            for eid, val in zip(eids, sorted_vals):
                best_hints[eid] = val

    return best_hints


def _solve_cp_model(
    *,
    events,
    teachers,
    rooms=None,
    timeline,
    rule_b,
    seed,
    time_limit,
    num_workers,
    balance_teachers=True,
    penalize_after_10=False,
    polish_sec=0.35,
    use_warm_start=True,
    custom_ctx=None,
):
    slot_by_pos = timeline['slot_by_pos']
    pos_by_day_period = timeline['pos_by_day_period']
    max_dataset_period = timeline['max_period']

    teacher_lb, preferred_teachers = (
        _compute_teacher_load_bound(events) if balance_teachers else (0, {})
    )

    hints = (
        _build_warm_start_hints(
            events=events,
            teachers=teachers,
            rooms=rooms,
            timeline=timeline,
            rule_b=rule_b,
            seed=seed,
            preferred_teachers=preferred_teachers,
            custom_ctx=custom_ctx,
        )
        if use_warm_start and rooms
        else {}
    )
    complete_hint = len(hints) == len(events) and len(events) > 0

    model = cp_model.CpModel()
    start_vars = {}
    teacher_bools = {}
    room_bools = {}
    event_day_bools = {}
    group_intervals = defaultdict(list)
    teacher_intervals = defaultdict(list)
    room_intervals = defaultdict(list)
    reg_events = defaultdict(list)
    day_load_terms = defaultdict(list)
    teacher_load_terms = defaultdict(list)
    teacher_day_load_terms = defaultdict(list)
    group_p10_vars = defaultdict(list)
    group_demand = defaultdict(int)
    soft_terms = []

    custom_g_caps = custom_ctx['group_daily_caps'] if custom_ctx else {}
    custom_t_caps = custom_ctx['teacher_daily_caps'] if custom_ctx else {}
    capped_teachers = {tid for tid, _ in custom_t_caps.keys()}

    non_lunch_per_day = defaultdict(int)
    for meta in slot_by_pos.values():
        if meta['period'] != 5:
            non_lunch_per_day[meta['day']] += 1
    need_daily_cap = any(cnt > 10 for cnt in non_lunch_per_day.values()) or bool(custom_g_caps)
    need_day_bools = need_daily_cap or penalize_after_10 or bool(custom_t_caps)

    for ev in events:
        eid = ev['event_id']
        L = ev['length']
        gid = ev['group_id']
        hint = hints.get(eid)

        s_var = model.NewIntVarFromDomain(
            cp_model.Domain.FromValues(ev['valid_starts']),
            f'start_{eid}',
        )
        start_vars[eid] = s_var
        reg_events[ev['reg_key']].append(ev)
        if hint:
            model.AddHint(s_var, hint[0])

        g_iv = model.NewFixedSizeIntervalVar(s_var, L, f'g_iv_{eid}')
        group_intervals[gid].append(g_iv)
        group_demand[gid] += L

        if need_day_bools:
            ev_day_bools = []
            hint_day_idx = slot_by_pos[hint[0]]['day_idx'] if hint else None
            p10 = None
            if penalize_after_10 and max_dataset_period > 10:
                p10 = model.NewIntVar(0, max_dataset_period - 10, f'p10_{eid}')
                if hint:
                    h_d_lo = hint_day_idx * timeline['stride']
                    h_end = (hint[0] - h_d_lo) + L
                    model.AddHint(p10, max(0, h_end - 10))
                group_p10_vars[gid].append(p10)
                soft_terms.append(p10 * 100)
            for d_idx, day_name in enumerate(timeline['days']):
                d_lo = d_idx * timeline['stride']
                d_hi = d_lo + max_dataset_period - 1
                in_day = model.NewBoolVar(f'inday_{eid}_{day_name}')
                model.AddLinearConstraint(s_var, d_lo, d_hi).OnlyEnforceIf(in_day)
                if p10 is not None:
                    model.Add(p10 >= s_var - d_lo + L - 10).OnlyEnforceIf(in_day)
                if hint_day_idx is not None:
                    model.AddHint(in_day, 1 if d_idx == hint_day_idx else 0)
                ev_day_bools.append(in_day)
                event_day_bools[(eid, day_name)] = in_day
                if need_daily_cap:
                    day_load_terms[(gid, day_name)].append((in_day, L))
            model.AddExactlyOne(ev_day_bools)

        t_vars = []
        for tid in ev['teachers']:
            b = model.NewBoolVar(f't_{eid}_{tid}')
            teacher_bools[(eid, tid)] = b
            t_vars.append(b)
            t_iv = model.NewOptionalFixedSizeIntervalVar(s_var, L, b, f't_iv_{eid}_{tid}')
            teacher_intervals[tid].append(t_iv)
            teacher_load_terms[tid].append((b, L))
            if hint:
                model.AddHint(b, 1 if tid == hint[1] else 0)
            if tid in capped_teachers:
                for day_name in timeline['days']:
                    if (tid, day_name) in custom_t_caps:
                        in_day = event_day_bools[(eid, day_name)]
                        td_b = model.NewBoolVar(f'tday_{eid}_{tid}_{day_name}')
                        model.Add(b + in_day - 1 <= td_b)
                        if hint:
                            h_day = slot_by_pos[hint[0]]['day']
                            model.AddHint(td_b, 1 if (tid == hint[1] and day_name == h_day) else 0)
                        teacher_day_load_terms[(tid, day_name)].append((td_b, L))
        model.AddExactlyOne(t_vars)

        r_vars = []
        for rid in ev['rooms']:
            b = model.NewBoolVar(f'r_{eid}_{rid}')
            room_bools[(eid, rid)] = b
            r_vars.append(b)
            r_iv = model.NewOptionalFixedSizeIntervalVar(s_var, L, b, f'r_iv_{eid}_{rid}')
            room_intervals[rid].append(r_iv)
            if hint:
                model.AddHint(b, 1 if rid == hint[2] else 0)
        model.AddExactlyOne(r_vars)

    if rule_b:
        tue_p8 = pos_by_day_period.get(('Tue', 8))
        if tue_p8 is not None:
            for tid, tinfo in teachers.items():
                if tinfo['role'] == 'Leader' and tid in teacher_intervals:
                    block_iv = model.NewFixedSizeIntervalVar(tue_p8, 1, f'leader_mtg_{tid}')
                    teacher_intervals[tid].append(block_iv)

    if custom_ctx:
        for tid, pos_set in custom_ctx['blocked_teacher_pos'].items():
            if tid in teacher_intervals:
                for pos in sorted(pos_set):
                    teacher_intervals[tid].append(
                        model.NewFixedSizeIntervalVar(pos, 1, f'c_tblk_{tid}_{pos}')
                    )
        for rid, pos_set in custom_ctx['blocked_room_pos'].items():
            if rid in room_intervals:
                for pos in sorted(pos_set):
                    room_intervals[rid].append(
                        model.NewFixedSizeIntervalVar(pos, 1, f'c_rblk_{rid}_{pos}')
                    )

    for ivs in group_intervals.values():
        if len(ivs) > 1:
            model.AddNoOverlap(ivs)
    for ivs in teacher_intervals.values():
        if len(ivs) > 1:
            model.AddNoOverlap(ivs)
    for ivs in room_intervals.values():
        if len(ivs) > 1:
            model.AddNoOverlap(ivs)

    if need_daily_cap:
        for (gid, day_name), terms in day_load_terms.items():
            cap = custom_g_caps.get((gid, day_name), 10)
            model.Add(sum(var * weight for var, weight in terms) <= cap)

    if custom_t_caps:
        for (tid, day_name), cap in custom_t_caps.items():
            terms = teacher_day_load_terms.get((tid, day_name))
            if terms:
                model.Add(sum(var * weight for var, weight in terms) <= cap)

    if penalize_after_10 and group_p10_vars:
        p10_slot_cap = sum(
            1 for meta in slot_by_pos.values() if meta['period'] != 5 and meta['period'] <= 10
        )
        for gid, p_vars in group_p10_vars.items():
            min_after10 = max(0, group_demand[gid] - p10_slot_cap)
            if min_after10 > 0:
                model.Add(sum(p_vars) >= min_after10)

    if balance_teachers and teacher_load_terms:
        max_t_cap = max(sum(w for _, w in terms) for terms in teacher_load_terms.values())
        max_teacher_load = model.NewIntVar(min(teacher_lb, max_t_cap), max_t_cap, 'soft_max_teacher_load')
        for terms in teacher_load_terms.values():
            model.Add(sum(var * weight for var, weight in terms) <= max_teacher_load)
        if complete_hint:
            hint_t_load = defaultdict(int)
            for ev in events:
                hint_t_load[hints[ev['event_id']][1]] += ev['length']
            model.AddHint(max_teacher_load, max(hint_t_load.values(), default=0))
        soft_terms.append(max_teacher_load)

    for ev_list in reg_events.values():
        if len(ev_list) > 1:
            by_len = defaultdict(list)
            for ev in ev_list:
                by_len[ev['length']].append(ev)
            for same_len_evs in by_len.values():
                if len(same_len_evs) > 1:
                    for i in range(len(same_len_evs) - 1):
                        model.Add(start_vars[same_len_evs[i]['event_id']] < start_vars[same_len_evs[i + 1]['event_id']])

    if soft_terms:
        model.Minimize(sum(soft_terms))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = max(0.5, time_limit)
    # When we already have a complete warm-start hint, 1 worker avoids CFS thread-thrashing
    # on 0.1 vCPU cloud hosts while proving OPTIMAL in ~0.3-0.6s CPU.
    # If the hint is incomplete (tight dataset), use >= 2 workers to engage fj_restart portfolio.
    solver.parameters.num_search_workers = 1 if complete_hint else max(2, num_workers)
    solver.parameters.random_seed = seed

    if soft_terms and polish_sec > 0:
        cb = BoundedPolishCallback(polish_seconds=polish_sec)
        try:
            status_code = solver.Solve(model, cb)
        finally:
            cb.close()
    else:
        status_code = solver.Solve(model)

    status_name = solver.StatusName(status_code)

    if status_name not in ('OPTIMAL', 'FEASIBLE'):
        return status_name, [], []

    out_events = []
    out_rows = []
    for ev in events:
        eid = ev['event_id']
        start_pos = solver.Value(start_vars[eid])
        assigned_teacher = next(
            tid for tid in ev['teachers'] if solver.Value(teacher_bools[(eid, tid)]) == 1
        )
        assigned_room = next(
            rid for rid in ev['rooms'] if solver.Value(room_bools[(eid, rid)]) == 1
        )

        slot_ids = []
        periods = []
        day = slot_by_pos[start_pos]['day']

        for offset in range(ev['length']):
            meta = slot_by_pos[start_pos + offset]
            slot_ids.append(meta['timeslot_id'])
            periods.append(meta['period'])
            out_rows.append({
                'group_id': ev['group_id'],
                'timeslot_id': meta['timeslot_id'],
                'subject_id': ev['subject_id'],
                'teacher_id': assigned_teacher,
                'room_id': assigned_room,
                'day': meta['day'],
                'period': meta['period'],
                'event_id': eid,
            })

        out_events.append({
            'event_id': eid,
            'group_id': ev['group_id'],
            'group_ids': [ev['group_id']],
            'subject_id': ev['subject_id'],
            'teacher_id': assigned_teacher,
            'room_id': assigned_room,
            'day': day,
            'periods': periods,
            'timeslot_ids': slot_ids,
            'length': ev['length'],
            'kind': ev['kind'],
        })

    out_rows.sort(key=lambda r: (r['group_id'], parse_int(r['timeslot_id'], 0)))
    return status_name, out_events, out_rows


def solve_schedule(payload):
    t0 = time.perf_counter()

    tables = payload.get('tables', {})
    rules = payload.get('rules', {}) or {}
    decisions = payload.get('decisions', {}) or {}
    options = payload.get('options', {}) or {}
    custom_constraints = payload.get('customConstraints') or []

    rule_a = bool(rules.get('room.type_match', False))
    rule_b = bool(rules.get('teacher.leader_meeting', False))
    rule_c = bool(rules.get('class.homeroom', False))
    rule_d = bool(rules.get('time.activity_lock', False))
    rule_e = bool(rules.get('block.consecutive_practice', False))
    rules_enabled = {'A': rule_a, 'B': rule_b, 'C': rule_c, 'D': rule_d, 'E': rule_e}

    seed = parse_int(options.get('seed', 1), 1)
    time_limit = float(options.get('timeLimitSec', 60))
    # Enforce >= 4 CP-SAT search workers so OR-Tools enables its fj_restart / no_lp portfolio
    # even on single-vCPU cloud hosts (avoids >60s single-worker stalls on A+B).
    num_workers = max(4, parse_int(options.get('workers', 4), 4))
    polish_sec = float(options.get('polishSec', 2.0))

    teachers_raw = tables.get('teacher', {}).get('rows', [])
    rooms_raw = tables.get('room', {}).get('rows', [])
    groups_raw = tables.get('student_group', {}).get('rows', [])
    teach_raw = tables.get('teach', {}).get('rows', [])
    timeslots_raw = tables.get('timeslot', {}).get('rows', [])
    register_raw = tables.get('register', {}).get('rows', [])
    subjects_raw = tables.get('subject', {}).get('rows', [])

    timeline = build_timeline(timeslots_raw)
    slot_by_pos = timeline['slot_by_pos']
    pos_by_day_period = timeline['pos_by_day_period']

    teachers = {
        str(r.get('teacher_id', '')).strip(): {
            'teacher_id': str(r.get('teacher_id', '')).strip(),
            'teacher_name': str(r.get('teacher_name', '')).strip(),
            'role': str(r.get('role', '')).strip(),
        }
        for r in teachers_raw
        if str(r.get('teacher_id', '')).strip()
    }
    rooms = {
        str(r.get('room_id', '')).strip(): {
            'room_id': str(r.get('room_id', '')).strip(),
            'room_name': str(r.get('room_name', '')).strip(),
            'room_type': str(r.get('room_type', '')).strip(),
            'capacity': parse_int(r.get('capacity'), 0),
        }
        for r in rooms_raw
        if str(r.get('room_id', '')).strip()
    }
    advisor_overrides = decisions.get('advisorMap') or {}
    groups = {}
    for r in groups_raw:
        gid = str(r.get('group_id', '')).strip()
        if gid:
            groups[gid] = {
                'group_id': gid,
                'group_name': str(r.get('group_name', '')).strip(),
                'student_count': parse_int(r.get('student_count'), 0),
                'advisor': str(advisor_overrides.get(gid) or r.get('advisor', '')).strip(),
            }

    subjects = {}
    for r in subjects_raw:
        sid = str(r.get('subject_id', '')).strip()
        if sid:
            th = parse_int(r.get('theory'), 0)
            pr = parse_int(r.get('practice'), 0)
            subjects[sid] = {
                'subject_id': sid,
                'subject_name': str(r.get('subject_name', '')).strip(),
                'theory': th,
                'practice': pr,
                'total': th + pr,
                'credit': parse_int(r.get('credit'), 0),
            }

    eligible_teachers = defaultdict(list)
    seen_teach = set()
    for r in teach_raw:
        tid = str(r.get('teacher_id', '')).strip()
        sid = str(r.get('subject_id', '')).strip()
        if tid in teachers and sid in subjects and (tid, sid) not in seen_teach:
            seen_teach.add((tid, sid))
            eligible_teachers[sid].append(tid)

    valid_starts_cache = {}

    def get_valid_starts(length, max_period_cap=None):
        key = (length, max_period_cap)
        if key in valid_starts_cache:
            return valid_starts_cache[key]
        starts = []
        for pos in sorted(slot_by_pos.keys()):
            ok = True
            day0 = slot_by_pos[pos]['day']
            for offset in range(length):
                meta = slot_by_pos.get(pos + offset)
                if not meta or meta['day'] != day0 or meta['period'] == 5:
                    ok = False
                    break
                if max_period_cap is not None and meta['period'] > max_period_cap:
                    ok = False
                    break
            if ok:
                starts.append(pos)
        valid_starts_cache[key] = starts
        return starts

    custom_ctx = _compile_custom_constraints(custom_constraints, teachers, timeline)

    events_full, diagnostics = _build_events(
        register_raw=register_raw,
        groups=groups,
        subjects=subjects,
        eligible_teachers=eligible_teachers,
        rooms=rooms,
        pos_by_day_period=pos_by_day_period,
        get_valid_starts=get_valid_starts,
        rule_a=rule_a,
        rule_c=rule_c,
        rule_d=rule_d,
        rule_e=rule_e,
        pack_non_mandatory_blocks=True,
        max_period_cap=None,
    )
    if not diagnostics:
        diagnostics.extend(_apply_custom_constraints_to_events(events_full, custom_ctx, timeline))

    if not diagnostics:
        diagnostics.extend(
            _check_pigeonhole_capacities(
                events=events_full,
                timeline=timeline,
                teachers=teachers,
                rules_enabled=rules_enabled,
                max_period_cap=None,
            )
        )

    if diagnostics:
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        return {
            'status': 'INFEASIBLE',
            'solver': 'OR-Tools CP-SAT',
            'strategy': 'block-packed-soft',
            'elapsedMs': elapsed_ms,
            'seed': seed,
            'events': [],
            'rows': [],
            'notices': [],
            'softMetrics': None,
            'diagnosis': diagnostics,
        }

    status_name = 'UNKNOWN'
    out_events = []
    out_rows = []
    strategy = 'block-packed-soft'
    last_events = events_full

    if timeline['max_period'] > 10:
        events_p10, diag_p10 = _build_events(
            register_raw=register_raw,
            groups=groups,
            subjects=subjects,
            eligible_teachers=eligible_teachers,
            rooms=rooms,
            pos_by_day_period=pos_by_day_period,
            get_valid_starts=get_valid_starts,
            rule_a=rule_a,
            rule_c=rule_c,
            rule_d=rule_d,
            rule_e=rule_e,
            pack_non_mandatory_blocks=True,
            max_period_cap=10,
        )
        if not diag_p10:
            diag_p10.extend(_apply_custom_constraints_to_events(events_p10, custom_ctx, timeline))
        if not diag_p10:
            p10_cap_issues = _check_pigeonhole_capacities(
                events=events_p10,
                timeline=timeline,
                teachers=teachers,
                rules_enabled=rules_enabled,
                max_period_cap=10,
            )
        else:
            p10_cap_issues = diag_p10
        if not p10_cap_issues:
            status_name, out_events, out_rows = _solve_cp_model(
                events=events_p10,
                teachers=teachers,
                rooms=rooms,
                timeline=timeline,
                rule_b=rule_b,
                seed=seed,
                time_limit=min(time_limit * 0.35, 15.0),
                num_workers=num_workers,
                balance_teachers=True,
                penalize_after_10=False,
                polish_sec=polish_sec,
                custom_ctx=custom_ctx,
            )

    if status_name not in ('OPTIMAL', 'FEASIBLE'):
        has_relaxed_candidates = any(ev['kind'] == 'packed_block' for ev in events_full)
        remaining = max(1.0, time_limit - (time.perf_counter() - t0))
        stage1_limit = remaining * 0.65 if has_relaxed_candidates else remaining

        status_name, out_events, out_rows = _solve_cp_model(
            events=events_full,
            teachers=teachers,
            rooms=rooms,
            timeline=timeline,
            rule_b=rule_b,
            seed=seed,
            time_limit=stage1_limit,
            num_workers=num_workers,
            balance_teachers=True,
            penalize_after_10=(timeline['max_period'] > 10),
            polish_sec=polish_sec,
            custom_ctx=custom_ctx,
        )
        strategy = 'block-packed-soft'
        last_events = events_full

        # Only relax non-mandatory blocks into Stage 2 if Stage 1 proved INFEASIBLE
        # (never drop a valid block model into 270-unit fallback just because of a slow host CPU).
        if status_name == 'INFEASIBLE' and has_relaxed_candidates:
            remaining = max(1.0, time_limit - (time.perf_counter() - t0))
            events_relaxed, _ = _build_events(
                register_raw=register_raw,
                groups=groups,
                subjects=subjects,
                eligible_teachers=eligible_teachers,
                rooms=rooms,
                pos_by_day_period=pos_by_day_period,
                get_valid_starts=get_valid_starts,
                rule_a=rule_a,
                rule_c=rule_c,
                rule_d=rule_d,
                rule_e=rule_e,
                pack_non_mandatory_blocks=False,
                max_period_cap=None,
            )
            diag_relaxed = _apply_custom_constraints_to_events(events_relaxed, custom_ctx, timeline)
            if not diag_relaxed:
                status_name, out_events, out_rows = _solve_cp_model(
                    events=events_relaxed,
                    teachers=teachers,
                    rooms=rooms,
                    timeline=timeline,
                    rule_b=rule_b,
                    seed=seed,
                    time_limit=remaining,
                    num_workers=num_workers,
                    balance_teachers=False,
                    penalize_after_10=False,
                    polish_sec=0,
                    custom_ctx=custom_ctx,
                )
            strategy = 'relaxed-unit-fallback'
            last_events = events_relaxed

    if status_name not in ('OPTIMAL', 'FEASIBLE'):
        if status_name == 'INFEASIBLE':
            diag = _diagnose_combinatorial_infeasibility(
                events=last_events,
                teachers=teachers,
                rooms=rooms,
                groups=groups,
                subjects=subjects,
                eligible_teachers=eligible_teachers,
                register_raw=register_raw,
                timeline=timeline,
                rules_enabled=rules_enabled,
                pos_by_day_period=pos_by_day_period,
                get_valid_starts=get_valid_starts,
                seed=seed,
                num_workers=num_workers,
            )
        else:
            active_rules = [k for k, v in rules_enabled.items() if v]
            diag = [
                make_diag(
                    f'SOLVER_{status_name}',
                    f'หมดเวลาค้นหา ({time_limit} วินาที) โดยยังไม่ได้ข้อสรุป (UNKNOWN)',
                    {'enabledRules': active_rules, 'timeLimitSec': time_limit, 'seed': seed},
                    'เพิ่มเวลาค้นหา (timeLimitSec), เปลี่ยนค่า seed, หรือทดลองปิดเงื่อนไขพิเศษบางข้อเพื่อลดความซับซ้อน',
                )
            ]

        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        return {
            'status': status_name,
            'solver': 'OR-Tools CP-SAT',
            'strategy': strategy,
            'elapsedMs': elapsed_ms,
            'seed': seed,
            'events': [],
            'rows': [],
            'notices': [],
            'softMetrics': None,
            'diagnosis': diag,
        }

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    notices, soft_metrics = _build_explainable_notices(
        out_rows=out_rows,
        out_events=out_events,
        timeline=timeline,
        rules_enabled=rules_enabled,
        strategy=strategy,
    )

    return {
        'status': status_name,
        'solver': 'OR-Tools CP-SAT',
        'strategy': strategy,
        'elapsedMs': elapsed_ms,
        'seed': seed,
        'events': out_events,
        'rows': out_rows,
        'notices': notices,
        'softMetrics': soft_metrics,
        'diagnosis': [],
    }


def main():
    raw = sys.stdin.read()
    payload = json.loads(raw)
    result = solve_schedule(payload)
    sys.stdout.write(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
