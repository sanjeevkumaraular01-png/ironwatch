import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { OrgRole } from '@prisma/client';

const ROLE_HIERARCHY: Record<OrgRole, number> = {
  [OrgRole.VIEWER]: 1,
  [OrgRole.MEMBER]: 2,
  [OrgRole.ADMIN]: 3,
  [OrgRole.OWNER]: 4,
};

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<OrgRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const { user } = context.switchToHttp().getRequest<{
      user?: { id: string; isSuperAdmin: boolean; orgRole?: OrgRole };
    }>();

    if (!user) {
      throw new ForbiddenException('Access denied');
    }

    // Super admins bypass role checks
    if (user.isSuperAdmin) {
      return true;
    }

    const userOrgRole = user.orgRole;
    if (!userOrgRole) {
      throw new ForbiddenException('You do not have permission to access this resource');
    }

    const hasRole = requiredRoles.some(
      (role) => ROLE_HIERARCHY[userOrgRole] >= ROLE_HIERARCHY[role],
    );

    if (!hasRole) {
      throw new ForbiddenException(
        `Insufficient permissions. Required: ${requiredRoles.join(' or ')}`,
      );
    }

    return true;
  }
}
