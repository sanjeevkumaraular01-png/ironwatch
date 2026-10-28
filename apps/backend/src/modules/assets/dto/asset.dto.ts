import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIP,
  IsNotEmpty,
  IsOptional,
  IsString,
  ArrayMaxSize,
  IsDateString,
  IsInt,
  Max,
  Min,
  ValidateIf,
  Matches,
  MaxLength,
  IsIn,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { AssetStatus, AssetType } from '@prisma/client';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { IsHostOrIp, trimString } from '../../../common/validators/is-host-or-ip';

const emptyToNull = ({ value }: { value: unknown }) => (value === '' ? null : typeof value === 'string' ? value.trim() : value);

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

  @ApiPropertyOptional({ example: 'WDC-80' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(60)
  datacenter?: string;

  @ApiPropertyOptional({ example: 'B-14', description: 'Rack name or number' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(40)
  rack?: string;

  @ApiPropertyOptional({ example: '18', description: 'Rack unit (U) position, e.g. 18 or 18-19' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim().replace(/^U\s*/i, '') : value))
  @IsString()
  @Matches(/^(\d{1,2}(-\d{1,2})?)?$/, { message: 'rackUnit must be a U position like 18 or 18-19' })
  rackUnit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ example: 'WEB-000123', description: 'Company asset tag / inventory number' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  assetTag?: string;

  @ApiPropertyOptional({ example: '2024-03-15', description: 'Purchase date (YYYY-MM-DD); empty clears it' })
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsDateString({}, { message: 'purchaseDate must be a date like 2024-03-15' })
  purchaseDate?: string | null;

  @ApiPropertyOptional({ example: '2029-03-14', description: 'Warranty end date (YYYY-MM-DD); empty clears it' })
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsDateString({}, { message: 'warrantyExpiry must be a date like 2029-03-14' })
  warrantyExpiry?: string | null;

  @ApiPropertyOptional({ example: 2, description: 'Height in rack units (U)' })
  @IsOptional()
  @Transform(({ value }) => (value === '' || value === null ? null : typeof value === 'string' ? Number(value.replace(/U$/i, '')) : value))
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(1)
  @Max(60)
  heightU?: number | null;

  @ApiPropertyOptional({ type: [String], example: ['Production', 'GPU'] })
  @IsOptional()
  @Transform(({ value }) =>
    Array.isArray(value)
      ? value
          .filter((t): t is string => typeof t === 'string' && t.trim() !== '')
          .map((t) => t.trim())
          .filter((t, i, all) => all.findIndex((o) => o.toLowerCase() === t.toLowerCase()) === i) // first spelling wins
      : value,
  )
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(32, { each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  managementUrl?: string;
}

export class UpdateAssetDto extends PartialType(CreateAssetDto) {
  @ApiPropertyOptional({ description: 'AVAILABLE, IN_USE, RESERVED, FAULTY or DECOMMISSIONED; null to clear' })
  @IsOptional()
  @Transform(({ value }) => (value === '' ? null : value))
  @ValidateIf((_o, v) => v !== null)
  @IsIn(['AVAILABLE', 'IN_USE', 'RESERVED', 'FAULTY', 'DECOMMISSIONED'])
  inventoryStatus?: string | null;

  @ApiPropertyOptional({ description: 'Customer that rents this server; empty string or null for none' })
  @IsOptional()
  @Transform(({ value }) => (value === '' ? null : value))
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  customerId?: string | null;

  @ApiPropertyOptional({ description: 'Blade chassis this blade sits in; null to take it out' })
  @IsOptional()
  @Transform(({ value }) => (value === '' ? null : value))
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  parentId?: string | null;

  @ApiPropertyOptional({ description: 'Bay of the blade in its chassis, e.g. 3' })
  @IsOptional()
  @Transform(({ value }) => (value === '' ? null : value))
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(10)
  slot?: string | null;
}

export class AssetFilterDto extends PaginationDto {
  @ApiPropertyOptional({ enum: ['servers', 'blades', 'network', 'power', 'storage'], description: 'Device group, as in the Devices menu' })
  @IsOptional()
  @IsIn(['servers', 'blades', 'network', 'power', 'storage'])
  category?: 'servers' | 'blades' | 'network' | 'power' | 'storage';

  @ApiPropertyOptional({ description: 'Blades of this chassis' })
  @IsOptional()
  @IsString()
  parentId?: string;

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
