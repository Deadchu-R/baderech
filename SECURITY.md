# אבטחה (Security)

האפליקציה **בדרך** תוכננה עם מינימום הרשאות וללא שרת אחורי או איסוף מידע:

## הגנות עיקריות
- **ללא איסוף מידע / מעקב:** כתובות החברים נשמרות מקומית בלבד במכשיר (`localStorage`) ולא נשלחות לשום שרת צד שלישי (למעט קריאות חיפוש כתובת ל-Nominatim, חישוב מסלול ל-OSRM, או TomTom **אך ורק** אם המשתמש הזין מפתח אישי חינמי שנשמר מקומית בלבד במכשיר).
- **חסימת HTTP לא מוצפן:** `usesCleartextTraffic="false"` + `network_security_config.xml` אוכפים HTTPS בלבד.
- **מדיניות CSP קשיחה:** בתוך ה-APK `script-src 'self'` — לא ניתן להריץ קוד JavaScript חיצוני או לא מאומת.
- **הקשחת Android WebView:**
  - `WebView.setWebContentsDebuggingEnabled(false)` (כיבוי דיבאג מרחוק בגרסת Release)
  - `allowFileAccess=false`, `allowContentAccess=false`, `allowFileAccessFromFileURLs=false`, `allowUniversalAccessFromFileURLs=false`
  - `MIXED_CONTENT_NEVER_ALLOW` + `SafeBrowsingEnabled(true)`
  - הגנה מפני **Path Traversal** בהגשת נכסים מקומיים (`..`, `\\`, `\0`, אכיפת `/assets/www/`)
  - הגנה מפני **Intent Redirection** (חסימת `intent://`, `javascript:`, `file:`, אכיפת `CATEGORY_BROWSABLE` ואיפוס `component`/`selector`)
  - בקשת הרשאת **GPS** מותרת אך ורק ל-origin הפנימי של האפליקציה (`https://appassets.androidplatform.net`)
- **`android:allowBackup="false"`:** מונע גיבוי לא מוצפן של כתובות חברים דרך ADB/ענן.
- **הגנה מפני XSS ו-JSON זדוני:** סינון מלא (`escapeHtml` + אימות קפדני של צבעים `#RRGGBB` וטווחי קואורדינטות בייבוא JSON) ו-`rel="noopener noreferrer"` בכל קישור חיצוני.
- **ניהול מפתחות בטוח:** קובץ החתימה (`*.keystore`) וקובץ הסיסמה (`.keystore.env`) מוחרגים ב-`.gitignore` ולעולם אינם מועלים ל-Git.
- **עדכון מתוך האפליקציה (In-App Updater):**
  - בודק גרסה אך ורק מ-`https://api.github.com/repos/Deadchu-R/baderech/releases/latest`.
  - מוריד קבצי `.apk` אך ורק מ-`https://github.com/Deadchu-R/baderech/releases/download/` דרך HTTPS עם הגבלת גודל (25MB) ומעקב redirects מאובטח.
  - מאמת חתימת **SHA-256** מול הערות הגרסה, שם חבילה תואם (`com.baderech.app`), ו-`versionCode` גבוה יותר (מונע Downgrade).
  - משתמש ב-`UpdateFileProvider` פרטי (`exported="false"`) שחושף אך ורק קובץ יחיד (`baderech-update.apk`) מתוך תיקיית ה-cache הפנימית.
  - Android עצמו אוכף שהעדכון חתום באותו מפתח RSA פרטי בדיוק.
