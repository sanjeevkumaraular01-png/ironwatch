import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/theme.dart';
import '../core/format.dart';
import '../core/repo.dart';

class StatusDot extends StatelessWidget {
  const StatusDot(this.status, {super.key, this.size = 8});
  final String? status;
  final double size;
  @override
  Widget build(BuildContext context) => Container(width: size, height: size, decoration: BoxDecoration(color: statusColor(status), shape: BoxShape.circle));
}

/// The web's status badge: dot + word in a quiet pill
class StatusPill extends StatelessWidget {
  const StatusPill(this.status, {super.key});
  final String? status;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
      decoration: BoxDecoration(color: c.secondary, borderRadius: BorderRadius.circular(999), border: Border.all(color: c.border)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [StatusDot(status, size: 6), const SizedBox(width: 6), Text(statusLabel(status), style: TextStyle(color: c.foreground, fontSize: 12, fontWeight: FontWeight.w500))]),
    );
  }
}

/// The web's severity badge: tinted pill with a bolt for critical
class SeverityPill extends StatelessWidget {
  const SeverityPill(this.severity, {super.key});
  final String severity;
  @override
  Widget build(BuildContext context) {
    final col = severityColor(severity);
    final label = severity.isEmpty ? '' : severity[0] + severity.substring(1).toLowerCase();
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: col.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(999), border: Border.all(color: col.withValues(alpha: 0.35))),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (severity == 'CRITICAL') Icon(Icons.bolt, size: 12, color: col),
        if (severity == 'CRITICAL') const SizedBox(width: 3),
        Text(label, style: TextStyle(color: col, fontSize: 11, fontWeight: FontWeight.w600)),
      ]),
    );
  }
}

/// A list body for a FutureProvider: spinner, readable error with retry, empty text, or the content.
class AsyncBody<T> extends StatelessWidget {
  const AsyncBody({super.key, required this.value, required this.builder, required this.onRetry, this.emptyWhen, this.emptyText = 'Nothing here yet'});
  final AsyncValue<T> value;
  final Widget Function(T data) builder;
  final VoidCallback onRetry;
  final bool Function(T data)? emptyWhen;
  final String emptyText;

  @override
  Widget build(BuildContext context) {
    return value.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (e, _) => ErrorView(message: errorText(e), onRetry: onRetry),
      data: (d) => emptyWhen?.call(d) == true ? EmptyView(emptyText) : builder(d),
    );
  }
}

class ErrorView extends StatelessWidget {
  const ErrorView({super.key, required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(Icons.cloud_off_outlined, size: 36, color: c.mutedForeground),
          const SizedBox(height: 12),
          Text(message, textAlign: TextAlign.center, style: TextStyle(color: c.mutedForeground)),
          const SizedBox(height: 16),
          OutlinedButton(onPressed: onRetry, child: const Text('Try again')),
        ]),
      ),
    );
  }
}

class EmptyView extends StatelessWidget {
  const EmptyView(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(text, textAlign: TextAlign.center, style: TextStyle(color: iw(context).mutedForeground))));
}

/// Label over value, as the asset header's BMC / HOST IP / SERIAL grid
class KV extends StatelessWidget {
  const KV(this.label, this.value, {super.key, this.mono = false});
  final String label;
  final String? value;
  final bool mono;
  @override
  Widget build(BuildContext context) {
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Eyebrow(label, size: 10),
      const SizedBox(height: 4),
      Text(value?.isNotEmpty == true ? value! : '—', style: TextStyle(fontSize: 14, fontFamily: mono ? 'monospace' : null, fontWeight: FontWeight.w500)),
    ]);
  }
}

/// A section heading inside a page ("Power", "Hardware")
class SectionTitle extends StatelessWidget {
  const SectionTitle(this.text, {super.key, this.trailing});
  final String text;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 18, 4, 8),
      child: Row(children: [Expanded(child: Text(text, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700))), if (trailing != null) trailing!]),
    );
  }
}

/// Page title block of the web: big title and a muted line under it
class PageTitle extends StatelessWidget {
  const PageTitle(this.title, {super.key, this.subtitle, this.trailing});
  final String title;
  final String? subtitle;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w700, height: 1.1)),
          if (subtitle != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(subtitle!, style: TextStyle(fontSize: 14, color: c.mutedForeground))),
        ]),
      ),
      if (trailing != null) trailing!,
    ]);
  }
}

/// The web's rounded tab strip (Open · Acknowledged · All Alerts …): the active one is a solid pill
class PillTabs extends StatelessWidget {
  const PillTabs({super.key, required this.tabs, required this.selected, required this.onSelect});
  final List<String> tabs;
  final int selected;
  final ValueChanged<int> onSelect;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Container(
      height: 44,
      decoration: BoxDecoration(color: c.card.withValues(alpha: 0.6), borderRadius: BorderRadius.circular(12), border: Border.all(color: c.border)),
      padding: const EdgeInsets.all(4),
      child: ListView(scrollDirection: Axis.horizontal, children: [
        for (var i = 0; i < tabs.length; i++)
          InkWell(
            borderRadius: BorderRadius.circular(9),
            onTap: () => onSelect(i),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              alignment: Alignment.center,
              decoration: BoxDecoration(color: i == selected ? (dark ? Iw.background : Colors.white) : null, borderRadius: BorderRadius.circular(9), boxShadow: i == selected ? [BoxShadow(color: Colors.black.withValues(alpha: 0.25), blurRadius: 6)] : null),
              child: Text(tabs[i], style: TextStyle(fontSize: 14, fontWeight: i == selected ? FontWeight.w600 : FontWeight.w500, color: i == selected ? c.foreground : c.mutedForeground)),
            ),
          ),
      ]),
    );
  }
}

/// Outlined small button of the web ("Acknowledge", "Import", "Power On")
class IwButton extends StatelessWidget {
  const IwButton(this.label, {super.key, this.icon, this.onTap, this.color, this.filled = false, this.busy = false, this.expand = false});
  final String label;
  final IconData? icon;
  final VoidCallback? onTap;
  final Color? color;
  final bool filled;
  final bool busy;
  final bool expand;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final col = color ?? c.foreground;
    final enabled = onTap != null && !busy;
    final child = Row(mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min, mainAxisAlignment: MainAxisAlignment.center, children: [
      if (busy) SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2, color: filled ? c.primaryForeground : col)) else if (icon != null) Icon(icon, size: 16, color: filled ? c.primaryForeground : col),
      if (icon != null || busy) const SizedBox(width: 8),
      Text(label, style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: filled ? c.primaryForeground : col)),
    ]);
    return Opacity(
      opacity: enabled ? 1 : 0.5,
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: enabled ? onTap : null,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            gradient: filled ? LinearGradient(colors: [c.primary, hsl(252, 85, 70)]) : null,
            color: filled ? null : c.card.withValues(alpha: 0.7),
            border: filled ? null : Border.all(color: color != null ? col.withValues(alpha: 0.35) : c.border),
            boxShadow: filled ? [BoxShadow(color: c.primary.withValues(alpha: 0.4), blurRadius: 20, spreadRadius: -4)] : null,
          ),
          child: child,
        ),
      ),
    );
  }
}

void toast(BuildContext context, String text, {bool error = false}) {
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text), backgroundColor: error ? Iw.offline : null));
}
