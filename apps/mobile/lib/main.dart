import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app/chrome.dart';
import 'app/router.dart';
import 'app/theme.dart';
import 'core/app_lock.dart';
import 'core/auth.dart';
import 'core/push.dart';

/// A message that arrives while the app is closed: Android shows it itself (it carries a notification part),
/// nothing to do here, but Firebase wants a handler.
@pragma('vm:entry-point')
Future<void> _onBackgroundMessage(RemoteMessage message) async {}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(statusBarColor: Colors.transparent));
  if (!kIsWeb) {
    // Works only in a build that carries google-services.json; otherwise push is simply off
    try {
      await Firebase.initializeApp();
      PushNotifier.firebaseReady = true;
      FirebaseMessaging.onBackgroundMessage(_onBackgroundMessage);
    } catch (_) {
      PushNotifier.firebaseReady = false;
    }
  }
  runApp(const ProviderScope(child: IronWatchApp()));
}

class IronWatchApp extends ConsumerStatefulWidget {
  const IronWatchApp({super.key});
  @override
  ConsumerState<IronWatchApp> createState() => _IronWatchAppState();
}

class _IronWatchAppState extends ConsumerState<IronWatchApp> {
  @override
  void initState() {
    super.initState();
    // A saved session is picked up again before the first page shows
    Future.microtask(() => ref.read(authProvider.notifier).restore());
  }

  @override
  Widget build(BuildContext context) {
    final router = ref.watch(routerProvider);
    // Signed in (fresh or restored): register this phone for alerts; a tapped notification opens its page
    ref.listen(authProvider, (prev, next) {
      if (next.status == AuthStatus.signedIn && prev?.status != AuthStatus.signedIn) {
        final push = ref.read(pushProvider.notifier);
        push.onOpen = (route) => router.go(route);
        push.init().then((_) => push.flushPendingOpen());
      }
    });
    return MaterialApp.router(
      title: 'IronWatch',
      debugShowCheckedModeBanner: false,
      theme: iwTheme(Brightness.light),
      darkTheme: iwTheme(Brightness.dark),
      themeMode: ref.watch(themeModeProvider),
      routerConfig: router,
      builder: (context, child) => AppLock(child: child ?? const SizedBox.shrink()),
    );
  }
}
