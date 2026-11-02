import 'package:intl/intl.dart';

/// "2 min ago", "3 h ago", "yesterday", "12 Oct" — the way the web app shows times.
String timeAgo(String? iso, {String never = 'never'}) {
  final t = parseDate(iso);
  if (t == null) return never;
  final d = DateTime.now().difference(t);
  if (d.inSeconds < 45) return 'just now';
  if (d.inMinutes < 60) return '${d.inMinutes} min ago';
  if (d.inHours < 24) return '${d.inHours} h ago';
  if (d.inDays == 1) return 'yesterday';
  if (d.inDays < 7) return '${d.inDays} days ago';
  return DateFormat('d MMM').format(t.toLocal());
}

DateTime? parseDate(String? iso) => iso == null ? null : DateTime.tryParse(iso);

String dateTime(String? iso) {
  final t = parseDate(iso);
  return t == null ? '—' : DateFormat('d MMM yyyy, HH:mm').format(t.toLocal());
}

/// "4:24" from a remaining duration
String mmss(Duration d) {
  final s = d.isNegative ? 0 : d.inSeconds;
  return '${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')}';
}

String statusLabel(String? s) {
  switch (s) {
    case 'ONLINE':
      return 'Online';
    case 'OFFLINE':
      return 'Offline';
    case 'DEGRADED':
      return 'Degraded';
    case 'CRITICAL':
      return 'Critical';
    case 'MAINTENANCE':
      return 'Maintenance';
    default:
      return 'Unknown';
  }
}
