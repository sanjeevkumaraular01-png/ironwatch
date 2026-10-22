import { Module } from '@nestjs/common';
import { SlaController } from './sla.controller';
import { SlaService } from './sla.service';

/** Monthly uptime / SLA reports for staff and the customer portal. */
@Module({
  controllers: [SlaController],
  providers: [SlaService],
})
export class SlaModule {}
