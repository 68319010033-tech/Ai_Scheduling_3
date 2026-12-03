# AI60-03 Frontend

## เปิดใช้งานในเครื่อง

```powershell
cd frontend
npm ci
npm run dev
```

เปิด `http://localhost:5173` และเปิด API ของทีมที่พอร์ต 3000
Vite ส่งต่อ `/api` ไปที่ `http://localhost:3000` ระหว่างพัฒนา
สำหรับ production ให้บริการเว็บและ API ผ่าน origin เดียวกัน โดยตั้งเส้นทาง `/api` ให้ไปที่ backend

## จัดตารางและรันซ้ำ

1. นำเข้า CSV ทั้ง 7 ประเภท แล้วแก้ข้อผิดพลาดที่หน้าตรวจสอบข้อมูล
2. เลือกเงื่อนไข A–E ตามที่จับสลาก 2 ข้อ แล้วเริ่มจัดตาราง
3. เมื่อสำเร็จ เปิดหน้าตาราง เลือกมุมมองกลุ่มเรียน ครู หรือห้อง
4. เปิดหน้าส่งออกเพื่อตรวจ H1–H8 และเงื่อนไขที่ใช้ จากนั้นดาวน์โหลด `output.csv` และ `timetable.xlsx`

การรันซ้ำใช้ CSV ฉบับเดิม เงื่อนไขคู่เดิม ตัวจัดตารางเวอร์ชันเดิม และค่าเวลาจำกัดเดิม
Frontend ส่ง `seed: 1` และแสดงค่าที่ API ส่งกลับเมื่อมีข้อมูล
หากมีไฟล์ผลลัพธ์อยู่แล้ว สามารถนำเข้า `output.csv` ที่หน้าตารางหรือหน้าส่งออกเพื่อดูและตรวจผลได้

## สัญญา API ที่ frontend ใช้

| คำขอ | ข้อมูล |
| --- | --- |
| `POST /api/solve-jobs` | ส่ง `{ rules, seed, tables }` และ header `Idempotency-Key` รับ `202 { jobId }` โดย `rules` คือค่า boolean ของ A–E และ `tables` คือแถวของ CSV ทั้ง 7 ประเภท |
| `GET /api/solve-jobs/:id` | รับ `{ status, scheduleId?, solverStatus?, solveMs?, seed?, timeLimitSeconds?, reason?, error?: { message } }` โดย `status` เป็น `queued`, `running`, `succeeded`, `failed` หรือ `cancelled` |
| `POST /api/solve-jobs/:id/cancel` | รับ HTTP 2xx เมื่อรับคำขอยกเลิก จากนั้นอ่านสถานะจาก endpoint งาน |
| `GET /api/schedules/:id` | รับ `{ rows, rules? }` โดยแต่ละแถวมี `group_id,timeslot_id,subject_id,teacher_id,room_id` และควรส่งรหัสเป็น string เพื่อรักษาเลขศูนย์นำหน้า |

สถานะงานที่สำเร็จต้องส่ง `scheduleId` ส่วน `solverStatus`, เวลา และรายละเอียดผลล้มเหลวใช้ค่าจาก backend ตามที่มี
ผลจากงานที่เริ่มในเว็บเก็บข้อมูลและเงื่อนไขชุดที่ส่งจริงไว้สำหรับตรวจผลและส่งออกในเซสชันนั้น
