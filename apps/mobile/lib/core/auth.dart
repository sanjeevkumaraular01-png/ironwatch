import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';

final tokenStoreProvider = Provider<TokenStore>((ref) => TokenStore());

final apiProvider = Provider<ApiClient>((ref) {
  final api = ApiClient(ref.watch(tokenStoreProvider));
  api.onSessionLost = () => ref.read(authProvider.notifier).sessionLost();
  return api;
});

class Organization {
  Organization({required this.id, required this.name, required this.role});
  final String id;
  final String name;
  final String role;
  factory Organization.fromJson(Map<String, dynamic> j) => Organization(id: j['id'] as String, name: (j['name'] ?? '') as String, role: (j['role'] ?? 'MEMBER') as String);
  Map<String, dynamic> toJson() => {'id': id, 'name': name, 'role': role};
}

class User {
  User({required this.id, required this.email, required this.name, this.isSuperAdmin = false});
  final String id;
  final String email;
  final String name;
  final bool isSuperAdmin;
  factory User.fromJson(Map<String, dynamic> j) {
    final first = (j['firstName'] ?? '') as String;
    final last = (j['lastName'] ?? '') as String;
    final full = '$first $last'.trim();
    return User(id: j['id'] as String, email: (j['email'] ?? '') as String, name: full.isEmpty ? (j['username'] ?? j['email'] ?? '') as String : full, isSuperAdmin: j['isSuperAdmin'] == true);
  }
  Map<String, dynamic> toJson() => {'id': id, 'email': email, 'firstName': name, 'lastName': '', 'isSuperAdmin': isSuperAdmin};
}

enum AuthStatus { unknown, signedOut, signedIn }

@immutable
class AuthState {
  const AuthState({this.status = AuthStatus.unknown, this.user, this.organizations = const [], this.currentOrgId});
  final AuthStatus status;
  final User? user;
  final List<Organization> organizations;
  final String? currentOrgId;

  Organization? get currentOrg => organizations.where((o) => o.id == currentOrgId).firstOrNull ?? organizations.firstOrNull;

  /// Customer portal people see only their own servers (role CUSTOMER)
  bool get isCustomer => currentOrg?.role == 'CUSTOMER';

  AuthState copyWith({AuthStatus? status, User? user, List<Organization>? organizations, String? currentOrgId}) =>
      AuthState(status: status ?? this.status, user: user ?? this.user, organizations: organizations ?? this.organizations, currentOrgId: currentOrgId ?? this.currentOrgId);
}

/// Sign-in with password (+ one-time code when 2-step is on), the session kept across app starts, sign-out.
class AuthNotifier extends Notifier<AuthState> {
  /// Run before a sign-out while the session is still valid (push hands its token back)
  static final beforeSignOut = <Future<void> Function()>[];

  @override
  AuthState build() => const AuthState();

  ApiClient get _api => ref.read(apiProvider);
  TokenStore get _tokens => ref.read(tokenStoreProvider);

  /// On app start: a saved session is picked up again (the refresh token lasts 30 days).
  Future<void> restore() async {
    await _tokens.load();
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString('session');
    if (_tokens.refreshToken == null || saved == null) {
      state = const AuthState(status: AuthStatus.signedOut);
      return;
    }
    try {
      final j = jsonDecode(saved) as Map<String, dynamic>;
      final user = User.fromJson(j['user'] as Map<String, dynamic>);
      final orgs = (j['organizations'] as List).cast<Map<String, dynamic>>().map(Organization.fromJson).toList();
      state = AuthState(status: AuthStatus.signedIn, user: user, organizations: orgs, currentOrgId: _tokens.orgId ?? orgs.firstOrNull?.id);
      // Confirm the session is still good; a dead one signs out through onSessionLost
      await _api.get('/auth/me');
    } catch (e) {
      if (ApiClient.describe(e).status == 401) await sessionLost();
      // Offline: keep the saved session; calls fail with a readable reason until the network is back
    }
  }

  /// Returns true when signed in, false when the server wants the 2-step code (call again with it).
  Future<bool> login(String login, String password, {String? mfaCode}) async {
    final res = await _api.dio.post('/auth/login', data: {'login': login, 'password': password, if (mfaCode != null && mfaCode.isNotEmpty) 'mfaCode': mfaCode}, options: Options(extra: {'noAuth': true}));
    final data = _api.unwrap(res) as Map<String, dynamic>;
    if (data['requiresMfa'] == true) return false;
    final tokens = data['tokens'] as Map<String, dynamic>;
    final orgs = ((data['organizations'] ?? []) as List).cast<Map<String, dynamic>>().map(Organization.fromJson).toList();
    final user = User.fromJson(data['user'] as Map<String, dynamic>);
    await _tokens.save(access: tokens['accessToken'] as String, refresh: tokens['refreshToken'] as String, org: orgs.firstOrNull?.id);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('session', jsonEncode({'user': user.toJson(), 'organizations': orgs.map((o) => o.toJson()).toList()}));
    state = AuthState(status: AuthStatus.signedIn, user: user, organizations: orgs, currentOrgId: orgs.firstOrNull?.id);
    return true;
  }

  Future<void> switchOrganization(String orgId) async {
    await _tokens.save(org: orgId);
    state = state.copyWith(currentOrgId: orgId);
  }

  Future<void> logout() async {
    for (final hook in List.of(beforeSignOut)) {
      try {
        await hook().timeout(const Duration(seconds: 5));
      } catch (_) {}
    }
    try {
      await _api.dio.post('/auth/logout', data: {'refreshToken': _tokens.refreshToken});
    } catch (_) {}
    await sessionLost();
  }

  Future<void> sessionLost() async {
    await _tokens.clear();
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('session');
    state = const AuthState(status: AuthStatus.signedOut);
  }
}

final authProvider = NotifierProvider<AuthNotifier, AuthState>(AuthNotifier.new);
