import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart' as crypto;
import 'package:flutter/foundation.dart';
import 'package:web_socket_channel/io.dart';

import '../core/config.dart';

/// A VNC (RFB 3.8) client over IronWatch's console WebSocket, enough for a server's screen on a phone:
/// 32-bit true colour, ZRLE (compressed) with Raw and CopyRect, DesktopSize changes, pointer and keyboard,
/// clipboard text. The server side (IronWatch) answers any VNC password itself, so only "None" security is needed.
class RfbClient {
  RfbClient({required this.wsPath, this.onFrame, this.onState, this.onDesktopName});

  final String wsPath;
  final void Function()? onFrame;
  final void Function(String state, [String? reason])? onState;
  final void Function(String name)? onDesktopName;

  IOWebSocketChannel? _ws;
  StreamSubscription? _sub;
  Uint8List _buf = Uint8List(0);
  int _pos = 0;
  bool _handshaking = true;
  bool _closed = false;

  int width = 0;
  int height = 0;
  /// RGBA, row-major
  Uint8List pixels = Uint8List(0);
  int framesReceived = 0;
  int bytesReceived = 0;

  // ZRLE keeps one zlib stream for the whole session
  ByteConversionSink? _zlibIn;
  final BytesBuilder _zlibOut = BytesBuilder(copy: false);
  int _buttons = 0;

  /// Connects, performs the handshake and starts asking for screen updates.
  Future<void> connect() async {
    final base = AppConfig.apiUrl.replaceFirst(RegExp(r'/api/v1/?$'), '').replaceFirst(RegExp(r'^http'), 'ws');
    final uri = Uri.parse('$base$wsPath');
    final client = HttpClient();
    final pinned = AppConfig.certSha256.replaceAll(':', '').toLowerCase();
    client.badCertificateCallback = (cert, host, port) => pinned.isNotEmpty && crypto.sha256.convert(cert.der).toString() == pinned;
    final socket = await WebSocket.connect(uri.toString(), customClient: client).timeout(const Duration(seconds: 20));
    socket.pingInterval = const Duration(seconds: 20);
    _ws = IOWebSocketChannel(socket);
    onState?.call('connecting');
    _sub = _ws!.stream.listen(_onData, onDone: () => _end('closed', _closeReason(socket.closeCode, socket.closeReason)), onError: (e) => _end('error', e.toString()));
  }

  String _closeReason(int? code, String? reason) {
    switch (code) {
      case 4000:
        return 'The console time is up';
      case 4001:
        return reason?.isNotEmpty == true ? reason! : 'The console was ended';
      case 4401:
        return 'The session is not valid any more';
      default:
        return reason?.isNotEmpty == true ? reason! : 'The connection closed';
    }
  }

  void _end(String state, String? reason) {
    if (_closed) return;
    _closed = true;
    onState?.call(state, reason);
  }

  void close() {
    _closed = true;
    _sub?.cancel();
    _ws?.sink.close();
    _zlibIn?.close();
  }

  /// What the client sent (tests look at it; the real socket gets the same bytes)
  @visibleForTesting
  final List<Uint8List> sent = [];

  void _send(List<int> bytes) {
    if (_closed) return;
    final b = Uint8List.fromList(bytes);
    if (_ws == null) sent.add(b);
    _ws?.sink.add(b);
  }

  /// Bytes as they would arrive from the server (tests drive the protocol without a socket)
  @visibleForTesting
  void feed(List<int> data) => _onData(data);

  // ── Input ────────────────────────────────────────────────────────────────

  void pointer(int x, int y, {int buttons = -1}) {
    if (buttons >= 0) _buttons = buttons;
    final b = ByteData(6)..setUint8(0, 5)..setUint8(1, _buttons)..setUint16(2, x.clamp(0, width > 0 ? width - 1 : 0))..setUint16(4, y.clamp(0, height > 0 ? height - 1 : 0));
    _send(b.buffer.asUint8List());
  }

  void key(int keysym, bool down) {
    final b = ByteData(8)..setUint8(0, 4)..setUint8(1, down ? 1 : 0)..setUint32(4, keysym);
    _send(b.buffer.asUint8List());
  }

  void tapKey(int keysym) {
    key(keysym, true);
    key(keysym, false);
  }

  /// Types text as key presses (what the phone keyboard produced)
  void typeText(String text) {
    for (final r in text.runes) {
      final sym = r == 10 ? 0xff0d : r < 0x100 ? r : 0x01000000 | r;
      tapKey(sym);
    }
  }

