import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MulterModule } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import { FirmwareService } from './firmware.service';
import { FirmwareController } from './firmware.controller';
import { FirmwareProcessor } from './firmware.processor';
import { AssetsModule } from '../assets/assets.module';
import { RedfishModule } from '../redfish/redfish.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'firmware' }),
    MulterModule.register({
      storage: diskStorage({
        destination: join(process.cwd(), 'uploads', 'firmware'),
        filename: (_req, file, cb) => {
          const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
          cb(null, `${uniqueSuffix}${extname(file.originalname)}`);
        },
      }),
      limits: { fileSize: 512 * 1024 * 1024 }, // 512 MB
    }),
    AssetsModule,
    RedfishModule,
  ],
  controllers: [FirmwareController],
  providers: [FirmwareService, FirmwareProcessor],
  exports: [FirmwareService],
})
export class FirmwareModule {}
