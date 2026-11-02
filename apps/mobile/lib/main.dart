import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app/chrome.dart';
import 'app/router.dart';
import 'app/theme.dart';
import 'core/app_lock.dart';
import 'core/auth.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(statusBarColor: Colors.transparent));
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
