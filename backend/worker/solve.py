import json
import sys
import time
from collections import defaultdict
from ortools.sat.python import cp_model


DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']


def parse_int(val, default=0):
    try:
        return int(str(val).strip())
    except Exception:
        return default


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
    stride = max_period + 3  # gap between days prevents cross-day intervals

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
            diagnostics.append({
                'code': 'INVALID_REGISTRATION',
                'message': f'ไม่พบกลุ่ม {gid} หรือวิชา {sid} ในข้อมูลหลัก',
            })
            continue

        group = groups[gid]
        subj = subjects[sid]
        total = subj['total']
        if total <= 0:
            diagnostics.append({
                'code': 'ZERO_PERIOD_SUBJECT',
                'message': f'วิชา {sid} มีจำนวนคาบรวม 0 คาบ',
            })
            continue

        # Eligible teachers (H6 + optional C)
        cand_teachers = list(eligible_teachers.get(sid, []))
        if rule_c and sid == 'HR01':
            adv = group['advisor']
            if adv in cand_teachers:
                cand_teachers = [adv]
            else:
                diagnostics.append({
                    'code': 'ADVISOR_NOT_ELIGIBLE_FOR_HR01',
                    'message': f'กลุ่ม {gid} ครูที่ปรึกษา {adv} ไม่มีสิทธิ์สอน HR01 ใน teach.csv (เงื่อนไข C + H6)',
                    'groupId': gid,
                    'subjectId': sid,
                    'advisor': adv,
                })
                cand_teachers = []

        if not cand_teachers:
            diagnostics.append({
                'code': 'NO_ELIGIBLE_TEACHER',
                'message': f'ไม่มีครูที่มีสิทธิ์สอนวิชา {sid} ให้กลุ่ม {gid}',
                'groupId': gid,
                'subjectId': sid,
            })

        # Eligible rooms (H7 + optional A)
        cand_rooms = []
        for rid, room in rooms.items():
            if room['capacity'] < group['student_count']:
                continue
            if rule_a and sid not in ('HR01', 'ACT01'):
                needed_type = 'Lab' if subj['practice'] > 0 else 'Theory'
                if room['room_type'] != needed_type:
                    continue
            cand_rooms.append(rid)

        if not cand_rooms:
            diagnostics.append({
                'code': 'NO_ELIGIBLE_ROOM',
                'message': f'ไม่มีห้องเรียนที่รองรับกลุ่ม {gid} ({group["student_count"]} คน) สำหรับวิชา {sid}',
                'groupId': gid,
                'subjectId': sid,
            })

        # Block decomposition:
        # 1. Mandatory activity block (D)
        # 2. Mandatory consecutive practice block (E)
        # 3. Optional contiguous packing in Stage 1 (relaxed to unit events in Stage 2 if needed)
        if rule_d and sid == 'ACT01':
            wed_p8 = pos_by_day_period.get(('Wed', 8))
            wed_p9 = pos_by_day_period.get(('Wed', 9))
            if wed_p8 is None or wed_p9 is None or wed_p9 != wed_p8 + 1 or total != 2:
                diagnostics.append({
                    'code': 'ACTIVITY_SLOT_UNAVAILABLE',
                    'message': f'ไม่สามารถล็อก ACT01 วันพุธ คาบ 8–9 สำหรับกลุ่ม {gid} (total={total})',
                    'groupId': gid,
                    'subjectId': sid,
                })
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
            starts = get_valid_starts(total)
            if not starts:
                diagnostics.append({
                    'code': 'NO_CONSECUTIVE_BLOCK_SLOT',
                    'message': f'ไม่มีช่วงเวลาติดกันยาว {total} คาบที่ไม่ข้ามคาบพักสำหรับวิชา {sid}',
                    'groupId': gid,
                    'subjectId': sid,
                })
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
        elif pack_non_mandatory_blocks and total > 1 and len(get_valid_starts(total)) > 0:
            events.append({
                'event_id': f'ev_{gid}_{sid}_pack',
                'group_id': gid,
                'subject_id': sid,
                'length': total,
                'valid_starts': get_valid_starts(total),
                'teachers': cand_teachers,
                'rooms': cand_rooms,
                'kind': 'packed_block',
                'reg_key': (gid, sid),
            })
        else:
            starts = get_valid_starts(1)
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


