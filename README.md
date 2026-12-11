# Kopa — نظام إدارة عيادة الأسنان (نسخة تطوير)

هذه نسخة تطوير وليست للاستخدام الطبي أو الإنتاج. لا تُدخل بيانات مرضى حقيقية.

## التجربة على جهازك (نافذتان Terminal)
تحتاج Python 3.12 أو أحدث، وNode 22.

**النافذة الأولى — الخادم:**
```bash
cd backend
python -m venv .venv
source .venv/bin/activate          # في Windows: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
export KOPA_DEMO=1 KOPA_SECURE_COOKIE=0 DATABASE_URL=sqlite:///./demo.db
# في Windows PowerShell:  $env:KOPA_DEMO='1'; $env:KOPA_SECURE_COOKIE='0'; $env:DATABASE_URL='sqlite:///./demo.db'
python -m uvicorn app.demo:app --port 8000
```

**النافذة الثانية — الواجهة:**
```bash
cd frontend
npm install
npm run dev
```
افتح http://localhost:5173

## حسابات التجربة (كلمة المرور لكل الحسابات: `DemoOnly123!`)
| الدور | Kopa | العيادة التجريبية الثانية |
|---|---|---|
| المالك | owner@kopa.test | owner@other.test |
| الاستقبال | reception@kopa.test | reception@other.test |
| الأطباء | doctor1@kopa.test … doctor3@kopa.test | doctor1@other.test … |

## ماذا تجرّب
1. ادخل كاستقبال، وأضف مريضاً، ثم أضف نفس الاسم بكتابة مختلفة (مثلاً "احمد" بدل "أحمد"). سيظهر تحذير، ويمكنك الحفظ إن كان شخصاً مختلفاً.
2. احجز موعداً، ثم حاول حجز نفس الغرفة في نفس الوقت. سيرفض النظام الحجز.
3. غيّر حالة الموعد: في الانتظار ← تم النداء ← مع الطبيب.
4. ادخل كطبيب الموعد (doctor1) واضغط "في الاستقبال"، ثم ارجع كاستقبال واضغط "مكتمل".
5. ادخل كمالك العيادة الثانية (owner@other.test) وتأكد أنك لا ترى أي شيء من Kopa.
6. اكتب كلمة مرور خاطئة 5 مرات. سيوقف النظام المحاولات 15 دقيقة.

## الاختبارات
```bash
cd backend && python -m pytest -q
```

## قاعدة PostgreSQL (للنشر)
```bash
export DATABASE_URL=postgresql://...   # من مزوّد قاعدة البيانات
alembic upgrade head                    # ينشئ الجداول
KOPA_DEMO=1 python -m app.seed_demo     # بيانات وهمية فقط
python -m uvicorn app.main:app
```
متغيرات البيئة المطلوبة في الإنتاج: `DATABASE_URL`، و`APP_ORIGIN` (عنوان الواجهة بالكامل بدون شرطة في آخره)، و`KOPA_SECURE_COOKIE=1`.

## النشر المجاني للتجربة
الواجهة على Netlify، والخادم على Render (مجاني، ينام بعد 15 دقيقة بلا استخدام، وأول فتح بعدها يأخذ حوالي دقيقة)، وقاعدة البيانات على Neon.
الملفات جاهزة: `netlify.toml` و`render.yaml` و`backend/start.sh`. الخطوات اليدوية موجودة في المحادثة وفي CLAUDE.md.

## Platform admin, isolation and backups
- `/admin` — Kopa's own panel (clinics, owners, subscriptions). First admin from `KOPA_ADMIN_EMAIL` / `KOPA_ADMIN_PASSWORD`.
- PostgreSQL row-level security keeps clinics apart inside the database (migration 0010).
- Daily encrypted backup with a real restore test: `.github/workflows/backup.yml` (secrets `BACKUP_DATABASE_URL`, `BACKUP_PASSPHRASE`). Restore: `scripts/restore_backup.sh`.
