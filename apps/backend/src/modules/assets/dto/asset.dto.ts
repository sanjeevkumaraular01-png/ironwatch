import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIP,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { AssetStatus, AssetType } from '@prisma/client';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { IsHostOrIp, trimString } from '../../../common/validators/is-host-or-ip';

export class CreateAssetDto {
  @ApiPropertyOptional({ example: 'server-001.lab.local' })
  @IsOptional()
  @IsString()
  hostname?: string;

  @ApiPropertyOptional({ example: '192.168.1.100' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsHostOrIp()
  ipAddress?: string;

  @ApiPropertyOptional({ example: '192.168.1.200', description: 'IPMI/BMC IP address' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsHostOrIp()
  ipmiAddress?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  macAddress?: string;

  @ApiPropertyOptional({ description: 'DC agent that reaches this BMC on a private data-center network; null or empty for direct access' })
  @IsOptional()
  @IsString()
  agentId?: string | null;

  @ApiPropertyOptional({ example: 'Dell' })
  @IsOptional()
  @IsString()
  vendor?: string;

  @ApiPropertyOptional({ example: 'PowerEdge R750' })
  @IsOptional()
  @IsString()
  model?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  serialNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  firmwareVersion?: string;

  @ApiProperty({ enum: AssetType })
  @IsNotEmpty()
  @IsEnum(AssetType)
  type: AssetType;

  @ApiPropertyOptional({ enum: AssetStatus, default: AssetStatus.UNKNOWN })
  @IsOptional()
  @IsEnum(AssetStatus)
  status?: AssetStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  datacenter?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  rack?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  rackUnit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  managementUrl?: string;
}

export class UpdateAssetDto extends PartialType(CreateAssetDto) {}

export class AssetFilterDto extends PaginationDto {
  @ApiPropertyOptional({ enum: AssetType })
  @IsOptional()
  @IsEnum(AssetType)
  type?: AssetType;

  @ApiPropertyOptional({ enum: AssetStatus })
  @IsOptional()
  @IsEnum(AssetStatus)
  status?: AssetStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  datacenter?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  vendor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional({ description: 'Only return assets with an IPMI/BMC address configured' })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  hasIpmi?: boolean;
}

export class BulkAssetActionDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  assetIds: string[];

  @ApiProperty({ enum: ['delete', 'activate', 'deactivate', 'tag'] })
  @IsNotEmpty()
  @IsString()
  action: 'delete' | 'activate' | 'deactivate' | 'tag';

  @ApiPropertyOptional()
  @IsOptional()
  payload?: Record<string, unknown>;
}
