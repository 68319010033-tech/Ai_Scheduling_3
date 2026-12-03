import json
import random
import sys
import time
from collections import defaultdict
from solve import build_timeline, parse_int


def solve_greedy_baseline(payload):
    """
    Simple constructive Greedy Heuristic baseline (first-fit with most-constrained-first ordering)
    used as a benchmark comparison against OR-Tools CP-SAT for the AI60-03 AI rubric.
    """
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
    rng = random.Random(seed)

    teachers = {
        str(r['teacher_id']).strip(): {
            'teacher_id': str(r['teacher_id']).strip(),
            'role': str(r.get('role', '')).strip(),
        }
        for r in tables.get('teacher', {}).get('rows', [])
        if str(r.get('teacher_id', '')).strip()
    }
    rooms = {
        str(r['room_id']).strip(): {
            'room_id': str(r['room_id']).strip(),
            'room_type': str(r.get('room_type', '')).strip(),
            'capacity': parse_int(r.get('capacity'), 0),
        }
        for r in tables.get('room', {}).get('rows', [])
        if str(r.get('room_id', '')).strip()
    }
    advisor_overrides = decisions.get('advisorMap') or {}
    groups = {
        str(r['group_id']).strip(): {
            'group_id': str(r['group_id']).strip(),
            'student_count': parse_int(r.get('student_count'), 0),
            'advisor': str(advisor_overrides.get(str(r['group_id']).strip()) or r.get('advisor', '')).strip(),
        }
        for r in tables.get('student_group', {}).get('rows', [])
        if str(r.get('group_id', '')).strip()
    }
    subjects = {}
    for r in tables.get('subject', {}).get('rows', []):
        sid = str(r.get('subject_id', '')).strip()
        if sid:
            th = parse_int(r.get('theory'), 0)
            pr = parse_int(r.get('practice'), 0)
            subjects[sid] = {'subject_id': sid, 'theory': th, 'practice': pr, 'total': th + pr}

    eligible_teachers = defaultdict(list)
    for r in tables.get('teach', {}).get('rows', []):
        tid = str(r.get('teacher_id', '')).strip()
        sid = str(r.get('subject_id', '')).strip()
        if tid in teachers and sid in subjects and tid not in eligible_teachers[sid]:
            eligible_teachers[sid].append(tid)

    timeline = build_timeline(tables.get('timeslot', {}).get('rows', []))
    slot_by_pos = timeline['slot_by_pos']
    pos_by_day_period = timeline['pos_by_day_period']
    tue_p8 = pos_by_day_period.get(('Tue', 8))

    def valid_starts(length):
        out = []
        for pos in sorted(slot_by_pos.keys()):
            day0 = slot_by_pos[pos]['day']
            if all(
                (pos + k) in slot_by_pos
                and slot_by_pos[pos + k]['day'] == day0
                and slot_by_pos[pos + k]['period'] != 5
                for k in range(length)
            ):
                out.append(pos)
        return out

    # Build task list
    tasks = []
    for reg in tables.get('register', {}).get('rows', []):
        gid = str(reg.get('group_id', '')).strip()
        sid = str(reg.get('subject_id', '')).strip()
        if gid not in groups or sid not in subjects:
            continue
        group = groups[gid]
        subj = subjects[sid]
        total = subj['total']

        c_teachers = list(eligible_teachers.get(sid, []))
        if rule_c and sid == 'HR01':
            c_teachers = [group['advisor']] if group['advisor'] in c_teachers else []

        c_rooms = [
            rid for rid, rm in rooms.items()
            if rm['capacity'] >= group['student_count']
            and (
                not rule_a
                or sid in ('HR01', 'ACT01')
                or rm['room_type'] == ('Lab' if subj['practice'] > 0 else 'Theory')
            )
        ]

        if rule_d and sid == 'ACT01':
            wed_p8 = pos_by_day_period.get(('Wed', 8))
            starts = [wed_p8] if wed_p8 is not None else []
            tasks.append((gid, sid, total, starts, c_teachers, c_rooms))
        elif rule_e and subj['practice'] > 0 and sid != 'ACT01':
            tasks.append((gid, sid, total, valid_starts(total), c_teachers, c_rooms))
        else:
            s1 = valid_starts(1)
            for _ in range(total):
                tasks.append((gid, sid, 1, s1, c_teachers, c_rooms))

    # Order tasks: fewer valid starts first, then longer blocks first, then larger groups first
    tasks.sort(key=lambda t: (len(t[3]), -t[2], len(t[4]), len(t[5]), -groups[t[0]]['student_count']))

    group_busy = set()
    teacher_busy = set()
    room_busy = set()
    group_day_count = defaultdict(int)

    rows = []
    unscheduled = 0

    for gid, sid, length, starts, c_teachers, c_rooms in tasks:
        placed = False
        candidate_starts = list(starts)
        rng.shuffle(candidate_starts)
        # Try smallest sufficient room first to save big rooms
        ordered_rooms = sorted(c_rooms, key=lambda r: rooms[r]['capacity'])

        for pos in candidate_starts:
            day = slot_by_pos[pos]['day']
            if group_day_count[(gid, day)] + length > 10:
                continue
            span = [pos + k for k in range(length)]
            if any((gid, p) in group_busy for p in span):
                continue

            chosen_t = None
            for tid in c_teachers:
                if rule_b and teachers[tid]['role'] == 'Leader' and tue_p8 in span:
                    continue
                if not any((tid, p) in teacher_busy for p in span):
                    chosen_t = tid
                    break
            if not chosen_t:
                continue

            chosen_r = None
            for rid in ordered_rooms:
                if not any((rid, p) in room_busy for p in span):
                    chosen_r = rid
                    break
            if not chosen_r:
                continue

            for p in span:
                group_busy.add((gid, p))
                teacher_busy.add((chosen_t, p))
                room_busy.add((chosen_r, p))
                meta = slot_by_pos[p]
                rows.append({
                    'group_id': gid,
                    'timeslot_id': meta['timeslot_id'],
                    'subject_id': sid,
                    'teacher_id': chosen_t,
                    'room_id': chosen_r,
                    'day': meta['day'],
                    'period': meta['period'],
                })
            group_day_count[(gid, day)] += length
            placed = True
            break

        if not placed:
            unscheduled += length

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    return {
        'status': 'FEASIBLE' if unscheduled == 0 else 'PARTIAL',
        'solver': 'Greedy Heuristic Baseline',
        'elapsedMs': elapsed_ms,
        'seed': seed,
        'scheduledPeriods': len(rows),
        'unscheduledPeriods': unscheduled,
        'rows': rows,
    }


def main():
    raw = sys.stdin.read()
    payload = json.loads(raw)
    result = solve_greedy_baseline(payload)
    sys.stdout.write(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
