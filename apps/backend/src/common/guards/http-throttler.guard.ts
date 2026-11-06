import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * The rate limiter for every HTTP route: the organization-wide default (RATE_LIMIT_MAX per RATE_LIMIT_TTL seconds
 * per client IP) unless a route sets its own @Throttle. WebSocket gateways are left alone: their messages are not
 * HTTP requests and the limiter has no address to count them under.
 */
@Injectable()
export class HttpThrottlerGuard extends ThrottlerGuard {
  protected override async shouldSkip(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    return super.shouldSkip(context);
  }
}
