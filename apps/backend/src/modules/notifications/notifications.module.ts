import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { NotificationsService } from './notifications.service';
import { PushController } from './push.controller';
import { PushService } from './push.service';
import { FcmService } from './fcm.service';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';

@Module({
  imports: [HttpModule],
  controllers: [PushController, InboxController],
  providers: [NotificationsService, PushService, FcmService, InboxService],
  exports: [NotificationsService, PushService],
})
export class NotificationsModule {}
