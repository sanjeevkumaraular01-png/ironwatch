import 'dart:async';
import 'dart:ui' as ui;

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../app/theme.dart';
import '../core/api.dart';
import '../core/auth.dart';
import '../core/format.dart';
import 'rfb.dart';

/// The server's screen on the phone. Staff open it from a server (IronWatch picks VNC or the BMC's own console
/// in a console browser); customers open it from their 5-minute console link. Tap = click, long press = right
/// click, pinch = zoom, the phone keyboard types, a key bar has what phones lack.
class ConsoleScreen extends ConsumerStatefulWidget {
  const ConsoleScreen({super.key, this.assetId, this.shareToken}) : assert(assetId != null || shareToken != null);
  final String? assetId;
  final String? shareToken;
  @override
  ConsumerState<ConsoleScreen> createState() => _ConsoleScreenState();
}

class _Session {
  _Session({required this.mode, required this.wsPath, this.sessionId, this.endsAt, this.server, this.progress});
  final String mode; // vnc | browser
  final String wsPath;
  final String? sessionId;
  final DateTime? endsAt;
  final String? server;
  Map<String, dynamic>? progress;
}

class _ConsoleScreenState extends ConsumerState<ConsoleScreen> {
  _Session? _session;
  RfbClient? _rfb;
  ui.Image? _image;
  bool _decoding = false;
  bool _frameDirty = false;
  String _state = 'opening'; // opening | waiting | connecting | connected | closed | error
  String _status = 'Opening the console…';
  String? _error;
  Map<String, dynamic>? _shareInfo;
  Map<String, dynamic>? _login;
  bool _loginBusy = false;
  Timer? _progressTimer;
  Timer? _clock;
  DateTime _now = DateTime.now();
  bool _showKeys = true;
  final _focus = FocusNode();
  final _typing = TextEditingController(text: ' ');
  final _viewKey = GlobalKey();
  final _transform = TransformationController();

  bool get _isShare => widget.shareToken != null;

  bool _landscape = true;

  void _applyOrientation() {
    SystemChrome.setPreferredOrientations(_landscape ? [DeviceOrientation.landscapeLeft, DeviceOrientation.landscapeRight] : [DeviceOrientation.portraitUp]);
  }

  @override
  void initState() {
    super.initState();
    WakelockPlus.enable();
    // A 1600×900 screen reads best sideways; the rotate button brings portrait back
    _applyOrientation();
    _clock = Timer.periodic(const Duration(seconds: 1), (_) => setState(() => _now = DateTime.now()));
    _isShare ? _loadShare() : _openStaff();
  }

