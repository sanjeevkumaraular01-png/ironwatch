import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:ironwatch/app/theme.dart';
import 'package:ironwatch/features/auth/login_screen.dart';

void main() {
  testWidgets('the login page asks for login and password and refuses an empty form', (tester) async {
    await tester.pumpWidget(ProviderScope(child: MaterialApp(theme: iwTheme(Brightness.dark), home: const LoginScreen())));
    expect(find.text('IronWatch'), findsOneWidget);
    expect(find.widgetWithText(TextField, 'Email or username'), findsOneWidget);
    expect(find.widgetWithText(TextField, 'Password'), findsOneWidget);

    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pump();
    expect(find.text('Enter your login and password'), findsOneWidget);
  });

  testWidgets('status colours follow the web app', (tester) async {
    expect(statusColor('ONLINE'), IwColors.online);
    expect(statusColor('DEGRADED'), IwColors.degraded);
    expect(statusColor('OFFLINE'), IwColors.offline);
    expect(statusColor('UNKNOWN'), IwColors.muted);
  });
}
