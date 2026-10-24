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
  /** The organization requires 2-step sign-in for this owner/admin, who has not set it up yet */
  mfaSetupRequired?: boolean;
  iat?: number;
  exp?: number;
}
