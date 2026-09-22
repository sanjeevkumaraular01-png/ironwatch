import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export const OrganizationId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const request = ctx.switchToHttp().getRequest<{
      headers: { 'x-organization-id'?: string };
      user?: { orgId?: string };
    }>();
    return request.headers['x-organization-id'] || request.user?.orgId;
  },
);
