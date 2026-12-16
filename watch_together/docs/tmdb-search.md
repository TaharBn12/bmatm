# البحث عن الأفلام والمسلسلات في TMDb

تضيف صفحة `search.html` مصدر **TMDb** للأفلام والمسلسلات. خيارات النوع هي: الكل، الأفلام، والمسلسلات. تعرض البطاقة الملصق والعنوان والسنة والتقييم والوصف المختصر، وعند الضغط تفتح صفحة التفاصيل الرسمية في TMDb؛ نتائج TMDb بيانات وصفية وليست روابط تشغيل، لذلك لا تُضاف إلى قائمة انتظار الغرفة.

## نقطة API الصحيحة

الرابط `/3/account` الذي أُرسل كمثال يعرض بيانات الحساب، ولا يبحث عن الأفلام. البحث يستخدم نقاط TMDb الرسمية:

- `/3/search/multi` للبحث المختلط (تُستبعد نتائج الأشخاص).
- `/3/search/movie` للأفلام.
- `/3/search/tv` للمسلسلات.

كل الطلبات ترسل `include_adult=false` وتطلب التعريب بـ `language=ar-SA`. لا يحتاج بحث الأفلام إلى ربط جلسة حساب TMDb؛ يحتاج **API Read Access Token** للتطبيق.

## إعداد اعتماد الخادم

لا تضع التوكن في `assets/js/config.js` أو HTML أو أي ملف يُرفع إلى Git. المتصفح يطلب من خادم Java المحلي `/api/search?site=tmdb`، والخادم وحده يضيف ترويسة `Authorization: Bearer ...` إلى طلب TMDb.

### Render

في خدمة `watchtogether` افتح **Environment**، وأضف:

```text
TMDB_API_READ_ACCESS_TOKEN=<TMDb API Read Access Token>
```

احفظ التغيير وأعد نشر/تشغيل الخدمة. يحتوي `render.yaml` على متغير `sync: false` حتى لا تُحفظ قيمة سرية في المستودع.

### تشغيل محلي

Linux/macOS:

```bash
export TMDB_API_READ_ACCESS_TOKEN='<TMDb API Read Access Token>'
cd watch_together/java-server && ./run.sh
```

PowerShell:

```powershell
$env:TMDB_API_READ_ACCESS_TOKEN = '<TMDb API Read Access Token>'
cd watch_together/java-server
.\run.bat
```

إذا لم يُضبط المتغير، سيعرض البحث رسالة إعداد واضحة، بينما تبقى بقية المصادر متاحة.

## الإسناد والخصوصية

تظهر صفحة البحث إسناد TMDb: “This product uses the TMDB API but is not endorsed or certified by TMDB.” عبارة البحث تُرسل إلى خادم WatchTogether ثم إلى TMDb. عند نجاح البحث تُضاف العبارة إلى قائمة البحث الأخيرة المحلية في المتصفح؛ ولا يخزّنها تطبيق WatchTogether في قاعدة بيانات أو سجل دائم. لا تُرسل بيانات حساب TMDb أو جلسة مستخدم إلى TMDb.
