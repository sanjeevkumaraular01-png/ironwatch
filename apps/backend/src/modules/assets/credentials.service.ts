import { Injectable, NotFoundException } from '@nestjs/common';
import { CredentialType } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { EncryptionUtil } from '../../common/utils/encryption.util';

export class CreateCredentialDto {
  @ApiProperty({ enum: CredentialType }) @IsEnum(CredentialType) type: CredentialType;
  @ApiPropertyOptional() @IsOptional() @IsString() username?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() password?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() privateKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(65535) port?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() communityString?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() authProtocol?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() privProtocol?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() authPassword?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() privPassword?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
}

@Injectable()
export class CredentialsService {
  private get encKey(): string {
    return this.configService.get<string>('app.encryptionKey')!;
  }

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
  ) {}

  async create(assetId: string, dto: CreateCredentialDto) {
    const data: Record<string, unknown> = {
      assetId,
      type: dto.type,
      username: dto.username,
      port: dto.port,
      isDefault: dto.isDefault ?? false,
      authProtocol: dto.authProtocol,
      privProtocol: dto.privProtocol,
    };

    if (dto.password) {
      data.password = EncryptionUtil.encrypt(dto.password, this.encKey);
    }
    if (dto.privateKey) {
      data.privateKey = EncryptionUtil.encrypt(dto.privateKey, this.encKey);
    }
    if (dto.communityString) {
      data.communityString = EncryptionUtil.encrypt(dto.communityString, this.encKey);
    }
    if (dto.authPassword) {
      data.authPassword = EncryptionUtil.encrypt(dto.authPassword, this.encKey);
    }
    if (dto.privPassword) {
      data.privPassword = EncryptionUtil.encrypt(dto.privPassword, this.encKey);
    }

    // Never send secrets back, not even encrypted
    return this.prisma.assetCredential.create({
      data: data as Parameters<typeof this.prisma.assetCredential.create>[0]['data'],
      select: { id: true, assetId: true, type: true, username: true, port: true, isDefault: true, createdAt: true },
    });
  }

  async getDecrypted(credentialId: string): Promise<{
    username?: string;
    password?: string;
    privateKey?: string;
    port?: number;
    communityString?: string;
    authProtocol?: string;
    privProtocol?: string;
    authPassword?: string;
    privPassword?: string;
    type: CredentialType;
  }> {
    const cred = await this.prisma.assetCredential.findUnique({
      where: { id: credentialId },
    });

    if (!cred) throw new NotFoundException('Credential not found');

    return {
      type: cred.type,
      username: cred.username || undefined,
      password: cred.password ? EncryptionUtil.decrypt(cred.password, this.encKey) : undefined,
      privateKey: cred.privateKey ? EncryptionUtil.decrypt(cred.privateKey, this.encKey) : undefined,
      port: cred.port || undefined,
      communityString: cred.communityString ? EncryptionUtil.decrypt(cred.communityString, this.encKey) : undefined,
      authProtocol: cred.authProtocol || undefined,
      privProtocol: cred.privProtocol || undefined,
      authPassword: cred.authPassword ? EncryptionUtil.decrypt(cred.authPassword, this.encKey) : undefined,
      privPassword: cred.privPassword ? EncryptionUtil.decrypt(cred.privPassword, this.encKey) : undefined,
    };
  }

  async getDefaultForAsset(assetId: string, type: CredentialType) {
    const cred = await this.prisma.assetCredential.findFirst({
      where: { assetId, type, isDefault: true },
    });

    if (!cred) return null;
    return this.getDecrypted(cred.id);
  }

  async findByAsset(assetId: string) {
    return this.prisma.assetCredential.findMany({
      where: { assetId },
      select: {
        id: true,
        type: true,
        username: true,
        port: true,
        isDefault: true,
        authProtocol: true,
        privProtocol: true,
        createdAt: true,
      },
    });
  }

  async decryptPassword(credentialId: string): Promise<string> {
    const decrypted = await this.getDecrypted(credentialId);
    return decrypted.password ?? '';
  }

  async createRaw(dto: { type: string; username: string; password: string }): Promise<string> {
    // Creates an unbound credential (no assetId) for cluster-level auth (e.g. Proxmox)
    const encrypted = EncryptionUtil.encrypt(dto.password, this.encKey);
    const cred = await this.prisma.assetCredential.create({
      data: {
        type: dto.type as CredentialType,
        username: dto.username,
        password: encrypted,
        isDefault: false,
      } as Parameters<typeof this.prisma.assetCredential.create>[0]['data'],
    });
    return cred.id;
  }

  /** Deletes a credential of this server only (the id alone could belong to another organization). */
  async delete(id: string, assetId: string) {
    const r = await this.prisma.assetCredential.deleteMany({ where: { id, assetId } });
    if (!r.count) throw new NotFoundException('Credential not found');
    return { deleted: true };
  }
}
