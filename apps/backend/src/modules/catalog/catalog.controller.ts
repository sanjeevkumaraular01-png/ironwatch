import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AssetType, OrgRole } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsEnum, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { CatalogService, FIELD_TYPES } from './catalog.service';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequireAssetAction } from '../../common/access/asset-action.guard';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

class ModelDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(60) vendor?: string;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(150) model?: string;
  @IsOptional() @IsEnum(AssetType) type?: AssetType;
  @IsOptional() @IsInt() @Min(1) @Max(60) heightU?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) powerWatts?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(64) bladeSlots?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1024) networkPorts?: number | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
}
class NewModelDto extends ModelDto {
  @IsString() @IsNotEmpty() @MaxLength(60) declare vendor: string;
  @IsString() @IsNotEmpty() @MaxLength(150) declare model: string;
}
class FieldDto {
  @IsOptional() @IsString() @MaxLength(40) key?: string;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(60) label?: string;
  @IsOptional() @IsIn(FIELD_TYPES as unknown as string[]) type?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(80, { each: true }) options?: string[];
  @IsOptional() @IsArray() @IsEnum(AssetType, { each: true }) appliesTo?: AssetType[];
  @IsOptional() @IsInt() @Min(0) @Max(1000) position?: number;
}
class NewFieldDto extends FieldDto {
  @IsString() @IsNotEmpty() @MaxLength(60) declare label: string;
}
class ValuesDto {
  @IsObject() values: Record<string, unknown>;
}
class RenameDto {
  @IsString() @IsNotEmpty() @MaxLength(40) to: string;
}

/** Hardware models, custom fields and tags. Reading is open to staff; changes need an admin. */
@ApiTags('Catalog')
@ApiBearerAuth('JWT-auth')
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('models')
  @ApiOperation({ summary: 'Models with how many devices use them, plus models seen on devices but not catalogued' })
  models(@OrganizationId() orgId: string) {
    return this.catalog.models(orgId);
  }

  @Post('models')
  @Roles(OrgRole.ADMIN)
  createModel(@OrganizationId() orgId: string, @Body() dto: NewModelDto, @CurrentUser() user: JwtPayload) {
    return this.catalog.createModel(orgId, dto, user);
  }

  @Patch('models/:id')
  @Roles(OrgRole.ADMIN)
  updateModel(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: ModelDto, @CurrentUser() user: JwtPayload) {
    return this.catalog.updateModel(id, orgId, dto, user);
  }

  @Delete('models/:id')
  @Roles(OrgRole.ADMIN)
  removeModel(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.catalog.removeModel(id, orgId, user);
  }

  @Post('models/:id/apply-height')
  @HttpCode(HttpStatus.OK)
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: "Write the model's height on its devices that have none" })
  applyHeight(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.catalog.applyHeight(id, orgId, user);
  }

  @Get('fields')
  fields(@OrganizationId() orgId: string) {
    return this.catalog.fields(orgId);
  }

  @Post('fields')
  @Roles(OrgRole.ADMIN)
  createField(@OrganizationId() orgId: string, @Body() dto: NewFieldDto, @CurrentUser() user: JwtPayload) {
    return this.catalog.createField(orgId, dto, user);
  }

  @Patch('fields/:id')
  @Roles(OrgRole.ADMIN)
  updateField(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: FieldDto, @CurrentUser() user: JwtPayload) {
    return this.catalog.updateField(id, orgId, dto, user);
  }

  @Delete('fields/:id')
  @Roles(OrgRole.ADMIN)
  removeField(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.catalog.removeField(id, orgId, user);
  }

  @Put('assets/:id/fields')
  @RequireAssetAction('manage', 'id')
  @ApiOperation({ summary: 'Save custom field values on a device' })
  setValues(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: ValuesDto, @CurrentUser() user: JwtPayload) {
    return this.catalog.setValues(id, orgId, dto.values, user);
  }

  @Get('tags')
  tags(@OrganizationId() orgId: string) {
    return this.catalog.tags(orgId);
  }

  @Post('tags/:tag/rename')
  @HttpCode(HttpStatus.OK)
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Rename a tag on every device (or merge it into another)' })
  renameTag(@Param('tag') tag: string, @OrganizationId() orgId: string, @Body() dto: RenameDto, @CurrentUser() user: JwtPayload) {
    return this.catalog.renameTag(orgId, tag, dto.to, user);
  }

  @Delete('tags/:tag')
  @Roles(OrgRole.ADMIN)
  removeTag(@Param('tag') tag: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.catalog.removeTag(orgId, tag, user);
  }
}