  @override
  void dispose() {
    SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp, DeviceOrientation.portraitDown, DeviceOrientation.landscapeLeft, DeviceOrientation.landscapeRight]);
    WakelockPlus.disable();
    _progressTimer?.cancel();
    _clock?.cancel();
    _rfb?.close();
    _focus.dispose();
    _typing.dispose();
    _transform.dispose();
    super.dispose();
  }

  ApiClient get _api => ref.read(apiProvider);

  // ── Opening ──────────────────────────────────────────────────────────────

  Future<void> _openStaff() async {
    setState(() {
      _state = 'opening';
      _status = 'Opening the console…';
      _error = null;
    });
    try {
      final r = await _api.dio.post('/console/assets/${widget.assetId}/session', options: Options(receiveTimeout: const Duration(seconds: 70)));
      final d = _api.unwrap(r) as Map<String, dynamic>;
      _start(_Session(mode: d['mode'] as String, wsPath: d['wsPath'] as String, sessionId: d['sessionId'] as String?, endsAt: parseDate(d['endsAt'] as String?), server: d['server'] as String?, progress: d['progress'] as Map<String, dynamic>?));
    } catch (e) {
      _fail(ApiClient.describe(e).message);
    }
  }

  Future<void> _loadShare() async {
    try {
      final info = await _api.dio.get('/public/console/${widget.shareToken}', options: Options(extra: {'noAuth': true}));
      final d = _api.unwrap(info) as Map<String, dynamic>;
      if (!mounted) return;
      setState(() {
        _shareInfo = d;
        _state = d['status'] == 'ENDED' ? 'closed' : 'waiting';
        _error = d['status'] == 'ENDED' ? (d['endedReason'] as String? ?? 'This console session has ended') : null;
      });
    } catch (e) {
      _fail(ApiClient.describe(e).message);
    }
  }

  Future<void> _connectShare() async {
    setState(() {
      _state = 'opening';
      _status = 'Starting the console…';
      _error = null;
    });
    try {
      final r = await _api.dio.post('/public/console/${widget.shareToken}/connect', options: Options(extra: {'noAuth': true}, receiveTimeout: const Duration(seconds: 70)));
      final d = _api.unwrap(r) as Map<String, dynamic>;
      _start(_Session(mode: d['mode'] as String, wsPath: d['wsPath'] as String, endsAt: parseDate(d['endsAt'] as String?), server: d['server'] as String?, progress: d['progress'] as Map<String, dynamic>?));
    } catch (e) {
      _fail(ApiClient.describe(e).message);
    }
  }

  Future<void> _start(_Session s) async {
    _session = s;
    _rfb?.close();
    final rfb = RfbClient(
      wsPath: s.wsPath,
      onFrame: _onFrame,
      onState: (state, [reason]) {
        if (!mounted) return;
        setState(() {
          if (state == 'connected') {
            _state = 'connected';
            _status = s.mode == 'vnc' ? 'Connected' : (s.progress?['message'] as String? ?? 'Connected');
          } else if (state == 'connecting') {
            _state = 'connecting';
            _status = 'Connecting to the screen…';
          } else {
            _state = state == 'error' ? 'error' : 'closed';
            _error = reason;
          }
        });
      },
    );
    _rfb = rfb;
    try {
      await rfb.connect();
    } catch (e) {
      _fail('Could not connect to the console stream: $e');
      return;
    }
    if (s.mode == 'browser') _followProgress();
  }

  /// A browser console: IronWatch signs in and opens the viewer; show each step until the screen is there.
  void _followProgress() {
    _progressTimer?.cancel();
    _progressTimer = Timer.periodic(const Duration(seconds: 2), (t) async {
      final s = _session;
      if (s == null || !mounted) return t.cancel();
      final step = s.progress?['step'];
      if (step == 'ready' || step == 'manual') return t.cancel();
      try {
        final path = _isShare ? '/public/console/${widget.shareToken}/progress' : '/console/sessions/${s.sessionId}/progress';
        final p = await _api.get(path) as Map<String, dynamic>;
        if (!mounted) return;
        setState(() => s.progress = p);
      } catch (_) {}
    });
  }

  void _fail(String message) {
    if (!mounted) return;
    setState(() {
      _state = 'error';
      _error = message;
    });
  }

  Future<void> _end() async {
    _rfb?.close();
    final s = _session;
    if (!_isShare && s?.sessionId != null) {
      try {
        await _api.delete('/console/sessions/${s!.sessionId}');
      } catch (_) {}
    }
    if (mounted) setState(() => _state = 'closed');
  }

  Future<void> _getLogin() async {
    setState(() => _loginBusy = true);
    try {
      final r = await _api.dio.post('/public/console/${widget.shareToken}/login', options: Options(extra: {'noAuth': true}));
      if (mounted) setState(() => _login = _api.unwrap(r) as Map<String, dynamic>);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(ApiClient.describe(e).message), backgroundColor: IwColors.offline));
    } finally {
      if (mounted) setState(() => _loginBusy = false);
    }
  }

  // ── Frames ───────────────────────────────────────────────────────────────

  void _onFrame() {
    _frameDirty = true;
    _decodeNext();
  }

  void _decodeNext() {
    final rfb = _rfb;
    if (_decoding || !_frameDirty || rfb == null || rfb.width == 0) return;
    _decoding = true;
    _frameDirty = false;
    final w = rfb.width, h = rfb.height;
    ui.decodeImageFromPixels(Uint8List.fromList(rfb.pixels), w, h, ui.PixelFormat.rgba8888, (img) {
      _decoding = false;
      if (!mounted) {
        img.dispose();
        return;
      }
      final old = _image;
      setState(() => _image = img);
      old?.dispose();
      if (_frameDirty) _decodeNext();
    });
  }

  // ── Input ────────────────────────────────────────────────────────────────

  /// Screen point → server pixel, through the fit-to-box scale and the pinch transform
  Offset? _toServer(Offset local) {
    final rfb = _rfb;
    final box = _viewKey.currentContext?.findRenderObject() as RenderBox?;
    if (rfb == null || rfb.width == 0 || box == null) return null;
    final scene = _transform.toScene(local);
    final size = box.size;
    final scale = (size.width / rfb.width).clamp(0.0, size.height / rfb.height);
    final drawnW = rfb.width * scale, drawnH = rfb.height * scale;
    final dx = (size.width - drawnW) / 2, dy = (size.height - drawnH) / 2;
    final x = (scene.dx - dx) / scale, y = (scene.dy - dy) / scale;
    if (x < 0 || y < 0 || x >= rfb.width || y >= rfb.height) return null;
    return Offset(x, y);
  }

  void _click(Offset local, int button) {
    final p = _toServer(local);
    final rfb = _rfb;
    if (p == null || rfb == null) return;
    HapticFeedback.selectionClick();
    rfb.pointer(p.dx.toInt(), p.dy.toInt(), buttons: 0);
    rfb.pointer(p.dx.toInt(), p.dy.toInt(), buttons: button);
    rfb.pointer(p.dx.toInt(), p.dy.toInt(), buttons: 0);
  }

  void _typed(String v) {
    final rfb = _rfb;
    if (rfb == null) return;
    // The field holds one sentinel space: more text = typed, less = backspace
    if (v.length > 1) {
      rfb.typeText(v.substring(1));
    } else if (v.isEmpty) {
      rfb.tapKey(Keysym.backspace);
    }
    _typing.value = const TextEditingValue(text: ' ', selection: TextSelection.collapsed(offset: 1));
  }

  Future<void> _paste() async {
    final data = await Clipboard.getData(Clipboard.kTextPlain);
    final text = data?.text;
    if (text == null || text.isEmpty) return;
    _rfb?.typeText(text);
  }

  // ── UI ───────────────────────────────────────────────────────────────────

  @override
  Widget build(BuildContext context) {
    final s = _session;
    final left = s?.endsAt == null ? null : s!.endsAt!.difference(_now);
    final progress = s?.progress;
    final step = progress?['step'];
    final canAct = !ref.watch(authProvider).isCustomer || _isShare;
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: IwColors.darkBg,
        foregroundColor: Colors.white,
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(s?.server ?? _shareInfo?['server']?.toString() ?? 'Console', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
          Text(_state == 'connected' ? _status : statusLabelOf(_state), style: const TextStyle(fontSize: 11, color: IwColors.muted)),
        ]),
        actions: [
          if (left != null && _state == 'connected')
            Padding(
              padding: const EdgeInsets.only(right: 6),
              child: Center(
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(color: left.inMinutes < 2 ? IwColors.offline.withValues(alpha: 0.2) : Colors.white10, borderRadius: BorderRadius.circular(8)),
                  child: Text(mmss(left), style: const TextStyle(fontFeatures: [ui.FontFeature.tabularFigures()], fontWeight: FontWeight.w600)),
                ),
              ),
            ),
          IconButton(
            onPressed: () {
              setState(() => _landscape = !_landscape);
              _applyOrientation();
            },
            icon: const Icon(Icons.screen_rotation_outlined),
            tooltip: 'Rotate',
          ),
          if (_state == 'connected') IconButton(onPressed: () => setState(() => _showKeys = !_showKeys), icon: Icon(_showKeys ? Icons.keyboard_hide_outlined : Icons.keyboard_outlined), tooltip: 'Key bar'),
          if (_state == 'connected' || _state == 'opening' || _state == 'connecting')
            IconButton(onPressed: _end, icon: const Icon(Icons.power_settings_new, color: IwColors.offline), tooltip: 'End'),
        ],
      ),
      body: Column(children: [
        if (_state == 'connected' && s?.mode == 'browser' && step != null && step != 'ready')
          Container(
            width: double.infinity,
            color: step == 'manual' ? IwColors.degraded.withValues(alpha: 0.2) : Colors.black54,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                if (step != 'manual') const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2, color: IwColors.accent)),
                if (step != 'manual') const SizedBox(width: 8),
                Expanded(child: Text(progress?['message']?.toString() ?? '', style: TextStyle(fontSize: 12, color: step == 'manual' ? const Color(0xFFFDE68A) : Colors.white))),
              ]),
              if (step == 'manual' && _isShare) ...[
                const SizedBox(height: 6),
                if (_login == null)
                  OutlinedButton.icon(
                    onPressed: _loginBusy ? null : _getLogin,
                    style: OutlinedButton.styleFrom(foregroundColor: const Color(0xFFFDE68A), visualDensity: VisualDensity.compact),
                    icon: const Icon(Icons.key, size: 16),
                    label: const Text('Get a login for this server'),
                  )
                else
                  Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
                    const Text('Type into the login page on the screen:', style: TextStyle(fontSize: 12, color: Colors.white)),
                    for (final k in ['username', 'password'])
                      ActionChip(
                        avatar: const Icon(Icons.copy, size: 14),
                        label: Text('${k[0].toUpperCase()}${k.substring(1)}: ${_login![k]}', style: const TextStyle(fontFamily: 'monospace', fontSize: 12)),
                        onPressed: () {
                          Clipboard.setData(ClipboardData(text: _login![k].toString()));
                          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$k copied')));
                        },
                      ),
                    TextButton(onPressed: () => _rfb?.typeText(_login!['username'].toString()), child: const Text('Type username')),
                    TextButton(onPressed: () => _rfb?.typeText(_login!['password'].toString()), child: const Text('Type password')),
                  ]),
              ],
            ]),
          ),
        Expanded(
          child: Stack(fit: StackFit.expand, children: [
            if (_image != null)
              InteractiveViewer(
                transformationController: _transform,
                minScale: 1,
                maxScale: 5,
                child: GestureDetector(
                  key: _viewKey,
                  behavior: HitTestBehavior.opaque,
                  onTapUp: (d) => _click(d.localPosition, 1),
                  onLongPressStart: (d) => _click(d.localPosition, 4),
                  onDoubleTapDown: (d) {
                    _click(d.localPosition, 1);
                    _click(d.localPosition, 1);
                  },
                  child: CustomPaint(painter: _ScreenPainter(_image!)),
                ),
              ),
            if (_state == 'connected')
              // Invisible field: the phone keyboard types into the server
              Positioned(
                left: -1000,
                top: 0,
                width: 10,
                height: 10,
                child: TextField(
                  controller: _typing,
                  focusNode: _focus,
                  autocorrect: false,
                  enableSuggestions: false,
                  keyboardType: TextInputType.visiblePassword,
                  onChanged: _typed,
                  style: const TextStyle(color: Colors.transparent),
                  cursorColor: Colors.transparent,
                  decoration: const InputDecoration.collapsed(hintText: ''),
                ),
              ),
            if (_state != 'connected') _Overlay(state: _state, status: _status, error: _error, share: _shareInfo, onStart: _isShare ? _connectShare : _openStaff, canAct: canAct),
          ]),
        ),
        if (_state == 'connected' && _showKeys) _KeyBar(rfb: _rfb!, onKeyboard: () => _focus.hasFocus ? _focus.unfocus() : _focus.requestFocus(), onPaste: _paste, vnc: s?.mode == 'vnc'),
      ]),
    );
  }

  String statusLabelOf(String state) => switch (state) {
        'opening' => _status,
        'connecting' => 'Connecting…',
        'waiting' => 'Ready to start',
        'closed' => 'Closed',
        'error' => 'Not connected',
        _ => '',
      };
}

