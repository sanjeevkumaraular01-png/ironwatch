import { Module } from '@nestjs/common';
import { AssetsService } from './assets.service';
import { AssetsController } from './assets.controller';
import { CredentialsService } from './credentials.service';
import { AuditModule } from '../audit/audit.module';
import { SitesModule } from '../sites/sites.module';

@Module({
  imports: [AuditModule, SitesModule],
  controllers: [AssetsController],
  providers: [AssetsService, CredentialsService],
  exports: [AssetsService, CredentialsService],
})
export class AssetsModule {}
