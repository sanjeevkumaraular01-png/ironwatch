import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AccessService, RequestContextMiddleware } from './access.service';

/** Per-request access scope (customers, staff policies). The per-server guard is registered in AuthModule, after login. */
@Global()
@Module({
  providers: [AccessService],
  exports: [AccessService],
})
export class AccessModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestContextMiddleware).forRoutes('*');
  }
}
