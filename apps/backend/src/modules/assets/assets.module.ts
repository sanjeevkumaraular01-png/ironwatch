import { Module } from '@nestjs/common';
import { AssetsService } from './assets.service';
import { AssetsController } from './assets.controller';
import { AssetImportController } from './import/asset-import.controller';
import { AssetImportService } from './import/asset-import.service';
import { CredentialsService } from './credentials.service';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [AuditModule],
  controllers: [AssetsController, AssetImportController],
  providers: [AssetsService, CredentialsService, AssetImportService],
  exports: [AssetsService, CredentialsService],
})
export class AssetsModule {}
