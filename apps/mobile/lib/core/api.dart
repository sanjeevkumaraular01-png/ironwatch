import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:dio/io.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'config.dart';

/// What the API said when it refused: the message of its JSON envelope, or a plain network reason.
class ApiException implements Exception {
  ApiException(this.message, {this.status});
  final String message;
  final int? status;
  @override
  String toString() => message;
}

/// Access/refresh tokens and the chosen organization, in the phone's encrypted key store.
class TokenStore {
  TokenStore() : _storage = const FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true));
  final FlutterSecureStorage _storage;
  String? accessToken;
  String? refreshToken;
  String? orgId;

  Future<void> load() async {
    accessToken = await _storage.read(key: 'access_token');
    refreshToken = await _storage.read(key: 'refresh_token');
    orgId = await _storage.read(key: 'org_id');
  }

  Future<void> save({String? access, String? refresh, String? org}) async {
    if (access != null) {
      accessToken = access;
      await _storage.write(key: 'access_token', value: access);
    }
    if (refresh != null) {
      refreshToken = refresh;
      await _storage.write(key: 'refresh_token', value: refresh);
    }
    if (org != null) {
      orgId = org;
      await _storage.write(key: 'org_id', value: org);
    }
  }

  Future<void> clear() async {
    accessToken = refreshToken = orgId = null;
    await _storage.deleteAll();
  }
}

/// IronWatch's API: Bearer token and organization on every call, a quiet token refresh on 401 (one at a time,
/// waiting calls retried), the JSON envelope unwrapped, and only IronWatch's own certificate trusted.
class ApiClient {
  ApiClient(this.tokens) {
    dio = Dio(BaseOptions(
      baseUrl: AppConfig.apiUrl,
      connectTimeout: const Duration(seconds: 20),
      receiveTimeout: const Duration(seconds: 60),
      headers: {'Accept': 'application/json', if (!kIsWeb) 'User-Agent': AppConfig.userAgent},
      // Status codes are judged by the interceptor below, not thrown half-way
      validateStatus: (_) => true,
    ));
    if (!kIsWeb) _pinCertificate();
    dio.interceptors.add(InterceptorsWrapper(onRequest: _onRequest, onResponse: _onResponse));
  }

  final TokenStore tokens;
  late final Dio dio;
  Future<bool>? _refreshing;

  /// Called when a refresh fails for good: the session is over.
  void Function()? onSessionLost;

  void _pinCertificate() {
    final pinned = AppConfig.certSha256.replaceAll(':', '').toLowerCase();
    (dio.httpClientAdapter as IOHttpClientAdapter).createHttpClient = () {
      final client = HttpClient();
      client.badCertificateCallback = (cert, host, port) {
        if (pinned.isEmpty) return false;
        return sha256.convert(cert.der).toString() == pinned;
      };
      return client;
    };
  }

  void _onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    final token = tokens.accessToken;
    if (token != null && options.extra['noAuth'] != true) options.headers['Authorization'] = 'Bearer $token';
    final org = tokens.orgId;
    if (org != null) options.headers['X-Organization-Id'] = org;
    handler.next(options);
  }

  Future<void> _onResponse(Response response, ResponseInterceptorHandler handler) async {
    final status = response.statusCode ?? 0;
    final path = response.requestOptions.path;
    final isAuthCall = path.startsWith('/auth/login') || path.startsWith('/auth/refresh') || path.startsWith('/auth/sso') || path.startsWith('/auth/ldap/login');
    if (status == 401 && !isAuthCall && response.requestOptions.extra['retried'] != true) {
      final ok = await _refreshTokens();
      if (ok) {
        final retry = response.requestOptions..extra['retried'] = true;
        try {
          return handler.resolve(await dio.fetch(retry));
        } on DioException catch (e) {
          return handler.reject(e);
        }
      }
    }
    if (status >= 200 && status < 300) return handler.next(response);
    handler.reject(DioException(requestOptions: response.requestOptions, response: response, type: DioExceptionType.badResponse));
  }

  /// One refresh at a time; callers that hit 401 together all wait for the same one.
  Future<bool> _refreshTokens() {
    return _refreshing ??= () async {
      try {
        final refresh = tokens.refreshToken;
        if (refresh == null) return false;
        final res = await dio.post('/auth/refresh', data: {'refreshToken': refresh}, options: Options(extra: {'noAuth': true}));
        final data = _envelope(res);
        final access = data?['accessToken'] as String?;
        if (access == null) throw ApiException('Refresh did not return an access token');
        await tokens.save(access: access, refresh: data?['refreshToken'] as String?);
        return true;
      } catch (_) {
        await tokens.clear();
        onSessionLost?.call();
        return false;
      } finally {
        _refreshing = null;
      }
    }();
  }

  Map<String, dynamic>? _envelope(Response res) {
    final body = res.data;
    if (body is Map<String, dynamic>) {
      final data = body['data'];
      if (data is Map<String, dynamic>) return data;
      if (data == null && body.containsKey('success')) return null;
      return body;
    }
    return null;
  }

  /// The "data" part of the envelope, whatever shape it has.
  dynamic unwrap(Response res) {
    final body = res.data;
    if (body is Map<String, dynamic> && body.containsKey('data')) return body['data'];
    return body;
  }

  static ApiException describe(Object error) {
    if (error is ApiException) return error;
    if (error is DioException) {
      final res = error.response;
      if (res != null) {
        final body = res.data;
        String? message;
        if (body is Map<String, dynamic>) {
          final m = body['message'];
          message = m is List ? m.join(', ') : m?.toString();
        }
        return ApiException(message ?? 'Request failed (${res.statusCode})', status: res.statusCode);
      }
      switch (error.type) {
        case DioExceptionType.connectionTimeout:
        case DioExceptionType.receiveTimeout:
        case DioExceptionType.sendTimeout:
          return ApiException('IronWatch did not answer in time. Check the connection and try again.');
        case DioExceptionType.badCertificate:
          return ApiException("The server's certificate is not the one this app trusts.");
        default:
          return ApiException('Cannot reach IronWatch. Check the internet connection.');
      }
    }
    return ApiException(error.toString());
  }

  Future<dynamic> get(String path, {Map<String, dynamic>? query}) async => unwrap(await dio.get(path, queryParameters: query));
  Future<dynamic> post(String path, {Object? data}) async => unwrap(await dio.post(path, data: data));
  Future<dynamic> patch(String path, {Object? data}) async => unwrap(await dio.patch(path, data: data));
  Future<dynamic> delete(String path) async => unwrap(await dio.delete(path));
}
