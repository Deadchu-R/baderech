# בדרך — אפליקציית תכנון איסוף חברים (PWA)

אפליקציית ווב מתקדמת (PWA) בעברית שניתן להתקין ישירות על **iPhone** ו-**Android** ולהשתמש בה במסך מלא כמו אפליקציה נייטיב.

## קובץ APK לאנדרואיד
קובץ ההתקנה המוכן והחתום נמצא בתיקיית הפרויקט:
- `baderech.apk` (חבילה: `com.baderech.app`, מותאם ל-Android 7.0 עד Android 14+)

העברה והתקנה בטלפון:
1. שלח את `baderech.apk` לעצמך (WhatsApp / Telegram / Google Drive / כבל USB).
2. פתח את הקובץ בטלפון ואשר התקנה ממקור לא מוכר ("אפשר ממקור זה").
3. לבנייה מחדש אחרי שינוי בקוד:
```bash
bash android-app/build_apk.sh
```

## התקנה על הטלפון (PWA)

כדי שהדפדפן יאפשר התקנה מלאה על הטלפון, האפליקציה צריכה להיות נגישה דרך **HTTPS** (או `localhost` במחשב):
- **הכי קל (חינם):** להעלות את התיקייה ל-**Cloudflare Pages**, **Netlify** או **GitHub Pages** (גרירת תיקייה אחת ב-Netlify Drop נותנת קישור HTTPS מיידי).
- **אייפון (Safari):** לפתוח את הקישור → כפתור **שתף** → **הוסף למסך הבית** (`Add to Home Screen`).
- **אנדרואיד (Chrome):** לפתוח את הקישור → ללחוץ על כפתור **התקן** בראש האפליקציה (או תפריט ⋮ → **התקן אפליקציה**).

## הרצה מקומית במחשב
```bash
python3 server.py
```
ואז לפתוח: `http://localhost:8080`

## מבנה הפרויקט
- `index.html` — שלד האפליקציה, מטא-תגי PWA וחלוניות Bottom Sheet / Floating Panel
- `styles.css` — מערכת עיצוב נקייה עם תמיכת `safe-area` לאייפון/אנדרואיד ו-Bottom Sheet נגרר במובייל
- `manifest.webmanifest` + `sw.js` + `icons/` — קבצי התקנה (PWA), אייקונים מותאמים (כולל `maskable` ו-`apple-touch-icon`) ו-Service Worker לעבודה מהירה
- `js/optimizer.js` — אופטימיזציית סדר עצירות מדויקת (Held-Karp עד 13 עצירות + Nearest Neighbor + 2-opt) על רשת כבישים אמיתית (OSRM)
- `js/geocoder.js` — חיפוש כתובות והמרת לחיצה במפה (Nominatim / OpenStreetMap)
- `js/storage.js` — שמירת חברים, כתובות והיסטוריית מסלולים ב-`localStorage` + גיבוי JSON
- `js/links.js` — פתיחת המסלול ב-Google Maps, ניווט ב-Waze לכל עצירה ושיתוף ב-WhatsApp
- `js/icons.js` — סט אייקוני SVG אחיד ומינימליסטי
- `js/map.js` — מפת Leaflet אינטראקטיבית עם בחירת שכבות ומיקוד חכם שמותאם לחלונית במחשב ול-Bottom Sheet במובייל
- `js/app.js` — לוגיקת האפליקציה, גרירת ה-Bottom Sheet ותהליך התקנת ה-PWA
- `SECURITY.md` — פירוט אמצעי האבטחה באפליקציה וב-APK

