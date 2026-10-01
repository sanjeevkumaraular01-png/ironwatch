import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/**
 * The organization a request acts on. For authenticated requests this is the organization the
 * JWT strategy validated (the X-Organization-Id header is honoured there only for members), so
 * the raw header is used only on public routes, which have no user.
 */
export const OrganizationId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const request = ctx.switchToHttp().getRequest<{
      headers: { 'x-organization-id'?: string };
      user?: { orgId?: string };
    }>();
    if (request.user) return request.user.orgId;
    return request.headers['x-organization-id'];
  },
);
