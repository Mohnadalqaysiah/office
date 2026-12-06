# النشر على سيرفر ودومين فرعي (للمرحلة التالية — بعد موافقتك على النسخة المحلية)

> لم يُنشر شيء. هذه خطوات جاهزة لما توافق.

## المتطلبات

- **VPS** بنظام Ubuntu 22.04/24.04، بحد أدنى 2 vCPU و4GB RAM (مثل Hetzner أو DigitalOcean أو Contabo).
  - الاستضافة المشتركة (cPanel) **لا تناسب** هذا المشروع: يحتاج Docker وPostgreSQL وWebSocket.
- **دومين فرعي**، مثلاً `office.moshdev.com`، مع سجل **A** يشير إلى عنوان IP للسيرفر.
- المنفذان 80 و443 مفتوحان.

## الخطوات

```bash
# 1) على السيرفر
curl -fsSL https://get.docker.com | sh
git clone <repo> virtual-company && cd virtual-company     # أو ارفع ملف ZIP وفك ضغطه

# 2) الإعدادات
cp .env.example .env
nano .env
```

قيم الإنتاج في `.env`:

| المتغير | القيمة |
|---|---|
| `POSTGRES_PASSWORD`, `VC_OWNER_PASSWORD`, `VC_APP_PASSWORD`, `VC_PLATFORM_PASSWORD` | قيم عشوائية طويلة ومختلفة |
| `JWT_SECRET` | قيمة عشوائية طويلة (التطبيق يرفض التشغيل على https بالقيمة الافتراضية) |
| `PUBLIC_URL` | `https://office.moshdev.com` |
| `COOKIE_SECURE` | `true` |
| `DOMAIN` | `office.moshdev.com` |
| `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_PASSWORD` | بريدك وكلمة قوية |
| `SEED_DEMO` | `false` في الإنتاج الحقيقي، أو `true` لبيئة عرض منفصلة |
| `SHOW_DEMO_ACCOUNTS` | `false` في الإنتاج |
| `SMTP_*` | بيانات البريد لإرسال الدعوات |

توليد قيمة عشوائية: `python3 -c "import secrets;print(secrets.token_urlsafe(48))"`

```bash
# 3) التشغيل مع HTTPS تلقائي (Caddy + Let's Encrypt)
docker compose --profile prod up -d --build

# 4) التحقق
docker compose ps
docker compose exec app pytest -q tests        # يجب أن تنجح كل الاختبارات
curl -I https://office.moshdev.com
```

في الإنتاج يُستحسن إغلاق المنفذ 8000 من الخارج (الوصول عبر Caddy فقط): `APP_PORT=127.0.0.1:8000` في `.env`.

## التحديث

```bash
git pull && docker compose --profile prod up -d --build    # الترحيلات تُطبَّق تلقائياً عند البدء
```

## النسخ الاحتياطي

```bash
docker compose exec -T db pg_dump -U postgres -Fc vc > backup_$(date +%F).dump
# استرجاع:
docker compose exec -T db pg_restore -U postgres -d vc --clean < backup.dump
```

جدولة يومية عبر cron، مع نسخة خارج السيرفر.

## ملاحظات أمنية قبل الإطلاق

- غيّر كل الأسرار، وأوقف الحسابات التجريبية (`SEED_DEMO=false` و`SHOW_DEMO_ACCOUNTS=false`).
- استبدل أصول الشخصيات المؤقتة بموديلات مرخّصة (`docs/AVATAR_ASSET_PIPELINE.md`).
- فعّل جدار الحماية: `ufw allow 22,80,443/tcp`.
- خادم واحد يكفي للبداية. عند الحاجة لعدة خوادم يُضاف Redis للبث وحدود المحاولات (مذكور في الوثائق).

## خلف nginx موجود (بدل Caddy)

إذا كان على السيرفر nginx لمواقع أخرى، شغّل المشروع بدون `--profile prod`، ومع `APP_PORT=127.0.0.1:8090` في `.env`، ثم:

```nginx
map $http_upgrade $vc_conn_upgrade { default upgrade; '' close; }
server {
    listen 80;
    server_name office.example.com;
    client_max_body_size 20m;
    location / {
        proxy_pass http://127.0.0.1:8090;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $vc_conn_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;   # استبدال، لا إضافة: يمنع تزوير عنوان IP
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
    }
}
```

ثم `certbot --nginx -d office.example.com --redirect`.

> مهم لأمان الحضور: `X-Forwarded-For $remote_addr` (وليس `$proxy_add_x_forwarded_for`)، حتى لا يستطيع أحد إرسال عنوان IP مزيّف لتجاوز فحص الشبكة والدولة.

## تطبيق الحضور (ويندوز / ماك)

يُبنى من GitHub: تبويب **Actions** ← **desktop-app** ← **Run workflow**. يُنشر كإصدار (Release)، وصفحة "أجهزتي" في الموقع تحمّل آخر إصدار تلقائياً.
عنوان الخادم المدمج في التطبيق: متغير المستودع `VC_SERVER_URL` (افتراضياً `https://office.moshdev.com`).

## الاتصال الصوتي والاجتماعات (اختياري لكنه موصى به)

الصوت يمر مباشرة بين أجهزة الموظفين. عندما لا يستطيع جهازان الاتصال مباشرة (إنترنت الموبايل أو شبكات الشركات)، يمر عبر خادم TURN (coturn) على نفس السيرفر.

1. في `.env`:
   ```
   TURN_SECRET=<openssl rand -hex 32>
   TURN_EXTERNAL_IP=<عنوان IP العام للسيرفر>
   TURN_URLS=stun:office.example.com:3478,turn:office.example.com:3478?transport=udp,turn:office.example.com:3478?transport=tcp
   ```
2. افتح المنافذ: `ufw allow 3478/udp && ufw allow 3478/tcp && ufw allow 49160:49200/udp` (وفي جدار الحماية لدى مزوّد السيرفر إن وُجد).
3. شغّل: `docker compose --profile voice up -d` ثم `docker compose up -d app` لتحميل الإعدادات.

coturn يرفض أي عنوان داخلي أو محلي، فلا يمكن استخدامه للوصول لخدمات أخرى على السيرفر. بدون TURN تعمل المكالمات عبر STUN فقط، وقد تفشل بين بعض الشبكات.
