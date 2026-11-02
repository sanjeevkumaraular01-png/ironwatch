import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// The web app's tokens (apps/frontend/src/app/globals.css), in Flutter: the same navy surfaces, the same cyan.
Color hsl(double h, double s, double l, [double a = 1]) => HSLColor.fromAHSL(a, h, s / 100, l / 100).toColor();

class Iw {
  // dark (the default look)
  static final background = hsl(224, 47, 5);
  static final foreground = hsl(210, 40, 96);
  static final card = hsl(223, 42, 9);
  static final popover = hsl(224, 44, 8);
  static final primary = hsl(189, 94, 52);
  static final primaryForeground = hsl(224, 47, 6);
  static final secondary = hsl(222, 33, 14);
  static final muted = hsl(222, 33, 13);
  static final mutedForeground = hsl(216, 18, 64);
  static final accent = hsl(214, 40, 16);
  static final border = hsl(217, 33, 17);
  static final input = hsl(217, 33, 19);
  static final sidebar = hsl(225, 50, 6);
  static final sidebarAccent = hsl(214, 40, 14);
  static final neonCyan = hsl(189, 94, 55);
  static final neonViolet = hsl(262, 90, 68);
  static final neonPink = hsl(322, 90, 62);
  static final neonGreen = hsl(152, 80, 50);
  static final neonAmber = hsl(38, 95, 56);
  static final neonRed = hsl(352, 90, 60);
  // light
  static final lBackground = hsl(216, 33, 97);
  static final lForeground = hsl(222, 47, 11);
  static final lCard = Colors.white;
  static final lPrimary = hsl(192, 91, 36);
  static final lMutedForeground = hsl(215, 19, 42);
  static final lBorder = hsl(214, 28, 88);
  static final lSecondary = hsl(214, 32, 93);
  // tailwind status / severity
  static const online = Color(0xFF22C55E);
  static const offline = Color(0xFFEF4444);
  static const degraded = Color(0xFFF59E0B);
  static const critical = Color(0xFFDC2626);
  static const maintenance = Color(0xFF6366F1);
  static const unknown = Color(0xFF6B7280);
  static const sevInfo = Color(0xFF3B82F6);
  static const sevWarning = Color(0xFFF59E0B);
  static const sevError = Color(0xFFEF4444);
  static const sevCritical = Color(0xFFDC2626);
  static const radius = 12.0;
}

/// Colours of the current theme, the way the web's CSS variables flip between .dark and light
class IwColorsOf {
  IwColorsOf(this.dark);
  final bool dark;
  Color get background => dark ? Iw.background : Iw.lBackground;
  Color get foreground => dark ? Iw.foreground : Iw.lForeground;
  Color get card => dark ? Iw.card : Iw.lCard;
  Color get primary => dark ? Iw.primary : Iw.lPrimary;
  Color get primaryForeground => dark ? Iw.primaryForeground : Colors.white;
  Color get mutedForeground => dark ? Iw.mutedForeground : Iw.lMutedForeground;
  Color get border => dark ? Iw.border : Iw.lBorder;
  Color get secondary => dark ? Iw.secondary : Iw.lSecondary;
  Color get accent => dark ? Iw.accent : hsl(199, 60, 93);
  Color get input => dark ? Iw.input : hsl(214, 28, 86);
}

IwColorsOf iw(BuildContext context) => IwColorsOf(Theme.of(context).brightness == Brightness.dark);

TextStyle _geist(TextStyle base) {
  try {
    return GoogleFonts.getFont('Geist', textStyle: base);
  } catch (_) {
    return GoogleFonts.inter(textStyle: base);
  }
}

