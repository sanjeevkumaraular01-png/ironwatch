import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';

export class CreateUserDto {
  @ApiProperty({ example: 'user@nexusbmc.local' })
  @IsNotEmpty()
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'jdoe', minLength: 3, maxLength: 50 })
  @IsNotEmpty()
  @IsString()
  @Length(3, 50)
  @Matches(/^[a-zA-Z0-9_.-]+$/, { message: 'Username can only contain letters, numbers, _, ., -' })
  username: string;

  @ApiProperty({ minLength: 8 })
  @IsNotEmpty()
  @IsString()
  @Length(10, 128)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, { message: 'Password needs at least 10 characters with letters and numbers' })
  password: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lastName?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Super admins only' })
  @IsOptional()
  @IsBoolean()
  isSuperAdmin?: boolean;

  @ApiPropertyOptional({ enum: OrgRole, description: 'Role in the creating admin\'s organization (default MEMBER)' })
  @IsOptional()
  @IsEnum(OrgRole)
  role?: OrgRole;

  @ApiPropertyOptional({ description: 'For role CUSTOMER: the customer whose servers this user sees' })
  @IsOptional()
  @IsString()
  customerId?: string;
}

export class UpdateUserDto extends PartialType(CreateUserDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  avatarUrl?: string;
}
