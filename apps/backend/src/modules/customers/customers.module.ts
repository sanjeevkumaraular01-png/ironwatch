import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { AuditModule } from '../audit/audit.module';
import { ConsoleShareModule } from '../console-share/console-share.module';
import { AccessPoliciesController, CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';

/** Hosting customers, their servers and portal logins; access limits for staff. */
@Module({
  imports: [UsersModule, AuditModule, ConsoleShareModule],
  controllers: [CustomersController, AccessPoliciesController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
