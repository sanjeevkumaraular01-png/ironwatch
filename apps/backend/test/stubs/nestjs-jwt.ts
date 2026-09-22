// Unit-test stub: @nestjs/jwt is a CommonJS package that `require()`s the ESM-only @nestjs/common,
// which Jest cannot load. Specs always provide JwtService via a mock, so only the tokens are needed.
export class JwtService {
  sign(): string {
    throw new Error('JwtService stub: provide a mock in the testing module');
  }
  verify(): never {
    throw new Error('JwtService stub: provide a mock in the testing module');
  }
}

export class JwtModule {
  static register() {
    return { module: JwtModule };
  }
  static registerAsync() {
    return { module: JwtModule };
  }
}
