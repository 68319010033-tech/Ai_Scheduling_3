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

1. เข้าสู่ระบบหรือสมัครบัญชี นำเข้า CSV ทั้ง 7 ประเภท แล้วแก้ข้อผิดพลาดที่หน้าตรวจสอบข้อมูล
2. เลือกเงื่อนไข A–E ตามที่จับสลาก 2 ข้อ แล้วเริ่มจัดตาราง หน้าเว็บจะบันทึกชุดข้อมูลบน API ก่อนเริ่มงาน
3. เมื่อสำเร็จ เปิดหน้าตาราง เลือกมุมมองกลุ่มเรียน ครู หรือห้อง
4. เปิดหน้าส่งออกเพื่อตรวจ H1–H8 และเงื่อนไขที่ใช้ จากนั้นดาวน์โหลด `output.csv` และ `timetable.xlsx`

การรันซ้ำใช้ CSV ฉบับเดิม เงื่อนไขคู่เดิม ตัวจัดตารางเวอร์ชันเดิม และค่าเวลาจำกัดเดิม
Frontend ส่ง `seed: 1` และแสดงค่าที่ API ส่งกลับเมื่อมีข้อมูล
หากมีไฟล์ผลลัพธ์อยู่แล้ว สามารถนำเข้า `output.csv` ที่หน้าตารางหรือหน้าส่งออกเพื่อดูและตรวจผลได้

หน้าตารางมีโหมดขาวดำและปุ่มดาวน์โหลด PNG สำหรับตารางที่กำลังดู
ปุ่มส่งออก PDF ให้เลือกกลุ่มเรียน ครู และห้อง จากนั้นเลือก “บันทึกเป็น PDF” ในหน้าต่างพิมพ์
หน้าตรวจสอบข้อมูลดาวน์โหลด CSV ฉบับล่าสุดทั้ง 7 ไฟล์เป็น `cleaned-data.zip` ได้เมื่อข้อมูลครบและผ่านการตรวจ
ดาวน์โหลด `CLEANSING_LOG.csv` แยกได้เมื่อมีการแก้ไข
การเพิ่ม ลบ และแก้ไขแถวตรวจข้อมูลใหม่ทันที และย้อนกลับได้จากหน้าเดิม
ผลตารางล่าสุดเปิดต่อได้หลังรีเฟรชในแท็บเดิม พร้อมข้อมูลต้นทางและเงื่อนไขของงานที่เริ่มจากหน้า Generate

หน้า **คลังข้อมูลและตาราง** บันทึกร่างที่ผ่านการตรวจเป็นชุดใหม่บน Server และบันทึกตารางที่จัดผ่าน API ไว้เปิดซ้ำ
ไฟล์สำรอง JSON เก็บร่าง บันทึกการแก้ไข และตารางที่เปิดอยู่ การกู้คืนแทนที่เฉพาะส่วนที่มีในไฟล์หลังยืนยัน และเก็บผลไว้ในเบราว์เซอร์

## สัญญา API ที่ frontend ใช้

| คำขอ | ข้อมูล |
| --- | --- |
| `POST /api/auth/login`, `POST /api/auth/register`, `GET /api/auth/me`, `POST /api/auth/refresh`, `POST /api/auth/logout` | เข้าสู่ระบบ สมัครบัญชี ตรวจเซสชัน ต่ออายุ และออกจากระบบผ่านคุกกี้ HTTP-only |
| `GET /api/auth/config`, `POST /api/auth/google` | เปิดปุ่ม Google เมื่อ backend เปิดใช้ แล้วส่ง `{ credential }` ให้ backend ตรวจและสร้างเซสชัน |
| `POST /api/auth/forgot-password`, `POST /api/auth/reset-password` | ขอรหัสทางอีเมลด้วย `{ email }` แล้วตั้งรหัสผ่านใหม่ด้วย `{ email, code, newPassword }` |
| `POST /api/datasets/import` | ส่ง `{ mode: "commit", files: [{ type, sourceName, headers, rows }] }` สำหรับ CSV ทั้ง 7 ประเภท รับ `datasetId` และ `version` |
| `POST /api/solve-jobs` | ส่ง `{ datasetId, datasetVersion, rules, seed }` และ header `Idempotency-Key` รับ `202 { jobId }` โดย `rules` เป็นรหัสเงื่อนไข เช่น `["A","D"]` |
| `GET /api/solve-jobs/:id` | รับ `{ status, scheduleId?, solverStatus?, elapsedMs?, seed?, diagnosis?, error?: { message } }` โดย `status` เป็น `queued`, `running`, `succeeded`, `failed` หรือ `cancelled` |
| `POST /api/solve-jobs/:id/cancel` | รับ HTTP 2xx เมื่อรับคำขอยกเลิก จากนั้นอ่านสถานะจาก endpoint งาน |
| `GET /api/schedules/:id` | รับ `{ rows, enabledCodes, rules, validation, lookups }` โดยแต่ละแถวมี `group_id,timeslot_id,subject_id,teacher_id,room_id` ใช้รายงานตรวจและข้อมูลประกอบของตารางนั้นในการส่งออก |

สถานะงานที่สำเร็จต้องส่ง `scheduleId` ส่วน `solverStatus`, เวลา และรายละเอียดผลล้มเหลวใช้ค่าจาก backend ตามที่มี
ผลจากงานที่เริ่มในเว็บเก็บรายงานตรวจ ข้อมูลประกอบ และเงื่อนไขจากเซิร์ฟเวอร์ไว้เพื่อส่งออกหลังรีเฟรชในแท็บเดิม
