import { Global, Module } from '@nestjs/common';
import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';
import { AgentTunnelService } from './agent-tunnel.service';

// Global: Redfish, KVM and monitoring all ask the tunnel how to reach a BMC
@Global()
@Module({
  controllers: [AgentsController],
  providers: [AgentsService, AgentTunnelService],
  exports: [AgentTunnelService],
})
export class AgentsModule {}