ThemeData iwTheme(Brightness brightness) {
  final dark = brightness == Brightness.dark;
  final c = IwColorsOf(dark);
  final base = ThemeData(brightness: brightness, useMaterial3: true);
  TextTheme text;
  try {
    text = GoogleFonts.getTextTheme('Geist', base.textTheme);
  } catch (_) {
    text = GoogleFonts.interTextTheme(base.textTheme);
  }
  text = text.apply(bodyColor: c.foreground, displayColor: c.foreground);
  final scheme = ColorScheme(
    brightness: brightness,
    primary: c.primary,
    onPrimary: c.primaryForeground,
    secondary: c.secondary,
    onSecondary: c.foreground,
    error: Iw.offline,
    onError: Colors.white,
    surface: c.background,
    onSurface: c.foreground,
    outline: c.border,
    surfaceContainerHighest: c.card,
  );
  return base.copyWith(
    colorScheme: scheme,
    scaffoldBackgroundColor: c.background,
    textTheme: text,
    primaryTextTheme: text,
    dividerTheme: DividerThemeData(color: c.border, space: 1),
    appBarTheme: AppBarTheme(backgroundColor: Colors.transparent, foregroundColor: c.foreground, elevation: 0, scrolledUnderElevation: 0),
    cardTheme: CardThemeData(color: c.card, elevation: 0, margin: EdgeInsets.zero, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Iw.radius), side: BorderSide(color: c.border))),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: c.background,
      hintStyle: _geist(TextStyle(color: c.mutedForeground, fontSize: 14)),
      contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: BorderSide(color: c.border)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: BorderSide(color: c.border)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: BorderSide(color: c.primary)),
    ),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, backgroundColor: c.card, contentTextStyle: _geist(TextStyle(color: c.foreground))),
    bottomSheetTheme: BottomSheetThemeData(backgroundColor: dark ? Iw.popover : Colors.white),
    dialogTheme: DialogThemeData(backgroundColor: dark ? Iw.popover : Colors.white),
  );
}

Color statusColor(String? status) => switch (status) {
      'ONLINE' => Iw.online,
      'OFFLINE' => Iw.offline,
      'DEGRADED' => Iw.degraded,
      'CRITICAL' => Iw.critical,
      'MAINTENANCE' => Iw.maintenance,
      _ => Iw.unknown,
    };

Color severityColor(String? s) => switch (s) {
      'CRITICAL' => Iw.sevCritical,
      'ERROR' => Iw.sevError,
      'WARNING' => Iw.sevWarning,
      _ => Iw.sevInfo,
    };

/// .holo-panel: glass, gradient hairline border, inner cyan glow. `alarm` = the red variant of the web.
class HoloPanel extends StatelessWidget {
  const HoloPanel({super.key, required this.child, this.padding = const EdgeInsets.all(16), this.alarm = false, this.onTap});
  final Widget child;
  final EdgeInsetsGeometry padding;
  final bool alarm;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final c = iw(context);
    final radius = BorderRadius.circular(16);
    final borderGradient = alarm
        ? LinearGradient(colors: [Iw.neonRed.withValues(alpha: 0.6), Iw.neonPink.withValues(alpha: 0.3), Iw.neonRed.withValues(alpha: 0.35)])
        : LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Iw.neonCyan.withValues(alpha: 0.55), Iw.neonViolet.withValues(alpha: 0.25), Iw.neonCyan.withValues(alpha: 0.08), Iw.neonPink.withValues(alpha: 0.35)], stops: const [0, 0.45, 0.7, 1]);
    final fill = !dark
        ? [c.card, c.card]
        : alarm
            ? [hsl(352, 60, 14, 0.8), hsl(340, 50, 8, 0.85)]
            : [hsl(220, 60, 12, 0.72), hsl(228, 55, 7, 0.78)];
    return Container(
      decoration: BoxDecoration(
        borderRadius: radius,
        gradient: dark ? borderGradient : null,
        border: dark ? null : Border.all(color: c.border),
        boxShadow: [
          BoxShadow(color: (alarm ? Iw.neonRed : Iw.neonCyan).withValues(alpha: dark ? 0.18 : 0.04), blurRadius: 40, spreadRadius: -18),
          BoxShadow(color: hsl(224, 90, 2, 0.9), blurRadius: 50, offset: const Offset(0, 20), spreadRadius: -28),
        ],
      ),
      padding: dark ? const EdgeInsets.all(1) : EdgeInsets.zero,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(15),
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 8, sigmaY: 8),
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: onTap,
              child: Ink(
                decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: fill)),
                child: Padding(padding: padding, child: child),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The everyday card: .bg-card in dark mode is glass (card colour at 62 % over the page), with a hairline border
