// Unit-test stub for the CommonJS @nestjs/passport package (see nestjs-jwt.ts for why).
export function PassportStrategy(_strategy: unknown, _name?: string) {
  return class {
    constructor(..._args: unknown[]) {}
  };
}

export function AuthGuard(_type?: unknown) {
  return class {
    canActivate() {
      return true;
    }
    handleRequest<T>(_err: unknown, user: T): T {
      return user;
    }
  };
}

export class PassportModule {
  static register() {
    return { module: PassportModule };
  }
}
