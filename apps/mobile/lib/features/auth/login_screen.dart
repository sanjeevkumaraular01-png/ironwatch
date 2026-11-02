import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/auth.dart';
import '../../core/config.dart';

/// Sign in with the IronWatch login; a one-time code field appears when the account has 2-step verification.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});
  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _login = TextEditingController();
  final _password = TextEditingController();
  final _code = TextEditingController();
  bool _busy = false;
  bool _needsCode = false;
  bool _showPassword = false;
  String? _error;

  @override
  void dispose() {
    _login.dispose();
    _password.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final login = _login.text.trim();
    if (login.isEmpty || _password.text.isEmpty) {
      setState(() => _error = 'Enter your login and password');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final done = await ref.read(authProvider.notifier).login(login, _password.text, mfaCode: _needsCode ? _code.text.trim() : null);
      if (!done && mounted) setState(() => _needsCode = true);
    } catch (e) {
      if (mounted) setState(() => _error = ApiClient.describe(e).message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(24, 32, 24, 24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: AutofillGroup(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(children: [
                      Container(
                        width: 44,
                        height: 44,
                        decoration: BoxDecoration(color: IwColors.accent, borderRadius: BorderRadius.circular(12)),
                        child: const Icon(Icons.shield_outlined, color: Color(0xFF04131A)),
                      ),
                      const SizedBox(width: 12),
                      Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text('WEBYNE', style: TextStyle(fontSize: 11, letterSpacing: 2.5, color: dark ? const Color(0xFF94A3B8) : IwColors.muted)),
                        const Text('IronWatch', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
                      ]),
                    ]),
                    const SizedBox(height: 36),
                    Text(_needsCode ? 'Enter your verification code' : 'Sign in', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600)),
                    const SizedBox(height: 6),
                    Text(
                      _needsCode ? 'Open your authenticator app and type the 6-digit code.' : 'Your IronWatch login. Customers use their portal login.',
                      style: const TextStyle(color: IwColors.muted),
                    ),
                    const SizedBox(height: 22),
                    if (!_needsCode) ...[
                      TextField(
                        controller: _login,
                        autofillHints: const [AutofillHints.username],
                        keyboardType: TextInputType.emailAddress,
                        textInputAction: TextInputAction.next,
                        decoration: const InputDecoration(labelText: 'Email or username', prefixIcon: Icon(Icons.person_outline)),
                      ),
                      const SizedBox(height: 14),
                      TextField(
                        controller: _password,
                        autofillHints: const [AutofillHints.password],
                        obscureText: !_showPassword,
                        textInputAction: TextInputAction.done,
                        onSubmitted: (_) => _submit(),
                        decoration: InputDecoration(
                          labelText: 'Password',
                          prefixIcon: const Icon(Icons.lock_outline),
                          suffixIcon: IconButton(
                            icon: Icon(_showPassword ? Icons.visibility_off_outlined : Icons.visibility_outlined),
                            onPressed: () => setState(() => _showPassword = !_showPassword),
                          ),
                        ),
                      ),
                    ] else
                      TextField(
                        controller: _code,
                        autofocus: true,
                        autofillHints: const [AutofillHints.oneTimeCode],
                        keyboardType: TextInputType.number,
                        maxLength: 6,
                        style: const TextStyle(fontSize: 22, letterSpacing: 8),
                        textAlign: TextAlign.center,
                        onSubmitted: (_) => _submit(),
                        decoration: const InputDecoration(labelText: 'Verification code', counterText: ''),
                      ),
                    if (_error != null) ...[
                      const SizedBox(height: 14),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        decoration: BoxDecoration(color: IwColors.offline.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(10)),
                        child: Text(_error!, style: const TextStyle(color: IwColors.offline, fontSize: 13)),
                      ),
                    ],
                    const SizedBox(height: 20),
                    FilledButton(
                      onPressed: _busy ? null : _submit,
                      child: _busy
                          ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Color(0xFF04131A)))
                          : Text(_needsCode ? 'Verify' : 'Sign in'),
                    ),
                    if (_needsCode)
                      TextButton(onPressed: _busy ? null : () => setState(() => _needsCode = false), child: const Text('Back')),
                    const SizedBox(height: 28),
                    Text(AppConfig.baseUrl.replaceFirst(RegExp(r'^https?://'), ''), textAlign: TextAlign.center, style: const TextStyle(fontSize: 12, color: IwColors.muted)),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
