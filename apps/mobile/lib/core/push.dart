import 'dart:async';
import 'dart:io';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'auth.dart';
import 'config.dart';

/// Where push on this phone stands.
enum PushStatus {
  /// Not looked at yet
  unknown,

  /// This build has no Firebase configuration (google-services.json), so the phone cannot register
  unavailable,

  /// IronWatch has no Firebase service account: the server cannot send to phones
  serverOff,

  /// The person refused notifications for IronWatch in Android
  denied,

  /// Registered; alerts arrive
  on,

  /// Signed out or turned off on this phone
  off,

  /// Registration failed (network, server); retried on the next start
  error,
}

@immutable
class PushState {
  const PushState({this.status = PushStatus.unknown, this.detail, this.deviceId, this.minSeverity = 'WARNING'});
  final PushStatus status;
  /// A sentence for the account page when something is in the way
  final String? detail;
  final String? deviceId;
  /// Lowest severity this phone gets: CRITICAL, WARNING or INFO
  final String minSeverity;

  PushState copyWith({PushStatus? status, String? detail, String? deviceId, String? minSeverity}) =>
      PushState(status: status ?? this.status, detail: detail, deviceId: deviceId ?? this.deviceId, minSeverity: minSeverity ?? this.minSeverity);
}

/// The web app's link in a notification → the page of this app.
String routeForPushUrl(String? url, {bool customer = false}) {
  if (url == null || url.isEmpty) return customer ? '/portal/servers' : '/dashboard';
  final asset = RegExp(r'^/assets/([^/?#]+)').firstMatch(url);
  if (asset != null) return customer ? '/portal/servers/${asset.group(1)}' : '/servers/${asset.group(1)}';
  if (url.startsWith('/portal')) return '/portal/servers';
  if (url.startsWith('/alerts')) return customer ? '/portal/servers' : '/alerts';
  if (url.startsWith('/notifications')) return customer ? '/portal/servers' : '/notifications';
  return customer ? '/portal/servers' : '/dashboard';
}

const _channelAlerts = AndroidNotificationChannel('alerts', 'Alerts', description: 'Warnings and notices about your servers', importance: Importance.high);
const _channelCritical = AndroidNotificationChannel('alerts_critical', 'Critical alerts', description: 'Servers down, failed hardware, security notices', importance: Importance.max, playSound: true, enableVibration: true);

/// Alerts as phone notifications through Firebase Cloud Messaging: registers this phone with IronWatch after
/// sign-in (and again whenever Firebase rotates the token), shows messages that arrive while the app is open,
/// opens the right page when one is tapped, and hands the token back on sign-out.
class PushNotifier extends Notifier<PushState> {
  /// Set by main(): Firebase.initializeApp() worked (the build carries google-services.json)
  static bool firebaseReady = false;

  /// Set by the app shell: navigate to a page of this app
  void Function(String route)? onOpen;

  final _local = FlutterLocalNotificationsPlugin();
  StreamSubscription<String>? _tokenSub;
  StreamSubscription<RemoteMessage>? _messageSub;
  StreamSubscription<RemoteMessage>? _openedSub;
  String? _token;
  bool _wired = false;
  String? _pendingRoute;

  @override
  PushState build() {
    AuthNotifier.beforeSignOut.add(unregister);
    ref.onDispose(() {
      AuthNotifier.beforeSignOut.remove(unregister);
      _tokenSub?.cancel();
      _messageSub?.cancel();
      _openedSub?.cancel();
    });
    return const PushState();
  }

  ApiClient get _api => ref.read(apiProvider);
  bool get _customer => ref.read(authProvider).isCustomer;

