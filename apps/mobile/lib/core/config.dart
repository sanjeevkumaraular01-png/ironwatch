/// Build-time settings, passed as --dart-define by infrastructure/android/build-flutter.sh.
class AppConfig {
  /// Where IronWatch runs, without a trailing slash.
  static const baseUrl = String.fromEnvironment('BASE_URL', defaultValue: 'https://163.227.190.66:8443');

  /// SHA-256 fingerprint of IronWatch's TLS certificate ("AB:CD:..."): the app trusts exactly this certificate,
  /// so a self-signed server works and nobody can sit in between. Empty = system trust only.
  static const certSha256 = String.fromEnvironment('CERT_SHA256', defaultValue: '');

  static const apiUrl = '$baseUrl/api/v1';
  static const appVersion = String.fromEnvironment('APP_VERSION', defaultValue: '2.0.0');

  /// The backend gives this user agent a 30-day refresh token (jwt.refreshExpiresInApp).
  static const userAgent = 'IronWatchAndroid/$appVersion (flutter)';
}