class IwCard extends StatelessWidget {
  const IwCard({super.key, required this.child, this.padding = const EdgeInsets.all(16), this.onTap, this.glow = false});
  final Widget child;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;
  final bool glow;

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final c = iw(context);
    return Container(
      decoration: BoxDecoration(
        color: dark ? c.card.withValues(alpha: 0.62) : c.card,
        borderRadius: BorderRadius.circular(Iw.radius),
        border: Border.all(color: glow ? c.primary.withValues(alpha: 0.35) : c.border),
        boxShadow: [
          if (glow) BoxShadow(color: c.primary.withValues(alpha: 0.45), blurRadius: 24, spreadRadius: -4),
          if (dark) BoxShadow(color: hsl(224, 80, 2, 0.7), blurRadius: 32, offset: const Offset(0, 12), spreadRadius: -16),
        ],
      ),
      child: Material(
        color: Colors.transparent,
        borderRadius: BorderRadius.circular(Iw.radius),
        child: InkWell(borderRadius: BorderRadius.circular(Iw.radius), onTap: onTap, child: Padding(padding: padding, child: child)),
      ),
    );
  }
}

/// The dark page background of the web: two soft radial glows and a 44 px grid
class PageBackground extends StatelessWidget {
  const PageBackground({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Stack(children: [
      Positioned.fill(child: ColoredBox(color: iw(context).background)),
      if (dark) const Positioned.fill(child: CustomPaint(painter: _GridPainter())),
      child,
    ]);
  }
}

class _GridPainter extends CustomPainter {
  const _GridPainter();
  @override
  void paint(Canvas canvas, Size size) {
    final glow1 = Paint()..shader = RadialGradient(colors: [hsl(189, 94, 45, 0.10), Colors.transparent], stops: const [0, 0.6]).createShader(Rect.fromCenter(center: Offset(size.width * 0.12, -size.height * 0.05), width: 1100, height: 520));
    canvas.drawRect(Offset.zero & size, glow1);
    final glow2 = Paint()..shader = RadialGradient(colors: [hsl(252, 85, 60, 0.07), Colors.transparent], stops: const [0, 0.6]).createShader(Rect.fromCenter(center: Offset(size.width, 0), width: 900, height: 480));
    canvas.drawRect(Offset.zero & size, glow2);
    final line = Paint()
      ..color = hsl(214, 60, 60, 0.035)
      ..strokeWidth = 1;
    for (double x = 0; x < size.width; x += 44) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), line);
    }
    for (double y = 0; y < size.height; y += 44) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), line);
    }
  }

  @override
  bool shouldRepaint(_GridPainter old) => false;
}

/// Names the first screens used; kept so they build until each is redone in the web's exact look
class IwColors {
  static const accent = Color(0xFF06B6D4);
  static const darkBg = Color(0xFF070B14);
  static const darkCard = Color(0xFF0E1526);
  static const darkBorder = Color(0xFF1E293B);
  static const lightBg = Color(0xFFF8FAFC);
  static const online = Iw.online;
  static const degraded = Iw.degraded;
  static const offline = Iw.offline;
  static const muted = Color(0xFF64748B);
}

/// Uppercase tracked label, as in "COMMAND CENTER" and the KV labels
class Eyebrow extends StatelessWidget {
  const Eyebrow(this.text, {super.key, this.color, this.size = 11});
  final String text;
  final Color? color;
  final double size;
  @override
  Widget build(BuildContext context) => Text(text.toUpperCase(), style: TextStyle(fontSize: size, letterSpacing: size * 0.18, fontWeight: FontWeight.w600, color: color ?? iw(context).mutedForeground));
}
