# הקמת AutoTrader ב-Google, ב-0 דולר

הצעדים של אור, לפי הסדר. צריך מחשב. אף מפתח או סיסמה לא נכנסים לצ'אט: מקלידים אותם רק ב-Cloud Shell. שמות הכפתורים לפי הידוע ב-31.12.2026, וייתכנו הבדלים קטנים.

## 1. פרויקט Google Cloud
1. להיכנס ל-https://console.cloud.google.com עם חשבון Google הרגיל.
2. אם מוצע Free Trial, להפעיל אותו. **לא ללחוץ על Upgrade או Activate full account**: כל עוד לא שדרגת, Google לא מחייבת את הכרטיס.
3. New project, שם: `trading-app`, ואז Create.
4. Billing: לוודא שהפרויקט מקושר לחשבון החיוב.

## 2. מסד ב-Neon
1. להירשם ב-https://neon.com, תוכנית **Free**. אין צורך בכרטיס.
2. New project, שם: `autotrader`, ענן AWS, אזור **US East 1 (N. Virginia)**.
3. Connect: לכבות **Connection pooling** ולהשאיר את החלון פתוח. הכתובת תידרש בצעד 4.

## 3. בדיקת Yahoo מתוך Google
לפתוח Cloud Shell (הסמל `>_` למעלה) ולהדביק, עם מזהה הפרויקט שלך:
```
gcloud config set project PROJECT_ID
git clone -b claude/auto-portfolio-management-9isko7 https://github.com/orechick/trading_agent.git
cd trading_agent
bash deploy/google.sh check
```
אם Yahoo לא עונה, הסקריפט עוצר. לא ממשיכים, ומעבירים את השורות האחרונות ל-Claude.

## 4. הקמה
```
bash deploy/google.sh setup
```
הסקריפט מבקש שלושה דברים, ושום דבר לא מוצג על המסך:
1. המשתנים מ-Railway: backend, ואז Variables, ואז Raw Editor. להעתיק הכול, להדביק, ופעמיים Enter.
2. הכתובת מ-Neon.
3. סיסמה לכניסה לאפליקציה, 10 תווים לפחות.

בסוף מודפסות שתי כתובות: App ו-Server.

## 5. העתקת הנתונים
```
bash deploy/google.sh copy
```
אם Railway כבר נעצר, מעלים ל-Cloud Shell את קובץ הגיבוי ומריצים `bash deploy/google.sh restore FILE`.

## 6. גיבוי לילי ל-Drive
1. `bash deploy/google.sh backup-key` מציג שני מפתחות. את השני שומרים במנהל הסיסמאות: בלעדיו אי אפשר לפתוח גיבוי.
2. ב-https://script.google.com פותחים New project, מדביקים את `deploy/drive-backup.gs`, וממלאים את כתובת Server ואת המפתח הראשון.
3. בוחרים `setup`, לוחצים Run ומאשרים. קובץ ראשון יופיע בתיקייה `AutoTrader PRO Backup`.

## גבולות ה-0 דולר
| משאב | חינם בחודש | שימוש צפוי |
|---|---|---|
| Cloud Run, שרת | 180,000 שניות מעבד | כ-60,000–120,000 |
| Cloud Run, ריצה לילית | 240,000 | כ-35,000 |
| Neon, תעבורה | 5GB | כ-2.5GB |
| Neon, אחסון | 0.5GB | כ-60MB |
| מתזמן | 3 משימות | 2 |
| תמונות | 0.5GB | גרסה אחת של כל שירות. הגודל ייבדק אחרי ההקמה |

- שרת אחד לכל היותר ואף שרת קבוע, כך שעומס לא יכול להכפיל את השימוש.
- התראת התקציב (1, במטבע של החשבון) שולחת מייל. **היא לא עוצרת חיוב.**
- חשבון Free Trial נעצר אחרי 90 יום. כדי להמשיך צריך אז לשדרג; השימוש החינמי נשאר, אבל מאותו רגע חריגה כן תחויב.

## חזרה אחורה
אין Railway בתשלום, ולכן אחרי שייעצר הדרך חזרה היא הגיבוי המוצפן. עד אז לא מוחקים שם דבר.
