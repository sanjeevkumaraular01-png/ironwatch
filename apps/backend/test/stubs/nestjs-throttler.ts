// Unit-test stub for the CommonJS @nestjs/throttler package (see nestjs-jwt.ts for why).
export function Throttle(_options?: unknown): MethodDecorator & ClassDecorator {
  return (() => undefined) as unknown as MethodDecorator & ClassDecorator;
}

export function SkipThrottle(_skip?: unknown): MethodDecorator & ClassDecorator {
  return (() => undefined) as unknown as MethodDecorator & ClassDecorator;
}

export class ThrottlerGuard {
  canActivate() {
    return true;
  }
}

export class ThrottlerModule {
  static forRoot() {
    return { module: ThrottlerModule };
  }
  static forRootAsync() {
    return { module: ThrottlerModule };
  }
}
