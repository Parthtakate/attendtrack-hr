/// The notice every user must accept once. Bump the version when the text
/// changes in substance, so everyone is asked again.
const privacyNoticeVersion = '2027-01';

const _privacyNoticeTemplate = '''
Privacy notice for AttendTrack HR (version $privacyNoticeVersion)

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

By tapping Accept you confirm that you have read this notice.''';

/// The notice text with the company's name filled in. Without a name the
/// employer is not named.
String privacyNoticeText({String? companyName, String contact = 'HR'}) {
  final name = companyName == null || companyName.trim().isEmpty
      ? 'Your employer'
      : companyName.trim();
  return _privacyNoticeTemplate
      .trim()
      .replaceAll('[Company name]', name)
      .replaceAll('[contact]', contact);
}
