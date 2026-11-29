# دليل بيئة المحاكاة المحلية — Local Simulation Environment Guide

بيئة محاكاة متكاملة وآمنة لتشغيل واختبار مشاريع ووردبريس العادية ومشاريع **Roots Bedrock** محلياً على Bedrock Forge، دون الحاجة إلى سيرفرات خارجية أو اتصال بالإنترنت.

A self-contained, reproducible simulation environment for testing standard WordPress and Roots Bedrock projects locally with Bedrock Forge, without needing remote VPS servers.

---

## الفهرس / Table of Contents
1. [الهيكل المعماري / Architecture](#1-الهيكل-المعماري--architecture)
2. [المنافذ ونقاط الوصول / Ports & Access Endpoints](#2-المنافذ-ونقاط-الوصول--ports--access-endpoints)
3. [الأوامر السريعة / Quick Commands (`./sim.sh`)](#3-الأوامر-السريعة--quick-commands-simsh)
4. [قائمة الفحص والتحقق / Verification Checklist](#4-قائمة-الفحص-والتحقق--verification-checklist)
5. [كيفية تجربة المشاريع من الواجهة / Testing via Dashboard UI](#5-كيفية-تجربة-المشاريع-من-الواجهة--testing-via-dashboard-ui)
6. [استكشاف الأخطاء وإصلاحها / Troubleshooting](#6-استكشاف-الأخطاء-وإصلاحها--troubleshooting)

---

## 1. الهيكل المعماري / Architecture

تعمل بيئة المحاكاة داخل حاوية Docker مخصصة باسم `bedrock-forge-sim-target` متصلة بنفس شبكة النظام (`bedrock-forge_default`):

```mermaid
flowchart LR
    subgraph Host["جهاز المطور (Host Machine)"]
        Browser["متصفح الويب (Browser)"]
        CLI["أمر sim.sh"]
    end

    subgraph DockerNet["شبكة دوكر (bedrock-forge_default)"]
        Web["bedrock-forge-web (Port 3002)"]
        Forge["bedrock-forge-forge (API/Worker - Port 3001)"]
        Postgres["bedrock-forge-postgres (DB)"]
        
        subgraph SimTarget["حاوية المحاكاة (bedrock-forge-sim-target)"]
            SSHD["OpenSSH (Port 22 -> Host 52222)"]
            Nginx["Nginx Web Server"]
            PHP["PHP 8.3-FPM"]
            MariaDB["MariaDB (Port 3306)"]
            WPCLI["WP-CLI 2.12"]
            ProdSite["/var/www/prod (Port 80 -> Host 58080)"]
            StageSite["/var/www/stage (Port 81 -> Host 58081)"]
            BedrockSite["/var/www/bedrock/web (Port 82 -> Host 58082)"]
        end
    end

    Browser -->|3002| Web
    Browser -->|58080| ProdSite
    Browser -->|58081| StageSite
    Browser -->|58082| BedrockSite
    CLI -->|52222 SSH| SSHD
    Forge -->|sim-target:22 SSH| SSHD
    SSHD --> MariaDB
    SSHD --> WPCLI
```

### المكونات داخل حاوية المحاكاة:
1. **OpenSSH Server**: يعمل على المنفذ `22` الداخلي ومتاح على المضيف على المنفذ `52222`. يتم المصادقة عبر مفتاح `ed25519` المشفر تلقائياً داخل Forge.
2. **MariaDB 11.4**: يعمل على المنفذ `3306` الداخلي ويحتوي على قواعد بيانات جاهزة:
   - `wp_prod`: لقاعدة بيانات بيئة الإنتاج.
   - `wp_stage`: لقاعدة بيانات بيئة التطوير/المرحلة.
   - `wp_bedrock`: لقاعدة بيانات بيئة Roots Bedrock.
   - المستخدم: `forge_wp` / كلمة المرور: `WpPass123!`.
3. **Nginx + PHP 8.3**: يقدم ثلاثة مواقع حية مستقلة:
   - موقع إنتاج (`/var/www/prod`) على المنفذ `80` (المضيف `58080`).
   - موقع مرحلة (`/var/www/stage`) على المنفذ `81` (المضيف `58081`).
   - موقع Bedrock (`/var/www/bedrock/web`) على المنفذ `82` (المضيف `58082`).
4. **WP-CLI**: مثبت في `/usr/local/bin/wp` مع دعم تلقائي لمعامل `--allow-root`.
5. **محاكاة CyberPanel**: ملف `/usr/local/CyberCP/version.txt` يحتوي على الإصدار `2.3.4` لاختبار التعرف على السيرفرات.

---

## 2. المنافذ ونقاط الوصول / Ports & Access Endpoints

| الخدمة / Service | الرابط المحلي / URL | المنفذ / Port | المسار على السيرفر / Server Path |
|---|---|---|---|
| **لوحة تحكم Forge** | [http://localhost:3002](http://localhost:3002) | `3002` | Dashboard Frontend |
| **واجهة برمجة التطبيقات (API)** | [http://localhost:3001/api](http://localhost:3001/api) | `3001` | NestJS Backend API |
| **موقع ووردبريس الإنتاج** | [http://localhost:58080](http://localhost:58080) | `58080` | `/var/www/prod` |
| **موقع ووردبريس المرحلة** | [http://localhost:58081](http://localhost:58081) | `58081` | `/var/www/stage` |
| **موقع Roots Bedrock** | [http://localhost:58082](http://localhost:58082) | `58082` | `/var/www/bedrock/web` |
| **اتصال SSH المباشر** | `127.0.0.1` (مفتاح ed25519) | `52222` | المستخدم: `root` |

---

## 3. الأوامر السريعة / Quick Commands (`./sim.sh`)

تم توفير سكربت تحكم موحد في جذر المستودع:

```bash
# 1. تشغيل بيئة المحاكاة
./sim.sh up

# 2. زرع السيرفر والمشروع والبيئات داخل قاعدة بيانات Forge
./sim.sh seed

# 3. تشغيل الفحص الآلي الشامل والتأكد من نجاح كل الفحوصات 100%
./sim.sh test

# 4. استعراض حالة الحاوية والمنافذ وروابط المواقع
./sim.sh status

# 5. الدخول المباشر إلى سيرفر المحاكاة عبر SSH
./sim.sh ssh

# 6. متابعة سجلات الحاوية
./sim.sh logs

# 7. إيقاف بيئة المحاكاة
./sim.sh down
```

---

## 4. قائمة الفحص والتحقق / Verification Checklist

عند تنفيذ `./sim.sh test`، يتم تنفيذ 17 فحصاً آلياً دقيقاً:

- [x] **حالة الحاوية**: التأكد من أن حاوية `bedrock-forge-sim-target` تعمل وحالتها `healthy`.
- [x] **موقع الإنتاج**: التأكد من إرجاع HTTP 200 واحتواء الصفحة على وسم الإنتاج.
- [x] **موقع المرحلة**: التأكد من إرجاع HTTP 200 واحتواء الصفحة على وسم المرحلة.
- [x] **موقع Bedrock**: التأكد من إرجاع HTTP 200 ومطابقة هيكل Bedrock.
- [x] **اتصال SSH للمضيف**: اختبار الاتصال عبر مفتاح `id_ed25519` على منفذ 52222 وتنفيذ أوامر بنجاح.
- [x] **قواعد بيانات MariaDB**: التأكد من وجود قواعد `wp_prod`, `wp_stage`, `wp_bedrock` وصلاحيات `forge_wp`.
- [x] **أداة WP-CLI**: التأكد من قراءة إصدار نواة ووردبريس 6.7.1 بنجاح عبر WP-CLI.
- [x] **هيكل Bedrock**: التأكد من وجود ملفات `composer.json` و `.env` وهيكل المجلدات الخاص بـ Roots Bedrock.
- [x] **دقة DNS الداخلي لدوكر**: التأكد من قدرة حاوية `bedrock-forge-forge-1` على تحليل اسم `sim-target`.
- [x] **الوصول الداخلي للمنفذ 22**: التأكد من وصول الحاويات لمنفذ SSH عبر شبكة الدوكر.
- [x] **سجلات قاعدة بيانات Forge**: التأكد من وجود السيرفر والعميل والمشروع والبيئات الثلاث في PostgreSQL.
- [x] **اختبار الاتصال من الـ API**: تنفيذ `POST /api/servers/:id/test-connection` عبر مجمع SSH واسترجاع إصدار CyberPanel.
- [x] **استرجاع جداول قاعدة البيانات**: اختبار فحص جداول ووردبريس عن بُعد عبر API (`/db-tables`).
- [x] **استرجاع مستخدمي ووردبريس**: اختبار استرجاع مدراء ووردبريس عن بُعد عبر API (`/wp-users`).
- [x] **فحص بيئة PHP**: استرجاع إصدار PHP ومحددات الذاكرة عبر الـ API (`/php-info`).
- [x] **حالة وضع الصيانة**: فحص وضع الصيانة لووردبريس عبر الـ API (`/wp-actions/maintenance-status`).
- [x] **واجهة المستخدم (Web Dashboard)**: التأكد من عمل واجهة الويب على المنفذ 3002.

---

## 5. كيفية تجربة المشاريع من الواجهة / Testing via Dashboard UI

1. افتح المتصفح على [http://localhost:3002](http://localhost:3002).
2. سجل الدخول كمسؤول.
3. توجه إلى **سيرفرات (Servers)**:
   - ستجد سيرفر باسم **Simulation VPS (Local)** وحالته **Online**.
   - اضغط على زر **Test Connection** للتأكد من الاتصال وملاحظة التعرف على إصدار CyberPanel.
4. توجه إلى **المشاريع (Projects)**:
   - ستجد مشروع باسم **Demo Bedrock & WordPress**.
   - افتح تفاصيل المشروع وستشاهد التبويبات والبيئات الثلاث:
     - **Production**: مربوطة بـ `/var/www/prod`.
     - **Staging**: مربوطة بـ `/var/www/stage`.
     - **Bedrock**: مربوطة بـ `/var/www/bedrock/web`.
5. داخل تفاصيل البيئة:
   - **Database**: اضغط على فحص الجداول (Fetch Tables) وستظهر لك جداول ووردبريس المشفرة.
   - **Users**: استعرض مستخدمي ووردبريس وجرب زر تسجيل الدخول السريع (Quick Login).
   - **Actions**: اختبر تفعيل وضع الصيانة (Maintenance Mode) وإلغاء تفعيله.
   - **Backups / Sync**: يمكنك تجربة أخذ نسخة احتياطية أو مزامنة بين البيئتين Production و Staging محلياً.

---

## 6. استكشاف الأخطاء وإصلاحها / Troubleshooting

- **السيرفر يظهر Offline في الواجهة**:
  تأكد من تشغيل حاوية المحاكاة بتنفيذ `./sim.sh status`. إذا لم تكن تعمل، شغل `./sim.sh up`.
- **خطأ في فحص جداول قاعدة البيانات**:
  تأكد من استجابة MariaDB على منفذ 3306 داخل الحاوية بتنفيذ `./sim.sh test`.
- **إعادة ضبط البيئة بالكامل**:
  يمكنك إعادة تشغيل البيئة وزرع البيانات من الصفر بتنفيذ:
  ```bash
  ./sim.sh restart
  ./sim.sh seed
  ./sim.sh test
  ```
