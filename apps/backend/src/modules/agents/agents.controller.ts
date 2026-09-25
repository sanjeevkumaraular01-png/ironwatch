import { Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { promises as fs } from 'fs';
import { join } from 'path';
import { AgentsService } from './agents.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';

class CreateAgentDto {
  @ApiProperty({ example: 'Yotta NM1 Mumbai' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ example: 'Rack B-14, cage 3' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;
}

class UpdateAgentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;
}

@ApiTags('DC Agents')
@ApiBearerAuth('JWT-auth')
@Controller('agents')
export class AgentsController {
  constructor(private readonly agents: AgentsService) {}

  /** The agent program itself (no secrets inside), for the install command. */
  @Public()
  @Get('script')
  @ApiOperation({ summary: 'Download the DC agent program (Node.js 22+, no dependencies)' })
  async script(@Res() res: Response) {
    let body: string;
    try {
      body = await fs.readFile(join(process.cwd(), 'agent', 'ironwatch-agent.mjs'), 'utf8');
    } catch {
      throw new NotFoundException('Agent program not found on this server');
    }
    // Sent raw (not wrapped in the usual JSON envelope) so it can be saved and run as-is
    res
      .type('text/javascript; charset=utf-8')
      .setHeader('Content-Disposition', 'attachment; filename="ironwatch-agent.mjs"')
      .send(body);
  }

  @Get()
  @ApiOperation({ summary: 'DC agents with online status and how many servers use each' })
  list(@OrganizationId() orgId: string) {
    return this.agents.list(orgId);
  }

  @Post()
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Add a DC agent; the response holds its token, shown only once' })
  create(@OrganizationId() orgId: string, @Body() dto: CreateAgentDto) {
    return this.agents.create(orgId, dto);
  }

  @Patch(':id')
  @Roles(OrgRole.ADMIN)
  update(@OrganizationId() orgId: string, @Param('id') id: string, @Body() dto: UpdateAgentDto) {
    return this.agents.update(orgId, id, dto);
  }

  @Post(':id/rotate-token')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Issue a new token (the running agent must be restarted with it)' })
  rotate(@OrganizationId() orgId: string, @Param('id') id: string) {
    return this.agents.rotateToken(orgId, id);
  }

  @Delete(':id')
  @Roles(OrgRole.ADMIN)
  remove(@OrganizationId() orgId: string, @Param('id') id: string) {
    return this.agents.remove(orgId, id);
  }
}
