import 'package:flutter/material.dart';
import 'package:local_auth/local_auth.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../app/theme.dart';

/// Fingerprint, face or the phone's PIN when the app comes back after a while away. On by default when the phone
/// has a screen lock (pref "lock"); the lock screen covers the whole app until unlocked.
class AppLock extends StatefulWidget {
  const AppLock({super.key, required this.child, this.lockAfter = const Duration(minutes: 5)});
  final Widget child;
  final Duration lockAfter;

  static Future<bool> isEnabled() async => (await SharedPreferences.getInstance()).getBool('lock') ?? true;
  static Future<void> setEnabled(bool on) async => (await SharedPreferences.getInstance()).setBool('lock', on);
  static Future<bool> canLock() async {
    try {
      final auth = LocalAuthentication();
      return await auth.isDeviceSupported() && (await auth.canCheckBiometrics || true);
    } catch (_) {
      return false;
    }
  }

  @override
  State<AppLock> createState() => _AppLockState();
}

class _AppLockState extends State<AppLock> with WidgetsBindingObserver {
  final _auth = LocalAuthentication();
  DateTime? _hiddenAt;
  bool _locked = false;
  bool _prompting = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _lockIfEnabled();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused || state == AppLifecycleState.hidden) {
      _hiddenAt ??= DateTime.now();
    } else if (state == AppLifecycleState.resumed) {
      final away = _hiddenAt == null ? Duration.zero : DateTime.now().difference(_hiddenAt!);
      _hiddenAt = null;
      if (!_locked && away >= widget.lockAfter) _lockIfEnabled();
    }
  }

  Future<void> _lockIfEnabled() async {
    if (!await AppLock.isEnabled() || !await AppLock.canLock()) return;
    if (!mounted) return;
    setState(() => _locked = true);
    _unlock();
  }

  Future<void> _unlock() async {
    if (_prompting) return;
    setState(() {
      _prompting = true;
      _error = null;
    });
    try {
      final ok = await _auth.authenticate(
        localizedReason: 'Unlock IronWatch',
        options: const AuthenticationOptions(stickyAuth: true, biometricOnly: false),
      );
      if (ok && mounted) setState(() => _locked = false);
      if (!ok && mounted) setState(() => _error = 'Not unlocked');
    } catch (e) {
      if (mounted) setState(() => _error = 'Could not use the phone lock: $e');
    } finally {
      if (mounted) setState(() => _prompting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!_locked) return widget.child;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Container(
                width: 64,
                height: 64,
                decoration: BoxDecoration(color: IwColors.accent.withValues(alpha: 0.15), borderRadius: BorderRadius.circular(18)),
                child: const Icon(Icons.lock_outline, color: IwColors.accent, size: 32),
              ),
              const SizedBox(height: 20),
              const Text('IronWatch is locked', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w600)),
              const SizedBox(height: 8),
              const Text('Use your fingerprint, face or phone PIN to continue.', textAlign: TextAlign.center, style: TextStyle(color: IwColors.muted)),
              if (_error != null) ...[const SizedBox(height: 12), Text(_error!, style: const TextStyle(color: IwColors.offline))],
              const SizedBox(height: 24),
              FilledButton.icon(onPressed: _prompting ? null : _unlock, icon: const Icon(Icons.fingerprint), label: const Text('Unlock')),
            ]),
          ),
        ),
      ),
    );
  }
}