  void ctrlAltDel() {
    key(0xffe3, true); // Control_L
    key(0xffe9, true); // Alt_L
    key(0xffff, true); // Delete
    key(0xffff, false);
    key(0xffe9, false);
    key(0xffe3, false);
  }

  void clipboard(String text) {
    final latin = latin1.encode(text.replaceAll(RegExp(r'[^\x00-\xff]'), '?'));
    final b = BytesBuilder()..add([6, 0, 0, 0])..add((ByteData(4)..setUint32(0, latin.length)).buffer.asUint8List())..add(latin);
    _send(b.toBytes());
  }

  void requestUpdate({bool incremental = true}) {
    if (width == 0) return;
    final b = ByteData(10)..setUint8(0, 3)..setUint8(1, incremental ? 1 : 0)..setUint16(2, 0)..setUint16(4, 0)..setUint16(6, width)..setUint16(8, height);
    _send(b.buffer.asUint8List());
  }

  // ── Protocol ─────────────────────────────────────────────────────────────

  void _onData(dynamic data) {
    if (data is! List<int>) return;
    bytesReceived += data.length;
    // Append and process as far as complete messages go
    if (_pos > 0 && _pos == _buf.length) {
      _buf = Uint8List(0);
      _pos = 0;
    }
    if (_buf.isEmpty) {
      _buf = data is Uint8List ? data : Uint8List.fromList(data);
    } else {
      final nb = Uint8List(_buf.length - _pos + data.length);
      nb.setRange(0, _buf.length - _pos, _buf, _pos);
      nb.setRange(_buf.length - _pos, nb.length, data);
      _buf = nb;
      _pos = 0;
    }
    try {
      _process();
    } catch (e, st) {
      debugPrint('RFB: $e\n$st');
      close();
      _end('error', 'The console stream could not be read: $e');
    }
  }

  int get _avail => _buf.length - _pos;
  int _u16() {
    final v = (_buf[_pos] << 8) | _buf[_pos + 1];
    _pos += 2;
    return v;
  }

  int _u32() {
    final v = (_buf[_pos] << 24) | (_buf[_pos + 1] << 16) | (_buf[_pos + 2] << 8) | _buf[_pos + 3];
    _pos += 4;
    return v;
  }

  void _process() {
    while (!_closed) {
      final start = _pos;
      if (_handshaking) {
        if (!_handshake()) {
          _pos = start;
          return;
        }
        continue;
      }
      if (_avail < 1) return;
      final type = _buf[_pos];
      bool done;
      switch (type) {
        case 0:
          done = _framebufferUpdate();
          break;
        case 1:
          done = _colourMap();
          break;
        case 2:
          _pos += 1; // bell
          done = true;
          break;
        case 3:
          done = _serverCut();
          break;
        default:
          throw StateError('unknown server message $type');
      }
      if (!done) {
        _pos = start;
        return;
      }
    }
  }

  int _stage = 0;
  bool _handshake() {
    switch (_stage) {
      case 0: // version
        if (_avail < 12) return false;
        final v = latin1.decode(_buf.sublist(_pos, _pos + 12));
        _pos += 12;
        if (!v.startsWith('RFB ')) throw StateError('not a VNC server');
        _send(latin1.encode('RFB 003.008\n'));
        _stage = 1;
        return true;
      case 1: // security types
        if (_avail < 1) return false;
        final n = _buf[_pos];
        if (n == 0) {
          _pos += 1;
          if (_avail < 4) {
            _pos -= 1;
            return false;
          }
          final len = _u32();
          if (_avail < len) return false;
          throw StateError(latin1.decode(_buf.sublist(_pos, _pos + len)));
        }
        if (_avail < 1 + n) return false;
        _pos += 1;
        final types = _buf.sublist(_pos, _pos + n);
        _pos += n;
        if (types.contains(1)) {
          _send([1]);
        } else if (types.contains(2)) {
          throw StateError("This console wants a VNC password that IronWatch has not saved (Credentials → VNC)");
        } else {
          throw StateError('no supported security type (${types.join(',')})');
        }
        _stage = 2;
        return true;
      case 2: // security result
        if (_avail < 4) return false;
        final r = _u32();
        if (r != 0) {
          if (_avail < 4) return false;
          final len = _u32();
          if (_avail < len) return false;
          throw StateError('The BMC refused the console: ${latin1.decode(_buf.sublist(_pos, _pos + len))}');
        }
        _send([1]); // ClientInit: shared
        _stage = 3;
        return true;
      case 3: // ServerInit
        if (_avail < 24) return false;
        width = _u16();
        height = _u16();
        _pos += 16; // the server's pixel format: replaced by ours below
        final nameLen = _u32();
        if (_avail < nameLen) return false;
        final name = latin1.decode(_buf.sublist(_pos, _pos + nameLen));
        _pos += nameLen;
        onDesktopName?.call(name);
        _resize(width, height);
        _setPixelFormat();
        _setEncodings();
        _handshaking = false;
        onState?.call('connected');
        requestUpdate(incremental: false);
        return true;
    }
    return false;
  }

