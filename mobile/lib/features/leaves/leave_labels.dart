const paidLeaveTypes = ['CASUAL', 'SICK', 'EARNED'];

const _typeNames = {
  'CASUAL': 'Casual Leave',
  'SICK': 'Sick Leave',
  'EARNED': 'Earned Leave',
  'UNPAID': 'Unpaid Leave',
};

const _halfNames = {
  'FIRST_HALF': 'First half',
  'SECOND_HALF': 'Second half',
};

String leaveTypeName(Object? type) => _typeNames[type] ?? '$type';

String halfDayName(Object? session) => _halfNames[session] ?? 'Half-Day';

/// `2`, `2.5`: half days are the only fractions.
String dayCount(Object? days) {
  final value = days as num? ?? 0;
  return value == value.roundToDouble() ? '${value.round()}' : '$value';
}

String daysText(Object? days) =>
    '${dayCount(days)} ${(days as num? ?? 0) > 1 || days == 0 ? 'days' : 'day'}';

/// The date part of a server date, or of a local one.
String isoDate(Object? date) =>
    (date is DateTime ? date.toIso8601String() : '$date').substring(0, 10);

String leaveDates(Map<String, dynamic> leave) {
  final start = isoDate(leave['startDate']);
  final end = isoDate(leave['endDate']);
  return start == end ? start : '$start to $end';
}

/// `2026-12-28 to 2026-12-29 • 2 days`, or the half of the day.
String leavePeriod(Map<String, dynamic> leave) =>
    '${leaveDates(leave)} • ${daysText(leave['days'])}'
    '${leave['isHalfDay'] == true ? ' (${halfDayName(leave['halfDaySession']).toLowerCase()})' : ''}';

String personName(Map<String, dynamic>? person) => person == null
    ? 'Unavailable Employee'
    : '${person['name']} (${person['employeeCode'] ?? '--'})';
