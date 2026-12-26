# בדרך — מודול Android Auto (`androidx.car.app`)

תיקייה זו היא שלד נייטיב מוכן ב-**Kotlin + Jetpack Car App Library** עבור הרצת **בדרך** על מסך הרכב ב-**Android Auto**.

## למה זה מודול נפרד מ-`baderech.apk`?
- Google מחייבת שאפליקציות ניווט ל-Android Auto ישתמשו ב-`CarAppService` ובתבניות `NavigationTemplate` (לא WebView).
- כדי שהאפליקציה תופיע ברכב אמיתי ללא מצב מפתחים, יש לפרסם אותה דרך **Google Play Store** (חשבון מפתח חד-פעמי של \$25 + בדיקת איכות/בטיחות לניווט).

## איך מריצים ובודקים עכשיו ב-Android Studio
1. פתח את התיקייה `android-auto/` בתוך **Android Studio**.
2. המתן ל-Gradle Sync וודא שהתלויות `androidx.car.app:app:1.4.0` יורדות.
3. חבר את **Android Auto Desktop Head Unit (DHU)** או הפעל מצב מפתחים ב-Android Auto בטלפון ("Unknown sources") לבדיקה.
4. הרץ את `:app` — תראה את מסך **`NavigationTemplate`** עם חישוב הגעה, השתקה, וכפתור **`נאסף · הבא`** שמעביר מעצירה לעצירה.

## שלבי המשך לחיבור מלא
- לחבר את `NavigationScreen.kt` אל `https://valhalla1.openstreetmap.de/route` (`language: "he-IL"`) + `FusedLocationProviderClient`.
- להוסיף `SurfaceCallback` לציור מפה חיה (למשל MapLibre Native SDK החינמי) על רקע ה-`NavigationTemplate`.
- להחליף את `ALLOW_ALL_HOSTS_VALIDATOR` ברשימת המארחים המאושרת של Google (`hosts_allowlist_sample`) לפני העלאה ל-Google Play.
