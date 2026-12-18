# EGYPlasma Staff app (Android & iPhone)

The staff app of **register.egyplasma.com**. It signs in with the same staff accounts as the admin board
(`admin/applicants`) and follows the same permissions. Every change made in the app is written to the staff
activity log, marked "app".

| Tab | What it does | Permission |
|---|---|---|
| Home | Running events and events open for applications, with their numbers; new applications of the last 7 days | any |
| Applicants | Every event → its applicants (search, status and evaluation filters) → one applicant: call / WhatsApp / e-mail, documents (PDF viewer), motivation letter, other EGYPlasma events | Applicants |
| | Accept / Wait / Reject, fees and payment method | Evaluate |
| Attendance | Scan the attendee cards with the camera (or type the code or ID), or tick present / absent by hand. Works with both methods of the website: once for the event, or every day | Attendance |
| News | News of www.egyplasma.com (with a photo from the phone) and the announcements of the events | News & announcements |
| More | Your account, offline lists, sign out | — |

## 1. Upload the server part first

Upload these three files to **register.egyplasma.com → admin/applicants/** (Hostinger File Manager), replacing `news.php`:

- `app_api.php` — new: the app talks to this file
- `news_admin_lib.php` — new: the news helpers, now shared by `news.php` and the app
- `news.php` — changed: it now loads `news_admin_lib.php` (nothing else changed)

Check: open `https://register.egyplasma.com/admin/applicants/app_api.php?op=ping` in a browser. It should show `{"ok":true,...}`.

The table `admin_app_tokens` is created automatically. A sign-in in the app stops working when the account is disabled,
its password changes, after 60 days without use, or on *Sign out*.

## 2. Build the Android app in the cloud (no Android Studio)

Every push to `main` builds the app: **Actions → Build Android app → latest run → Artifacts** →
`EGYPlasma-Staff-android-N.zip` → **EGYPlasma-Staff-debug.apk**.
Send the APK to staff phones (WhatsApp/Drive). On the phone: open it → allow "Install unknown apps" → Install.
A new version installs over the old one and keeps the sign-in.

For Google Play: create a signing key and add the secrets `EG_KEYSTORE_BASE64`, `EG_KEYSTORE_PASSWORD`, `EG_KEY_ALIAS`,
`EG_KEY_PASSWORD` (same steps as the E-Gradials app); the next build also gives `.apk` and `.aab` release files.

## 3. iPhone

Needs a Mac with Xcode and an Apple Developer account (US$99/year): `npm install`, `npm run build:web`, `npx cap sync ios`,
`npx cap open ios`, then sign and distribute with TestFlight (bundle ID `com.egyplasma.staff`).

## Attendance without internet

1. While online, open the event's attendance once (or *More → Save lists*): the list with every card code is saved on the phone.
2. At the venue the app works without internet: scans and ticks are saved on the phone. A yellow bar shows how many are waiting.
3. They are sent automatically when the internet is back (also every 30 seconds and when the app is opened). *Send now* is in the bar.
4. Anything the server refuses (for example a card of another event) is listed under *Review*.

A card accepted after the list was saved is checked by the server when online.

## When you change the app

Server changes (`app_api.php`) work at once. Changes to the app's pages (`web/`) need a new build: push to GitHub.