  void _resize(int w, int h) {
    width = w;
    height = h;
    pixels = Uint8List(w * h * 4);
    for (var i = 3; i < pixels.length; i += 4) {
      pixels[i] = 255;
    }
  }

  /// 32 bpp, depth 24, little-endian, red at bit 16, green 8, blue 0: ZRLE then sends 3-byte pixels (b, g, r).
  void _setPixelFormat() {
    final b = ByteData(20)
      ..setUint8(0, 0)
      ..setUint8(4, 32)
      ..setUint8(5, 24)
      ..setUint8(6, 0)
      ..setUint8(7, 1)
      ..setUint16(8, 255)
      ..setUint16(10, 255)
      ..setUint16(12, 255)
      ..setUint8(14, 16)
      ..setUint8(15, 8)
      ..setUint8(16, 0);
    _send(b.buffer.asUint8List());
  }

  void _setEncodings() {
    const encs = [16, 1, 0, -223, -224]; // ZRLE, CopyRect, Raw, DesktopSize, LastRect
    final b = ByteData(4 + 4 * encs.length)..setUint8(0, 2)..setUint16(2, encs.length);
    for (var i = 0; i < encs.length; i++) {
      b.setInt32(4 + 4 * i, encs[i]);
    }
    _send(b.buffer.asUint8List());
  }

  bool _colourMap() {
    if (_avail < 6) return false;
    final n = (_buf[_pos + 4] << 8) | _buf[_pos + 5];
    if (_avail < 6 + n * 6) return false;
    _pos += 6 + n * 6;
    return true;
  }

  bool _serverCut() {
    if (_avail < 8) return false;
    final len = (_buf[_pos + 4] << 24) | (_buf[_pos + 5] << 16) | (_buf[_pos + 6] << 8) | _buf[_pos + 7];
    if (_avail < 8 + len) return false;
    _pos += 8 + len;
    return true;
  }

  // A framebuffer update is parsed rectangle by rectangle; a partial one rewinds to the message start.
  bool _framebufferUpdate() {
    if (_avail < 4) return false;
    final save = _pos;
    _pos += 2;
    final nRects = _u16();
    for (var i = 0; i < nRects; i++) {
      if (_avail < 12) {
        _pos = save;
        return false;
      }
      final x = _u16(), y = _u16(), w = _u16(), h = _u16();
      final enc = _u32().toSigned(32);
      bool ok;
      switch (enc) {
        case 0:
          ok = _raw(x, y, w, h);
          break;
        case 1:
          ok = _copyRect(x, y, w, h);
          break;
        case 16:
          ok = _zrle(x, y, w, h);
          break;
        case -223:
          _resize(w, h);
          ok = true;
          break;
        case -224:
          i = nRects; // LastRect
          ok = true;
          break;
        default:
          throw StateError('encoding $enc not supported');
      }
      if (!ok) {
        _pos = save;
        return false;
      }
    }
    framesReceived++;
    onFrame?.call();
    requestUpdate();
    return true;
  }

  bool _raw(int x, int y, int w, int h) {
    final need = w * h * 4;
    if (_avail < need) return false;
    for (var row = 0; row < h; row++) {
      var src = _pos + row * w * 4;
      var dst = ((y + row) * width + x) * 4;
      for (var col = 0; col < w; col++) {
        pixels[dst] = _buf[src + 2];
        pixels[dst + 1] = _buf[src + 1];
        pixels[dst + 2] = _buf[src];
        dst += 4;
        src += 4;
      }
    }
    _pos += need;
    return true;
  }

