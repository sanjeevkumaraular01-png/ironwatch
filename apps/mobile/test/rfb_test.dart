import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:ironwatch/console/rfb.dart';

Uint8List u16(int v) => Uint8List.fromList([(v >> 8) & 255, v & 255]);
Uint8List u32(int v) => Uint8List.fromList([(v >> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255]);

/// Plays the server side of RFB 3.8 up to ServerInit for a 4×2 screen
RfbClient handshake({List<String>? states}) {
  final c = RfbClient(wsPath: '/kvm/ws?x', onState: (s, [r]) => states?.add(r == null ? s : '$s:$r'));
  c.feed(latin1.encode('RFB 003.008\n'));
  expect(latin1.decode(c.sent.last), 'RFB 003.008\n');
  c.feed([1, 1]); // one security type: None
  expect(c.sent.last, [1]);
  c.feed(u32(0)); // security OK
  expect(c.sent.last, [1]); // ClientInit shared
  final name = latin1.encode('console-1:0');
  c.feed([...u16(4), ...u16(2), ...List.filled(16, 0), ...u32(name.length), ...name]);
  return c;
}

void main() {
  test('handshake: version, None security, ServerInit → pixel format, encodings and a full update request', () {
    final states = <String>[];
    final c = handshake(states: states);
    expect(c.width, 4);
    expect(c.height, 2);
    expect(states, ['connected']);
    // after version, security choice and ClientInit: SetPixelFormat (0), SetEncodings (2), FramebufferUpdateRequest (3)
    final types = c.sent.skip(3).map((m) => m[0]).toList();
    expect(types, [0, 2, 3]);
    expect(c.sent[4][3], 5); // five encodings
    expect(c.sent[5][1], 0); // not incremental
  });

  test('a Raw rectangle lands as RGBA pixels and asks for the next update', () {
    final c = handshake();
    final pixel = [0x10, 0x20, 0x30, 0]; // little-endian b, g, r
    c.feed([0, 0, ...u16(1), ...u16(1), ...u16(0), ...u16(2), ...u16(1), ...u32(0), ...pixel, ...pixel]);
    expect(c.framesReceived, 1);
    // (1,0) → offset 4: r=0x30 g=0x20 b=0x10
    expect(c.pixels.sublist(4, 8), [0x30, 0x20, 0x10, 255]);
    expect(c.pixels.sublist(8, 12), [0x30, 0x20, 0x10, 255]);
    expect(c.pixels.sublist(0, 4), [0, 0, 0, 255]);
    expect(c.sent.last[0], 3);
    expect(c.sent.last[1], 1); // incremental from now on
  });

  test('a ZRLE rectangle on a continuous zlib stream, split over two network chunks', () {
    final c = handshake();
    final out = BytesBuilder();
    final enc = ZLibEncoder().startChunkedConversion(_Sink(out));
    enc.add([1, 1, 2, 3]); // solid tile
    final z1 = _flush(enc, out);
    final msg = [0, 0, ...u16(1), ...u16(0), ...u16(0), ...u16(4), ...u16(2), ...u32(16), ...u32(z1.length), ...z1];
    c.feed(msg.sublist(0, 7));
    expect(c.framesReceived, 0);
    c.feed(msg.sublist(7));
    expect(c.framesReceived, 1);
    expect(c.pixels.sublist(0, 4), [3, 2, 1, 255]);
  });

  test('pointer and key messages are RFB-shaped', () {
    final c = handshake();
    c.pointer(3, 1, buttons: 1);
    expect(c.sent.last, [5, 1, 0, 3, 0, 1]);
    c.key(Keysym.enter, true);
    expect(c.sent.last, [4, 1, 0, 0, 0, 0, 0xff, 0x0d]);
    c.typeText('a');
    expect(c.sent[c.sent.length - 2], [4, 1, 0, 0, 0, 0, 0, 0x61]);
    expect(c.sent.last, [4, 0, 0, 0, 0, 0, 0, 0x61]);
  });
}

class _Sink implements Sink<List<int>> {
  _Sink(this.out);
  final BytesBuilder out;
  @override
  void add(List<int> data) => out.add(data);
  @override
  void close() {}
}

/// zlib emits a tile only when flushed; the chunked encoder flushes on close, so one encoder per message is used
/// here and the client keeps the decoder state (the test checks that a split message still decodes).
List<int> _flush(ByteConversionSink enc, BytesBuilder out) {
  enc.close();
  return out.takeBytes();
}
