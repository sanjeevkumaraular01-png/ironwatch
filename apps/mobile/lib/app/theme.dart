import 'package:flutter/material.dart';

/// IronWatch's colours: the dark console look of the web app, cyan accent, and a light theme for daylight.
class IwColors {
  static const accent = Color(0xFF06B6D4);
  static const darkBg = Color(0xFF070B14);
  static const darkCard = Color(0xFF0E1526);
  static const darkBorder = Color(0xFF1E293B);
  static const lightBg = Color(0xFFF8FAFC);
  static const lightCard = Colors.white;
  static const lightBorder = Color(0xFFE2E8F0);
  static const online = Color(0xFF10B981);
  static const degraded = Color(0xFFF59E0B);
  static const offline = Color(0xFFEF4444);
  static const muted = Color(0xFF64748B);
}

ThemeData iwTheme(Brightness brightness) {
  final dark = brightness == Brightness.dark;
  final scheme = ColorScheme.fromSeed(
    seedColor: IwColors.accent,
    brightness: brightness,
    primary: IwColors.accent,
    surface: dark ? IwColors.darkBg : IwColors.lightBg,
  );
  final cardColor = dark ? IwColors.darkCard : IwColors.lightCard;
  final border = dark ? IwColors.darkBorder : IwColors.lightBorder;
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: scheme.surface,
    cardTheme: CardThemeData(
      color: cardColor,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: BorderSide(color: border)),
    ),
    appBarTheme: AppBarTheme(backgroundColor: scheme.surface, foregroundColor: scheme.onSurface, elevation: 0, scrolledUnderElevation: 0, centerTitle: false),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: cardColor,
      indicatorColor: IwColors.accent.withValues(alpha: 0.18),
      labelTextStyle: WidgetStatePropertyAll(TextStyle(fontSize: 12, fontWeight: FontWeight.w500, color: scheme.onSurface)),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: dark ? const Color(0xFF0B1225) : Colors.white,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: border)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: border)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: IwColors.accent, width: 1.5)),
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: IwColors.accent,
        foregroundColor: const Color(0xFF04131A),
        minimumSize: const Size.fromHeight(48),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
      ),
    ),
    dividerTheme: DividerThemeData(color: border, space: 1),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating),
  );
}

/// Status colour the way the web app shows it
Color statusColor(String? status) {
  switch (status) {
    case 'ONLINE':
      return IwColors.online;
    case 'DEGRADED':
    case 'CRITICAL':
      return IwColors.degraded;
    case 'OFFLINE':
      return IwColors.offline;
    default:
      return IwColors.muted;
  }
}