def _solve_cp_model(*, events, teachers, timeline, rule_b, seed, time_limit, num_workers):
    slot_by_pos = timeline['slot_by_pos']
    pos_by_day_period = timeline['pos_by_day_period']

    model = cp_model.CpModel()
    start_vars = {}
    teacher_bools = {}
    room_bools = {}
    group_intervals = defaultdict(list)
    teacher_intervals = defaultdict(list)
    room_intervals = defaultdict(list)
    reg_events = defaultdict(list)
    day_load_terms = defaultdict(list)

    non_lunch_per_day = defaultdict(int)
    for meta in slot_by_pos.values():
        if meta['period'] != 5:
            non_lunch_per_day[meta['day']] += 1
    need_daily_cap = any(cnt > 10 for cnt in non_lunch_per_day.values())

    for ev in events:
        eid = ev['event_id']
        L = ev['length']
        gid = ev['group_id']

        s_var = model.NewIntVarFromDomain(
            cp_model.Domain.FromValues(ev['valid_starts']),
            f'start_{eid}',
        )
        start_vars[eid] = s_var
        reg_events[ev['reg_key']].append(ev)

        g_iv = model.NewFixedSizeIntervalVar(s_var, L, f'g_iv_{eid}')
        group_intervals[gid].append(g_iv)

        if need_daily_cap:
            ev_day_bools = []
            for d_idx, day_name in enumerate(timeline['days']):
                d_lo = d_idx * timeline['stride']
                d_hi = d_lo + timeline['max_period'] - 1
                in_day = model.NewBoolVar(f'inday_{eid}_{day_name}')
                model.AddLinearConstraint(s_var, d_lo, d_hi).OnlyEnforceIf(in_day)
                ev_day_bools.append(in_day)
                day_load_terms[(gid, day_name)].append((in_day, L))
            model.AddExactlyOne(ev_day_bools)

        # Teacher assignment + NoOverlap (H4 + H6)
        t_vars = []
        for tid in ev['teachers']:
            b = model.NewBoolVar(f't_{eid}_{tid}')
            teacher_bools[(eid, tid)] = b
            t_vars.append(b)
            t_iv = model.NewOptionalFixedSizeIntervalVar(s_var, L, b, f't_iv_{eid}_{tid}')
            teacher_intervals[tid].append(t_iv)
        model.AddExactlyOne(t_vars)

        # Room assignment + NoOverlap (H5 + H7 + A)
        r_vars = []
        for rid in ev['rooms']:
            b = model.NewBoolVar(f'r_{eid}_{rid}')
            room_bools[(eid, rid)] = b
            r_vars.append(b)
            r_iv = model.NewOptionalFixedSizeIntervalVar(s_var, L, b, f'r_iv_{eid}_{rid}')
            room_intervals[rid].append(r_iv)
        model.AddExactlyOne(r_vars)

    # Rule B: Leader meeting Tue P8
    if rule_b:
        tue_p8 = pos_by_day_period.get(('Tue', 8))
        if tue_p8 is not None:
            for tid, tinfo in teachers.items():
                if tinfo['role'] == 'Leader' and tid in teacher_intervals:
                    block_iv = model.NewFixedSizeIntervalVar(tue_p8, 1, f'leader_mtg_{tid}')
                    teacher_intervals[tid].append(block_iv)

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
        for terms in day_load_terms.values():
            model.Add(sum(var * weight for var, weight in terms) <= 10)

    # Symmetry breaking for split unit events of the same (group, subject)
    for ev_list in reg_events.values():
        if len(ev_list) > 1:
            for i in range(len(ev_list) - 1):
                model.Add(start_vars[ev_list[i]['event_id']] < start_vars[ev_list[i + 1]['event_id']])

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = max(0.5, time_limit)
    solver.parameters.num_search_workers = num_workers
    solver.parameters.random_seed = seed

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

    rule_a = bool(rules.get('room.type_match', False))
    rule_b = bool(rules.get('teacher.leader_meeting', False))
    rule_c = bool(rules.get('class.homeroom', False))
    rule_d = bool(rules.get('time.activity_lock', False))
    rule_e = bool(rules.get('block.consecutive_practice', False))

    seed = parse_int(options.get('seed', 1), 1)
    time_limit = float(options.get('timeLimitSec', 60))
    num_workers = max(1, parse_int(options.get('workers', 4), 4))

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

    valid_starts_by_len = {}

    def get_valid_starts(length):
        if length in valid_starts_by_len:
            return valid_starts_by_len[length]
        starts = []
        for pos in sorted(slot_by_pos.keys()):
            ok = True
            day0 = slot_by_pos[pos]['day']
            for offset in range(length):
                meta = slot_by_pos.get(pos + offset)
                if not meta or meta['day'] != day0 or meta['period'] == 5:
                    ok = False
                    break
            if ok:
                starts.append(pos)
        valid_starts_by_len[length] = starts
        return starts

    # Stage 1: Fast block-packed CP-SAT (packs multi-period subjects into contiguous blocks)
    events_packed, diagnostics = _build_events(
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
    )

    if diagnostics:
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        return {
            'status': 'INFEASIBLE',
            'solver': 'OR-Tools CP-SAT',
            'strategy': 'block-packed',
            'elapsedMs': elapsed_ms,
            'seed': seed,
            'events': [],
            'rows': [],
            'diagnosis': diagnostics,
        }

    has_relaxed_candidates = any(ev['kind'] == 'packed_block' for ev in events_packed)
    stage1_limit = min(time_limit * 0.5, 10.0) if has_relaxed_candidates else time_limit

    status_name, out_events, out_rows = _solve_cp_model(
        events=events_packed,
        teachers=teachers,
        timeline=timeline,
        rule_b=rule_b,
        seed=seed,
        time_limit=stage1_limit,
        num_workers=num_workers,
    )
    strategy = 'block-packed'

    # Stage 2: Automatic relaxation fallback ONLY if Stage 1 failed and non-mandatory blocks exist
    if status_name not in ('OPTIMAL', 'FEASIBLE') and has_relaxed_candidates:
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
        )
        status_name, out_events, out_rows = _solve_cp_model(
            events=events_relaxed,
            teachers=teachers,
            timeline=timeline,
            rule_b=rule_b,
            seed=seed,
            time_limit=remaining,
            num_workers=num_workers,
        )
        strategy = 'relaxed-unit-fallback'

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)

    if status_name not in ('OPTIMAL', 'FEASIBLE'):
        return {
            'status': status_name,
            'solver': 'OR-Tools CP-SAT',
            'strategy': strategy,
            'elapsedMs': elapsed_ms,
            'seed': seed,
            'events': [],
            'rows': [],
            'diagnosis': [
                {
                    'code': f'SOLVER_{status_name}',
                    'message': (
                        'ไม่พบตารางที่สอดคล้องกับเงื่อนไขทั้งหมดพร้อมกันได้ (INFEASIBLE)'
                        if status_name == 'INFEASIBLE'
                        else 'หมดเวลาค้นหาโดยยังไม่ได้ข้อสรุป (UNKNOWN) ลองเพิ่มเวลาหรือเปลี่ยน seed'
                    ),
                }
            ],
        }

    return {
        'status': status_name,
        'solver': 'OR-Tools CP-SAT',
        'strategy': strategy,
        'elapsedMs': elapsed_ms,
        'seed': seed,
        'events': out_events,
        'rows': out_rows,
        'diagnosis': [],
    }


def main():
    raw = sys.stdin.read()
    payload = json.loads(raw)
    result = solve_schedule(payload)
    sys.stdout.write(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
