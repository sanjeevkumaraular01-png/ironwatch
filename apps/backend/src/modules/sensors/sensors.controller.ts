import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { SensorsService, SensorKind } from './sensors.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';

class SensorQuery {
  @IsOptional() @IsIn(['temperature', 'fan', 'power', 'voltage']) kind?: SensorKind;
}

@ApiTags('Sensors')
@ApiBearerAuth('JWT-auth')
@Controller('sensors')
export class SensorsController {
  constructor(private readonly sensors: SensorsService) {}

  @Get()
  @ApiOperation({ summary: 'Latest temperature, fan, power and voltage readings of every server, problems first' })
  list(@OrganizationId() orgId: string, @Query() q: SensorQuery) {
    return this.sensors.list(orgId, q.kind);
  }
}
