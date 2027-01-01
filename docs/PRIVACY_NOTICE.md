# Privacy notice (text for publishing)

The text below is the same text the app shows before first use (version 2027-01). Each person's acceptance is recorded on the server. Before launch:

1. Replace the two placeholders, `[Company name]` and `[contact]` (an email address or phone number that somebody answers), here **and** in the app text (`mobile/lib/core/privacy_notice.dart`), so both say the same.
2. Have a lawyer read it. It was written from general knowledge of India's data-protection rules, not as legal advice.
3. Publish it at a public web address (a page on the company website, or a public document). Google Play asks for that address as the privacy policy URL, and what you declare there about location must say the same as the location lines below.
4. The periods in "How long we keep it" (90 and 180 days) are what the server deletes by default (`RETENTION_LOCATION_DAYS`, `RETENTION_SELFIE_DAYS` in `backend/.env.example`). If you change those settings, change this text and the app text too, and give the notice a new version so people accept it again.

---

Privacy notice for AttendTrack HR (version 2027-01)

[Company name] uses the AttendTrack HR app to record attendance and pay for its employees. This notice says what the app collects and why.

What we collect
- Your name, phone number, employee code, department and role.
- The time and place of your check-in and check-out, and a selfie at each.
- Your phone's location every 30 minutes while you are checked in, for at most 16 hours after check-in, also when the app is in the background.
- Field visit details, leave requests, and your salary and payslips.

Why
- To record attendance and work locations, to calculate pay, and to manage leave and field visits.

Who sees it
- HR and admins see all of it. Your supervisor sees your attendance, location and leave. You see your own data. Salary is seen only by HR, admins and you.

How long we keep it
- Location points are deleted after 90 days. Selfies are deleted after 180 days.
- Attendance, leave and payroll records are kept for as long as the law requires.

Your choices
- Location is collected only while you are checked in. You can check out at any time.
- For questions, or to correct or delete your data, contact [contact].

By tapping Accept you confirm that you have read this notice.