  bool _copyRect(int x, int y, int w, int h) {
    if (_avail < 4) return false;
    final sx = _u16(), sy = _u16();
    final rowBytes = w * 4;
    final tmp = Uint8List(rowBytes * h);
    for (var row = 0; row < h; row++) {
      tmp.setRange(row * rowBytes, (row + 1) * rowBytes, pixels, ((sy + row) * width + sx) * 4);
    }
    for (var row = 0; row < h; row++) {
      pixels.setRange(((y + row) * width + x) * 4, ((y + row) * width + x) * 4 + rowBytes, tmp, row * rowBytes);
    }
    return true;
  }

  bool _zrle(int x, int y, int w, int h) {
    if (_avail < 4) return false;
    final len = _u32();
    if (_avail < len) {
      _pos -= 4;
      return false;
    }
    _zlibIn ??= ZLibDecoder().startChunkedConversion(_ZlibSink(_zlibOut));
    _zlibIn!.add(_buf.sublist(_pos, _pos + len));
    _pos += len;
    final data = _zlibOut.takeBytes();
    _decodeZrleTiles(data, x, y, w, h);
    return true;
  }

  void _decodeZrleTiles(Uint8List d, int rx, int ry, int rw, int rh) {
    var p = 0;
    int cpixel() {
      final v = d[p] | (d[p + 1] << 8) | (d[p + 2] << 16); // b, g, r
      p += 3;
      return v;
    }

    void put(int px, int py, int bgr) {
      final o = (py * width + px) * 4;
      pixels[o] = (bgr >> 16) & 255;
      pixels[o + 1] = (bgr >> 8) & 255;
      pixels[o + 2] = bgr & 255;
    }

    for (var ty = ry; ty < ry + rh; ty += 64) {
      final th = (ry + rh - ty).clamp(0, 64);
      for (var tx = rx; tx < rx + rw; tx += 64) {
        final tw = (rx + rw - tx).clamp(0, 64);
        final sub = d[p++];
        if (sub == 0) {
          for (var j = 0; j < th; j++) {
            for (var i = 0; i < tw; i++) {
              put(tx + i, ty + j, cpixel());
            }
          }
        } else if (sub == 1) {
          final c = cpixel();
          for (var j = 0; j < th; j++) {
            for (var i = 0; i < tw; i++) {
              put(tx + i, ty + j, c);
            }
          }
        } else if (sub <= 16) {
          final palette = List<int>.generate(sub, (_) => cpixel());
          final bits = sub == 2 ? 1 : sub <= 4 ? 2 : 4;
          for (var j = 0; j < th; j++) {
            var byte = 0, nbits = 0;
            for (var i = 0; i < tw; i++) {
              if (nbits == 0) {
                byte = d[p++];
                nbits = 8;
              }
              nbits -= bits;
              put(tx + i, ty + j, palette[(byte >> nbits) & ((1 << bits) - 1)]);
            }
          }
        } else if (sub == 128) {
          var i = 0;
          final n = tw * th;
          while (i < n) {
            final c = cpixel();
            var run = 1;
            int b;
            do {
              b = d[p++];
              run += b;
            } while (b == 255);
            for (var k = 0; k < run && i < n; k++, i++) {
              put(tx + i % tw, ty + i ~/ tw, c);
            }
          }
        } else if (sub >= 130) {
          final palette = List<int>.generate(sub - 128, (_) => cpixel());
          var i = 0;
          final n = tw * th;
          while (i < n) {
            final idx = d[p++];
            var run = 1;
            if (idx & 128 != 0) {
              int b;
              do {
                b = d[p++];
                run += b;
              } while (b == 255);
            }
            final c = palette[idx & 127];
            for (var k = 0; k < run && i < n; k++, i++) {
              put(tx + i % tw, ty + i ~/ tw, c);
            }
          }
        } else {
          throw StateError('ZRLE subencoding $sub');
        }
      }
    }
  }
}

class _ZlibSink implements Sink<List<int>> {
  _ZlibSink(this.out);
  final BytesBuilder out;
  @override
  void add(List<int> data) => out.add(data);
  @override
  void close() {}
}

/// X11 keysyms for the keys the toolbar offers
class Keysym {
  static const escape = 0xff1b;
  static const tab = 0xff09;
  static const enter = 0xff0d;
  static const backspace = 0xff08;
  static const delete = 0xffff;
  static const up = 0xff52;
  static const down = 0xff54;
  static const left = 0xff51;
  static const right = 0xff53;
  static const controlL = 0xffe3;
  static const altL = 0xffe9;
  static const shiftL = 0xffe1;
  static const f1 = 0xffbe;
  static const home = 0xff50;
  static const end = 0xff57;
  static const pageUp = 0xff55;
  static const pageDown = 0xff56;
}
