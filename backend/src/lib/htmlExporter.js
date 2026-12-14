import { DAY_ORDER } from './datasetService.js'

const DAY_TH = {
  Mon: 'จันทร์',
  Tue: 'อังคาร',
  Wed: 'พุธ',
  Thu: 'พฤหัสบดี',
  Fri: 'ศุกร์',
}

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function toInt(val) {
  const n = Number.parseInt(String(val ?? '').trim(), 10)
  return Number.isNaN(n) ? 0 : n
}

/**
 * Render a clean, self-contained Thai printable HTML timetable (print -> Save as PDF)
 * showing summary metadata, independent validation status, KPIs, and Group/Teacher/Room grids.
 */
export function renderScheduleHtml({
  schedule,
  enrichedRows,
  lookups = null,
  activeFilter = null,
  validation,
  analytics,
  view = 'all',
}) {
  const tables = schedule.datasetSnapshot?.tables || {}
  const timeslots = tables.timeslot?.rows || []
  const teacherMap = new Map(
    (lookups?.teachers || tables.teacher?.rows || []).map((t) => [
      String(t.teacher_id || '').trim(),
      t,
    ])
  )
  const allGroups = (lookups?.groups || tables.student_group?.rows || []).map((g) => {
    const gid = String(g.group_id || '').trim()
    const advisorId = String(g.advisor_id || g.advisor || '').trim()
    const advisorName =
      String(g.advisor_name || '').trim() ||
      String(teacherMap.get(advisorId)?.teacher_name || '').trim()
    return {
      ...g,
      group_id: gid,
      advisor_id: advisorId,
      advisor_name: advisorName,
    }
  })
  const matchedSet = activeFilter?.matchedGroupIds
    ? new Set(activeFilter.matchedGroupIds.map(String))
    : null
  const groupsToRender = matchedSet
    ? allGroups.filter((g) => matchedSet.has(g.group_id))
    : allGroups
  const advisedByTeacher = new Map()
  for (const g of allGroups) {
    if (!g.advisor_id) continue
    if (!advisedByTeacher.has(g.advisor_id)) advisedByTeacher.set(g.advisor_id, [])
    advisedByTeacher.get(g.advisor_id).push(g)
  }

  const formatAdvisorLabel = (advisorId, advisorName) => {
    if (!advisorId && !advisorName) return '-'
    return advisorName ? `${advisorId} — ${advisorName}` : advisorId
  }

  const daysPresent = [...new Set(timeslots.map((s) => String(s.day || '').trim()).filter(Boolean))]
  const days = daysPresent.sort((a, b) => {
    const ia = DAY_ORDER.indexOf(a)
    const ib = DAY_ORDER.indexOf(b)
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) || a.localeCompare(b)
  })

  const periodSet = new Map()
  for (const ts of timeslots) {
    const p = toInt(ts.period)
    if (p > 0 && !periodSet.has(p)) {
      periodSet.set(p, {
        period: p,
        start: String(ts.start || '').trim(),
        end: String(ts.end || '').trim(),
      })
    }
  }
  const periods = [...periodSet.values()].sort((a, b) => a.period - b.period)

  const renderGridTable = (title, subtitle, entityRows, cellRenderer) => {
    const cellMap = new Map()
    for (const r of entityRows) {
      cellMap.set(`${r.day}::${r.period}`, r)
    }

    const headCols = periods
      .map(
        (p) =>
          `<th class="${p.period === 5 ? 'lunch-col' : ''}">คาบ ${p.period}<div class="time">${esc(p.start)}–${esc(p.end)}</div></th>`
      )
      .join('')

    const bodyRows = days
      .map((day) => {
        const cols = periods
          .map((p) => {
            if (p.period === 5) {
              return `<td class="lunch-cell">พักกลางวัน</td>`
            }
            const item = cellMap.get(`${day}::${p.period}`)
            if (!item) return `<td class="empty-cell"></td>`
            return `<td class="filled-cell">${cellRenderer(item)}</td>`
          })
          .join('')
        return `<tr><th class="day-col">${esc(DAY_TH[day] || day)}<div class="day-en">${esc(day)}</div></th>${cols}</tr>`
      })
      .join('')

    return `
      <section class="timetable-block">
        <h3>${esc(title)}</h3>
        <div class="subtitle">${esc(subtitle)}</div>
        <table class="grid">
          <thead><tr><th class="day-col">วัน / คาบ</th>${headCols}</tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </section>
    `
  }

  const sections = []
  const want = String(view || 'all').toLowerCase()

  if (want === 'all' || want === 'group') {
    const groupHtml = groupsToRender
      .map((g) => {
        const gid = g.group_id
        const gRows = enrichedRows.filter((r) => r.group_id === gid)
        const advisorText = formatAdvisorLabel(g.advisor_id, g.advisor_name)
        return renderGridTable(
          `ตารางเรียนกลุ่ม ${gid} — ${g.group_name || ''}`,
          `จำนวนผู้เรียน ${g.student_count} คน · ครูที่ปรึกษา ${advisorText} · รวม ${gRows.length} คาบ/สัปดาห์`,
          gRows,
          (r) =>
            `<div class="code">${esc(r.subject_id)}</div><div class="name">${esc(r.subject_name)}</div><div class="meta">${esc(r.teacher_id)} · ${esc(r.room_id)}</div>`
        )
      })
      .join('')
    sections.push(`<h2 class="section-title">1. ตารางเรียนตามกลุ่มเรียน (Student Groups)</h2>${groupHtml}`)
  }

  if (want === 'advisor') {
    const byAdvisor = new Map()
    for (const g of groupsToRender) {
      const key = g.advisor_id || '(ไม่ระบุครูที่ปรึกษา)'
      if (!byAdvisor.has(key)) {
        byAdvisor.set(key, {
          advisorId: g.advisor_id,
          advisorName: g.advisor_name,
          groups: [],
        })
      }
      byAdvisor.get(key).groups.push(g)
    }
    const advisorHtml = [...byAdvisor.values()]
      .sort((a, b) => a.advisorId.localeCompare(b.advisorId))
      .map((bucket) => {
        const heading = formatAdvisorLabel(bucket.advisorId, bucket.advisorName)
        const cards = bucket.groups
          .map((g) => {
            const gRows = enrichedRows.filter((r) => r.group_id === g.group_id)
            return renderGridTable(
              `กลุ่ม ${g.group_id} — ${g.group_name || ''}`,
              `จำนวนผู้เรียน ${g.student_count} คน · ครูที่ปรึกษา ${heading} · รวม ${gRows.length} คาบ/สัปดาห์`,
              gRows,
              (r) =>
                `<div class="code">${esc(r.subject_id)}</div><div class="name">${esc(r.subject_name)}</div><div class="meta">${esc(r.teacher_id)} · ${esc(r.room_id)}</div>`
            )
          })
          .join('')
        return `<h3 class="advisor-group-heading">ครูที่ปรึกษา: ${esc(heading)} (${bucket.groups.length} กลุ่ม)</h3>${cards}`
      })
      .join('')
    sections.push(`<h2 class="section-title">ตารางเรียนตามครูที่ปรึกษา (By Advisor)</h2>${advisorHtml}`)
  }

  if (want === 'all' || want === 'teacher') {
    const teachers = tables.teacher?.rows || []
    const teacherHtml = teachers
      .map((t) => {
        const tid = String(t.teacher_id || '').trim()
        const tRows = enrichedRows.filter((r) => r.teacher_id === tid)
        if (tRows.length === 0) return ''
        const advised = advisedByTeacher.get(tid) || []
        const advisedSuffix = advised.length
          ? ` · ครูที่ปรึกษากลุ่ม: ${advised.map((g) => g.group_id).join(', ')}`
          : ''
        return renderGridTable(
          `ตารางสอน ${tid} — ${t.teacher_name || ''} (${t.role || ''})`,
          `ภาระงานสอนรวม ${tRows.length} คาบ/สัปดาห์${advisedSuffix}`,
          tRows,
          (r) =>
            `<div class="code">${esc(r.subject_id)}</div><div class="name">${esc(r.subject_name)}</div><div class="meta">${esc(r.group_id)} · ${esc(r.room_id)}</div>`
        )
      })
      .filter(Boolean)
      .join('')
    sections.push(`<h2 class="section-title">2. ตารางสอนตามครูผู้สอน (Teachers)</h2>${teacherHtml}`)
  }

  if (want === 'all' || want === 'room') {
    const rooms = tables.room?.rows || []
    const roomHtml = rooms
      .map((rm) => {
        const rid = String(rm.room_id || '').trim()
        const rRows = enrichedRows.filter((r) => r.room_id === rid)
        if (rRows.length === 0) return ''
        return renderGridTable(
          `ตารางการใช้ห้อง ${rid} — ${rm.room_name || ''}`,
          `ประเภท ${rm.room_type} · ความจุ ${rm.capacity} ที่นั่ง · ใช้งาน ${rRows.length} คาบ/สัปดาห์`,
          rRows,
          (r) =>
            `<div class="code">${esc(r.subject_id)}</div><div class="name">${esc(r.group_id)}</div><div class="meta">${esc(r.teacher_id)}</div>`
        )
      })
      .filter(Boolean)
      .join('')
    sections.push(`<h2 class="section-title">3. ตารางการใช้ห้องเรียน (Rooms)</h2>${roomHtml}`)
  }

  const enabledCodes = (schedule.enabledCodes || []).length
    ? schedule.enabledCodes.join(', ')
    : 'Baseline (H1–H8 เท่านั้น)'

  const rulesTableRows = (validation?.rules || [])
    .filter((r) => r.enabled)
    .map(
      (r) =>
        `<tr><td><strong>${esc(r.code)}</strong></td><td>${esc(r.nameTh)}</td><td class="${r.passed ? 'ok' : 'bad'}">${r.passed ? 'ผ่าน' : `ไม่ผ่าน (${r.violations})`}</td></tr>`
    )
    .join('')

  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>ตารางเรียนและตารางสอน — ${esc(schedule.name)}</title>
  <style>
    body { font-family: "Sarabun", "Noto Sans Thai", "Segoe UI", sans-serif; color: #111827; margin: 20px; font-size: 13px; }
    .toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 2px solid #e5e7eb; }
    .btn-print { background: #1d4ed8; color: #fff; border: none; padding: 8px 16px; border-radius: 6px; cursor: pointer; font-size: 14px; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-weight: 600; font-size: 12px; }
    .badge.ok { background: #dcfce7; color: #166534; }
    .badge.bad { background: #fee2e2; color: #991b1b; }
    .summary-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; margin-bottom: 16px; }
    .card { border: 1px solid #d1d5db; border-radius: 8px; padding: 10px 12px; background: #f9fafb; }
    .card .label { font-size: 11px; color: #6b7280; }
    .card .val { font-size: 16px; font-weight: 700; margin-top: 2px; }
    table.rules { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
    table.rules th, table.rules td { border: 1px solid #d1d5db; padding: 5px 8px; text-align: left; }
    table.rules th { background: #f3f4f6; }
    .ok { color: #166534; font-weight: 600; }
    .bad { color: #991b1b; font-weight: 600; }
    .section-title { margin-top: 24px; border-bottom: 2px solid #059669; padding-bottom: 4px; color: #065f46; }
    .advisor-group-heading { margin: 18px 0 6px; padding: 6px 10px; background: #ecfdf5; border-left: 4px solid #059669; color: #064e3b; font-size: 14px; }
    .filter-banner { margin-bottom: 14px; padding: 8px 12px; border-radius: 8px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; font-weight: 600; font-size: 12px; }
    .timetable-block { margin-bottom: 22px; page-break-inside: avoid; }
    .timetable-block h3 { margin: 10px 0 2px; font-size: 15px; }
    .subtitle { color: #4b5563; font-size: 12px; margin-bottom: 6px; }
    table.grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
    table.grid th, table.grid td { border: 1px solid #9ca3af; padding: 4px; text-align: center; vertical-align: middle; font-size: 11px; }
    table.grid thead th { background: #eff6ff; font-weight: 600; }
    table.grid .time { font-weight: 400; font-size: 10px; color: #4b5563; }
    table.grid .day-col { width: 72px; background: #f3f4f6; font-weight: 600; }
    table.grid .day-en { font-size: 10px; color: #6b7280; font-weight: 400; }
    table.grid .lunch-col { background: #fef3c7 !important; width: 58px; }
    table.grid .lunch-cell { background: #fffbeb; color: #92400e; font-size: 10px; }
    table.grid .filled-cell { background: #ffffff; }
    table.grid .empty-cell { background: #f9fafb; }
    .code { font-weight: 700; color: #1e3a8a; }
    .name { font-size: 10px; color: #111827; line-height: 1.2; margin: 2px 0; }
    .meta { font-size: 10px; color: #4b5563; }
    @media print {
      .no-print { display: none !important; }
      body { margin: 8mm; }
      .section-title { page-break-before: always; }
      .section-title:first-of-type { page-break-before: auto; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div>
      <h1 style="margin:0;font-size:20px;">${esc(schedule.name)}</h1>
      <div style="color:#4b5563;margin-top:4px;">
        Solver: ${esc(schedule.solver)} (${esc(schedule.solverStatus)}) · Seed: ${esc(schedule.seed ?? 1)} · เวลาคำนวณ ${esc(schedule.elapsedMs)} ms · เงื่อนไข: ${esc(enabledCodes)}
        <span class="badge ${validation?.valid ? 'ok' : 'bad'}">${validation?.valid ? 'ผ่านการตรวจสอบ 100% (0 ข้อผิดพลาด)' : `พบข้อผิดพลาด ${validation?.totalViolations ?? 0} ข้อ`}</span>
      </div>
    </div>
    <button class="btn-print no-print" onclick="window.print()">พิมพ์ / บันทึกเป็น PDF</button>
  </div>
  ${
    activeFilter?.advisorId
      ? `<div class="filter-banner">กรองตามครูที่ปรึกษา: ${esc(formatAdvisorLabel(activeFilter.advisorId, activeFilter.advisorName))} (กลุ่มเรียน: ${esc((activeFilter.matchedGroupIds || []).join(', ') || '-')})</div>`
      : ''
  }

  <div class="summary-grid">
    <div class="card"><div class="label">คาบเรียนทั้งหมด</div><div class="val">${esc(enrichedRows.length)} คาบ</div></div>
    <div class="card"><div class="label">ครูที่มีภาระสอน</div><div class="val">${esc(analytics?.teacherSummary?.activeTeachers ?? 0)} / ${esc(analytics?.teacherSummary?.totalTeachers ?? 0)} คน</div></div>
    <div class="card"><div class="label">ภาระสอนครู (ต่ำสุด / เฉลี่ย / สูงสุด)</div><div class="val">${esc(analytics?.teacherSummary?.minLoad ?? 0)} / ${esc(analytics?.teacherSummary?.avgLoad ?? 0)} / ${esc(analytics?.teacherSummary?.maxLoad ?? 0)} คาบ</div></div>
    <div class="card"><div class="label">อัตราการใช้ห้องเรียนรวม</div><div class="val">${esc(analytics?.roomSummary?.overallUtilizationPct ?? 0)}%</div></div>
  </div>

  <table class="rules">
    <thead><tr><th style="width:70px;">รหัส</th><th>เงื่อนไขที่ตรวจสอบ</th><th style="width:140px;">ผลลัพธ์</th></tr></thead>
    <tbody>${rulesTableRows}</tbody>
  </table>

  ${sections.join('\n')}
</body>
</html>`
}
