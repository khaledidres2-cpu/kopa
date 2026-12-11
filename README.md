# Kopa — Foundation preview
هذه نسخة تطوير جزئية وليست للاستخدام الطبي أو الإنتاج. لا تدخل بيانات حقيقية.

## التشغيل المحلي (نافذتان Terminal)
Python 3.12+ and Node 22 recommended.

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
export KOPA_DEMO=1 DATABASE_URL=sqlite:///./demo.db
python -m uvicorn app.demo:app --port 8000
```

```bash
cd frontend
npm install
npm run dev
```
Open http://localhost:5173. Demo: owner@kopa.test / DemoOnly123!; second clinic owner@other.test / same password. Add room 4 and verify it is not shown for the second clinic. API docs: http://127.0.0.1:8000/docs.

Tests: from backend run `python -m pytest -q`. Frontend build: `npm run build` (not yet verified in delivery environment). See CLAUDE.md for blockers. On Windows use PowerShell activation and `$env:KOPA_DEMO='1'`, `$env:DATABASE_URL='sqlite:///./demo.db'`.

## تحديث v0.2 — معاينة إضافية للمرحلة الأولى
توجد الآن صفحات أولية للمرضى والمواعيد وحالات الزيارة، مع حسابات أطباء تجريبية doctor1@kopa.test إلى doctor3@kopa.test (نفس كلمة مرور المعاينة). اختبر الحجز ثم تسجيل الوصول والنداء والدخول، وسجل الدخول كطبيب الموعد لإنهاء الجلسة ثم كمالك لإكمال الزيارة. المواعيد تستخدم توقيت الجهاز عند الإدخال. استخدم قاعدة SQLite جديدة إذا كنت تريد حسابات الأطباء التجريبية.

## Railway (معاينة فقط، لا بيانات حقيقية)
يتضمن المشروع Dockerfile وrailway.toml لتجميع الواجهة والخادم ضمن خدمة واحدة. لم يُختبر بناء الحاوية بعد. لا تنشر هذه النسخة للعموم: حسابات المعاينة معلومة وSQLite مؤقتة. لا تبدأ اشتراكاً قبل الموافقة. عند اعتماد معاينة خاصة، اضبط APP_ORIGIN إلى عنوان HTTPS الكامل للخدمة دون شرطة نهائية، وKOPA_SECURE_COOKIE=1. لا تستبدل SQLite بPostgreSQL في وضع المعاينة؛ الانتقال يحتاج migrations واختبارات RLS. راجع GitHub Actions للتحقق من نجاح البناء أولاً.
