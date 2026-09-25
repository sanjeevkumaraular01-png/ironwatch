import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsEnum, IsNotEmpty, IsObject, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';
import { OrgPlan, OrgRole } from '@prisma/client';

export class CreateOrganizationDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(60) slug: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() logoUrl?: string;
  @ApiPropertyOptional() @IsOptional() @IsUrl({ require_tld: false }) website?: string;
}

export class UpdateOrganizationDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() logoUrl?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() website?: string;
  @ApiPropertyOptional({ enum: OrgPlan }) @IsOptional() @IsEnum(OrgPlan) plan?: OrgPlan;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ description: 'Arbitrary settings blob (merged)' }) @IsOptional() @IsObject() settings?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsObject() ldap?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsObject() saml?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsObject() notifications?: Record<string, unknown>;
  @ApiPropertyOptional() @IsOptional() @IsObject() security?: Record<string, unknown>;
  @ApiPropertyOptional({
    description: 'Show/hide modules in the web UI, e.g. { "vmware": true }. Hidden modules keep working in the API.',
    example: { virtualMedia: false, vmware: false, proxmox: false },
  })
  @IsOptional()
  @IsObject()
  features?: Record<string, unknown>;
}

export class InviteMemberDto {
  @ApiPropertyOptional({ description: 'Existing user id' }) @IsOptional() @IsString() userId?: string;
  @ApiPropertyOptional({ description: 'Existing user email (alternative to userId)' }) @IsOptional() @IsEmail() email?: string;
  @ApiProperty({ enum: OrgRole }) @IsEnum(OrgRole) role: OrgRole;
}

export class UpdateMemberRoleDto {
  @ApiProperty({ enum: OrgRole }) @IsEnum(OrgRole) role: OrgRole;
}