  /// After sign-in (or a restored session). Safe to call again: it re-registers.
  Future<void> init() async {
    if (kIsWeb || !Platform.isAndroid) {
      state = const PushState(status: PushStatus.unavailable, detail: 'Push works on Android phones.');
      return;
    }
    if (!firebaseReady) {
      state = const PushState(status: PushStatus.unavailable, detail: 'This build of the app has no Firebase configuration.');
      return;
    }
    try {
      final cfg = await _api.get('/push/mobile/config') as Map<String, dynamic>?;
      if (cfg?['enabled'] != true) {
        state = const PushState(status: PushStatus.serverOff, detail: 'Not set up on this IronWatch yet (no Firebase service account).');
        return;
      }
      await _wire();
      final settings = await FirebaseMessaging.instance.requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        state = const PushState(status: PushStatus.denied, detail: 'Notifications for IronWatch are off in the phone settings.');
        return;
      }
      final token = await FirebaseMessaging.instance.getToken();
      if (token == null) throw ApiException('Firebase gave no token for this phone');
      await _register(token);
    } catch (e) {
      state = PushState(status: PushStatus.error, detail: ApiClient.describe(e).message);
    }
  }

  Future<void> _wire() async {
    if (_wired) return;
    _wired = true;
    await _local.initialize(
      const InitializationSettings(android: AndroidInitializationSettings('@mipmap/ic_launcher')),
      onDidReceiveNotificationResponse: (r) => _open(r.payload),
    );
    final android = _local.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
    await android?.createNotificationChannel(_channelAlerts);
    await android?.createNotificationChannel(_channelCritical);
    _tokenSub = FirebaseMessaging.instance.onTokenRefresh.listen((t) => _register(t).catchError((_) {}));
    // In the foreground Android shows nothing by itself: show it here
    _messageSub = FirebaseMessaging.onMessage.listen(_showForeground);
    _openedSub = FirebaseMessaging.onMessageOpenedApp.listen((m) => _open(m.data['url'] as String?));
    final initial = await FirebaseMessaging.instance.getInitialMessage();
    if (initial != null) _open(initial.data['url'] as String?);
  }

  Future<void> _register(String token) async {
    _token = token;
    final name = 'Android ${Platform.operatingSystemVersion}'.replaceAll(RegExp(r'\s+'), ' ').trim();
    final r = await _api.post('/push/mobile/devices', data: {
          'token': token,
          'platform': 'android',
          'deviceName': name.length > 80 ? name.substring(0, 80) : name,
          'appVersion': AppConfig.appVersion,
        }) as Map<String, dynamic>? ??
        {};
    state = PushState(status: PushStatus.on, deviceId: r['id'] as String?, minSeverity: (r['minSeverity'] ?? 'WARNING') as String);
  }

  Future<void> _showForeground(RemoteMessage m) async {
    final title = m.notification?.title ?? m.data['title'] as String? ?? 'IronWatch';
    final body = m.notification?.body ?? m.data['body'] as String? ?? '';
    final critical = m.data['severity'] == 'CRITICAL';
    final ch = critical ? _channelCritical : _channelAlerts;
    await _local.show(
      DateTime.now().millisecondsSinceEpoch ~/ 1000,
      title,
      body,
      NotificationDetails(
        android: AndroidNotificationDetails(ch.id, ch.name, channelDescription: ch.description, importance: ch.importance, priority: critical ? Priority.max : Priority.high, tag: m.data['tag'] as String?, styleInformation: BigTextStyleInformation(body)),
      ),
      payload: m.data['url'] as String?,
    );
  }

  void _open(String? url) {
    final route = routeForPushUrl(url, customer: _customer);
    if (onOpen != null) {
      onOpen!(route);
    } else {
      _pendingRoute = route;
    }
  }

  /// The shell calls this once it can navigate: a notification tapped before the app was ready is opened now.
  void flushPendingOpen() {
    final r = _pendingRoute;
    _pendingRoute = null;
    if (r != null) onOpen?.call(r);
  }

  Future<void> setMinSeverity(String severity) async {
    final id = state.deviceId;
    if (id == null) return;
    await _api.patch('/push/mobile/devices/$id', data: {'minSeverity': severity});
    state = state.copyWith(minSeverity: severity);
  }

  /// A test notification to every device of this person (browsers and phones).
  Future<int> sendTest() async {
    final r = await _api.post('/push/test') as Map<String, dynamic>? ?? {};
    return (r['sent'] ?? 0) as int;
  }

  /// Before sign-out: this phone stops getting this person's alerts.
  Future<void> unregister() async {
    final t = _token;
    if (t != null) {
      try {
        await _api.post('/push/mobile/unregister', data: {'token': t});
      } catch (_) {}
      try {
        await FirebaseMessaging.instance.deleteToken();
      } catch (_) {}
    }
    _token = null;
    state = const PushState(status: PushStatus.off);
  }
}

final pushProvider = NotifierProvider<PushNotifier, PushState>(PushNotifier.new);
