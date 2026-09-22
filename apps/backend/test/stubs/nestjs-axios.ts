// Unit-test stub for the CommonJS @nestjs/axios package (see nestjs-jwt.ts for why).
export class HttpService {
  get(): never {
    throw new Error('HttpService stub: provide a mock in the testing module');
  }
  post(): never {
    throw new Error('HttpService stub: provide a mock in the testing module');
  }
}

export class HttpModule {
  static register() {
    return { module: HttpModule };
  }
}
