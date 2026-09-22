export enum OrgRole {
  OWNER = 'OWNER',
  ADMIN = 'ADMIN',
  MEMBER = 'MEMBER',
  VIEWER = 'VIEWER',
}

export enum AuthProvider {
  LOCAL = 'LOCAL',
  LDAP = 'LDAP',
  AD = 'AD',
  SAML = 'SAML',
  OAUTH2 = 'OAUTH2',
}

export interface User {
  id: string;
  email: string;
  username: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  isActive: boolean;
  isSuperAdmin: boolean;
  mfaEnabled: boolean;
  authProvider: AuthProvider;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logoUrl: string | null;
  isActive: boolean;
  plan: string;
}

export interface OrganizationMember {
  id: string;
  organizationId: string;
  userId: string;
  role: OrgRole;
  user: Pick<User, 'id' | 'email' | 'username' | 'firstName' | 'lastName' | 'avatarUrl'>;
}

export interface LoginRequest {
  login: string;
  password: string;
  mfaCode?: string;
  organizationId?: string;
}

export interface AuthResponse {
  user: User;
  tokens: {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  };
  requiresMfa: boolean;
  organizations: Array<{
    id: string;
    name: string;
    slug: string;
    role: OrgRole;
  }>;
}
