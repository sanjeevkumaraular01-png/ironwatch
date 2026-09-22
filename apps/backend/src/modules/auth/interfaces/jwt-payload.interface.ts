import { OrgRole } from '@prisma/client';

export interface JwtPayload {
  sub: string;
  email: string;
  username: string;
  isSuperAdmin: boolean;
  orgId?: string;
  orgRole?: OrgRole;
  mfaVerified?: boolean;
  sessionId?: string;
  iat?: number;
  exp?: number;
}