class _Overlay extends StatelessWidget {
  const _Overlay({required this.state, required this.status, required this.error, required this.share, required this.onStart, required this.canAct});
  final String state;
  final String status;
  final String? error;
  final Map<String, dynamic>? share;
  final VoidCallback onStart;
  final bool canAct;

  @override
  Widget build(BuildContext context) {
    final minutes = share?['minutes'];
    return Container(
      color: Colors.black87,
      padding: const EdgeInsets.all(24),
      child: Center(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          if (state == 'opening' || state == 'connecting') ...[
            const CircularProgressIndicator(color: IwColors.accent),
            const SizedBox(height: 16),
            Text(status, style: const TextStyle(color: Colors.white70)),
          ] else if (state == 'waiting') ...[
            const Icon(Icons.monitor_outlined, size: 44, color: IwColors.accent),
            const SizedBox(height: 12),
            const Text('Server console', style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w600)),
            const SizedBox(height: 6),
            Text(
              share?['status'] == 'PENDING' ? 'You get $minutes minutes of screen, keyboard and mouse. The time starts when you press Start.' : 'You can reconnect until your time is up.',
              textAlign: TextAlign.center,
              style: const TextStyle(color: Colors.white70),
            ),
            const SizedBox(height: 18),
            FilledButton(onPressed: onStart, child: Text(share?['status'] == 'PENDING' ? 'Start console ($minutes min)' : 'Connect')),
          ] else ...[
            Icon(state == 'error' ? Icons.error_outline : Icons.monitor_outlined, size: 44, color: state == 'error' ? IwColors.offline : IwColors.muted),
            const SizedBox(height: 12),
            Text(state == 'error' ? 'Could not open the console' : 'The console is closed', style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w600)),
            if (error != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(error!, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white70))),
            const SizedBox(height: 18),
            if (canAct) FilledButton(onPressed: onStart, child: Text(state == 'error' ? 'Try again' : 'Open again')),
          ],
        ]),
      ),
    );
  }
}

