/// Date and time in India for a server time, or `--` if there is none.
String formatIstDateTime(Object? iso) {
  final time = DateTime.tryParse(iso?.toString() ?? '');
  if (time == null) return '--';
  final ist = time.toUtc().add(const Duration(hours: 5, minutes: 30));
  return ist.toIso8601String().substring(0, 16).replaceFirst('T', ' ');
}

/// The moment when clocks in India show this date and time.
DateTime utcFromIst(DateTime date, int hour, int minute) =>
    DateTime.utc(date.year, date.month, date.day, hour, minute)
        .subtract(const Duration(hours: 5, minutes: 30));

/// Like [formatIstDateTime], without the date.
String formatIstTime(Object? iso) => formatIstDateTime(iso).split(' ').last;

/// Today's date in India as `YYYY-MM-DD`, the form the API takes for `date`.
String istDateString([DateTime? now]) => (now ?? DateTime.now())
    .toUtc()
    .add(const Duration(hours: 5, minutes: 30))
    .toIso8601String()
    .substring(0, 10);
