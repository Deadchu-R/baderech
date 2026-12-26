# Cloudflare Worker — פרוקסי חינמי ובטוח לפקקים חיים ב-בדרך

שומר את מפתח ה-**TomTom API Key** שלך מוצפן בתוך Cloudflare (100,000 בקשות חינם ביום, 0 ₪) כך ש**החברים מקבלים פקקים בזמן אמת בלי לקבל או לראות את המפתח עצמו**.

## פריסה תוך 2 דקות (דרך האתר — בלי התקנות)
1. היכנס ל-https://dash.cloudflare.com/ → **Workers & Pages** → **Create** → **Create Worker**.
2. תן שם (למשל `baderech-traffic-proxy`) ולחץ **Deploy**.
3. לחץ **Edit code**, הדבק את התוכן של [worker.js](./worker.js) ולחץ **Deploy**.
4. עבור ל-**Settings** → **Variables and Secrets** → הוסף **Secret** בשם:
   - Name: `TOMTOM_API_KEY`
   - Value: *(המפתח שהעתקת מ-`my.tomtom.com/keys`)*
5. *(אופציונלי מומלץ לאבטחה מרבית)* הוסף משתנה **Text** בשם `ALLOWED_ORIGINS` עם הערך:
   `https://www.roeetal.com,https://appassets.androidplatform.net`
6. העתק את כתובת ה-Worker שלך (`https://baderech-traffic-proxy.<your-name>.workers.dev`).

## חיבור באפליקציית **בדרך**
1. לחץ על אייקון **גלגל השיניים** → בחר בלשונית **`שרת פרוקסי`**.
2. הדבק את הכתובת ולחץ **`בדוק ושמור`**.
3. לחץ **`העתק קישור הפעלה לחברים`** ושלח לחברים — בלחיצה אחת יופעלו להם פקקים חיים בלי שיצטרכו מפתח!
