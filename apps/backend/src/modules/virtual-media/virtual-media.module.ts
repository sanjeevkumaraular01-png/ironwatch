import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import { VirtualMediaService } from './virtual-media.service';
import { VirtualMediaController } from './virtual-media.controller';
import { AssetsModule } from '../assets/assets.module';
import { RedfishModule } from '../redfish/redfish.module';

@Module({
  imports: [
    MulterModule.register({
      storage: diskStorage({
        destination: join(process.cwd(), 'uploads', 'virtual-media'),
        filename: (_req, file, cb) => {
          const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
          cb(null, `${uniqueSuffix}${extname(file.originalname)}`);
        },
      }),
      limits: { fileSize: 8 * 1024 * 1024 * 1024 }, // 8 GB
      fileFilter: (_req, file, cb) => {
        const allowed = ['.iso', '.img', '.vmdk'];
        const ext = extname(file.originalname).toLowerCase();
        cb(null, allowed.includes(ext));
      },
    }),
    AssetsModule,
    RedfishModule,
  ],
  controllers: [VirtualMediaController],
  providers: [VirtualMediaService],
  exports: [VirtualMediaService],
})
export class VirtualMediaModule {}