class _KeyBar extends StatelessWidget {
  const _KeyBar({required this.rfb, required this.onKeyboard, required this.onPaste, required this.vnc});
  final RfbClient rfb;
  final VoidCallback onKeyboard;
  final VoidCallback onPaste;
  final bool vnc;

  @override
  Widget build(BuildContext context) {
    Widget k(String label, VoidCallback onTap, {IconData? icon}) => Padding(
          padding: const EdgeInsets.only(right: 6),
          child: ActionChip(
            backgroundColor: IwColors.darkCard,
            side: const BorderSide(color: IwColors.darkBorder),
            labelStyle: const TextStyle(color: Colors.white, fontSize: 12),
            avatar: icon == null ? null : Icon(icon, size: 16, color: Colors.white),
            label: Text(label),
            onPressed: () {
              HapticFeedback.lightImpact();
              onTap();
            },
          ),
        );
    return Container(
      color: IwColors.darkBg,
      padding: const EdgeInsets.fromLTRB(8, 6, 8, 6),
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: 40,
          child: ListView(scrollDirection: Axis.horizontal, children: [
            k('Keyboard', onKeyboard, icon: Icons.keyboard_outlined),
            k('Esc', () => rfb.tapKey(Keysym.escape)),
            k('Tab', () => rfb.tapKey(Keysym.tab)),
            k('Enter', () => rfb.tapKey(Keysym.enter)),
            k('⌫', () => rfb.tapKey(Keysym.backspace)),
            k('↑', () => rfb.tapKey(Keysym.up)),
            k('↓', () => rfb.tapKey(Keysym.down)),
            k('←', () => rfb.tapKey(Keysym.left)),
            k('→', () => rfb.tapKey(Keysym.right)),
            k('Del', () => rfb.tapKey(Keysym.delete)),
            k('Ctrl+C', () {
              rfb.key(Keysym.controlL, true);
              rfb.tapKey(0x63);
              rfb.key(Keysym.controlL, false);
            }),
            k('Paste', onPaste, icon: Icons.content_paste),
            if (vnc) k('Ctrl+Alt+Del', rfb.ctrlAltDel, icon: Icons.restart_alt),
          ]),
        ),
      ),
    );
  }
}

class _ScreenPainter extends CustomPainter {
  _ScreenPainter(this.image);
  final ui.Image image;
  @override
  void paint(Canvas canvas, Size size) {
    final scale = (size.width / image.width).clamp(0.0, size.height / image.height);
    final w = image.width * scale, h = image.height * scale;
    final dst = Rect.fromLTWH((size.width - w) / 2, (size.height - h) / 2, w, h);
    canvas.drawImageRect(image, Rect.fromLTWH(0, 0, image.width.toDouble(), image.height.toDouble()), dst, Paint()..filterQuality = FilterQuality.medium);
  }

  @override
  bool shouldRepaint(_ScreenPainter old) => old.image != image;
}
