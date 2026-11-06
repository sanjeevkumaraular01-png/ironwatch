import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { OrgRole } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import type { Request, Response } from 'express';
import { createReadStream, promises as fs } from 'fs';
import { S3Service } from './s3.service';
import { S3OpsService } from './s3-ops.service';
import { S3BackupService } from './s3-backup.service';
import { S3InstallService } from './s3-install.service';
import { GRANT_ACTIONS } from './seaweed';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

class NodeDto {
  @IsString() @IsNotEmpty() @MaxLength(60) name: string;
  @IsString() @IsNotEmpty() @MaxLength(200) endpoint: string;
  @IsString() @IsNotEmpty() @MaxLength(200) s3Url: string;
  @IsString() @IsNotEmpty() @MaxLength(200) filerUrl: string;
  @IsOptional() @IsString() @MaxLength(200) masterUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(200) iamUrl?: string | null;
  @IsString() @IsNotEmpty() @MaxLength(128) adminAccessKey: string;
  @IsString() @IsNotEmpty() @MaxLength(256) adminSecretKey: string;
}
class BucketDto {
  @IsString() @IsNotEmpty() @MaxLength(40) nodeId: string;
  @IsString() @IsNotEmpty() @MaxLength(63) name: string;
  @IsOptional() @IsString() @MaxLength(40) targetId?: string | null;
}
class GrantDto {
  @IsString() @IsNotEmpty() @MaxLength(40) bucketId: string;
  @IsOptional() @IsString() @MaxLength(512) prefix?: string;
  @IsArray() @ArrayMinSize(1) @IsIn(GRANT_ACTIONS, { each: true }) actions: string[];
  @IsOptional() @IsString() @MaxLength(40) expiresAt?: string | null;
}
class KeyDto {
  @IsString() @IsNotEmpty() @MaxLength(40) nodeId: string;
  @IsString() @IsNotEmpty() @MaxLength(60) name: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => GrantDto) grants: GrantDto[];
  @IsOptional() @IsString() @MaxLength(40) expiresAt?: string | null;
}
class GrantsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => GrantDto) grants: GrantDto[];
}
class MemberGrantsDto {
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => GrantDto) grants: GrantDto[];
}
class DeleteObjectsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsString({ each: true }) keys: string[];
}
class FolderDto {
  @IsString() @IsNotEmpty() @MaxLength(512) prefix: string;
}
class DeleteBucketDto {
  @IsOptional() @IsBoolean() force?: boolean;
}
class BackupDto {
  @IsString() @IsNotEmpty() @MaxLength(40) bucketId: string;
  @IsString() @IsNotEmpty() @MaxLength(60) name: string;
  @IsString() @IsNotEmpty() @MaxLength(200) destEndpoint: string;
  @IsOptional() @IsString() @MaxLength(40) destRegion?: string | null;
  @IsString() @IsNotEmpty() @MaxLength(63) destBucket: string;
  @IsOptional() @IsString() @MaxLength(512) destPrefix?: string | null;
  @IsString() @IsNotEmpty() @MaxLength(128) destAccessKey: string;
  @IsString() @IsNotEmpty() @MaxLength(256) destSecretKey: string;
  @IsOptional() @IsBoolean() destPathStyle?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(168) everyHours?: number;
}
class BackupPatchDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(168) everyHours?: number;
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(60) name?: string;
}
class RestoreDto {
  @IsOptional() @IsString() @MaxLength(512) prefix?: string;
}
class PreflightDto {
  @IsString() @IsNotEmpty() @MaxLength(40) agentId: string;
}
class DataDirDto {
  @IsString() @IsNotEmpty() @MaxLength(255) path: string;
  @IsString() @IsNotEmpty() @MaxLength(16) diskType: string;
}
class InstallDto {
  @IsString() @IsNotEmpty() @MaxLength(40) agentId: string;
  @IsString() @MaxLength(60) name: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(8) @ValidateNested({ each: true }) @Type(() => DataDirDto) dataDirs: DataDirDto[];
  @IsOptional() @IsString() @MaxLength(200) endpoint?: string | null;
}
class ShareDto {
  @IsString() @IsNotEmpty() @MaxLength(1024) key: string;
  @IsOptional() @IsInt() @Min(1) @Max(720) expiresInHours?: number;
  @IsOptional() @IsString() @MaxLength(128) password?: string | null;
}

/**
 * S3 Workspace. Owners and admins manage nodes, buckets, keys and the team; members and viewers see the buckets
 * they were granted and may do there what their grants say (checked in the service for every object).
 */
@ApiTags('S3 Workspace')
@ApiBearerAuth('JWT-auth')
@Controller('s3')
export class S3Controller {
  constructor(
    private readonly s3: S3Service,
    private readonly ops: S3OpsService,
    private readonly backups: S3BackupService,
    private readonly installer: S3InstallService,
  ) {}

  @Get('overview')
  @Roles(OrgRole.ADMIN)
  overview(@OrganizationId() orgId: string) {
    return this.s3.overview(orgId);
  }

  // ── Nodes ──────────────────────────────────────────────────────────────────

  @Get('nodes')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Storage nodes with their disks (storage targets)' })
  nodes(@OrganizationId() orgId: string) {
    return this.s3.nodes(orgId);
  }

  @Post('nodes')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Register an engine that already runs (addresses and admin key are tried first)' })
  addNode(@OrganizationId() orgId: string, @Body() dto: NodeDto, @CurrentUser() user: JwtPayload) {
    return this.s3.addNode(orgId, dto, user);
  }

  @Post('nodes/:id/refresh')
  @Roles(OrgRole.ADMIN)
  async refreshNode(@Param('id') id: string, @OrganizationId() orgId: string) {
    await this.s3.nodes(orgId); // access check
    await this.s3.refreshNode(id);
    return { refreshed: true };
  }

  @Post('install/preflight')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: "What the machine behind a DC agent looks like (disks, memory, ports) and whether the engine can go there" })
  preflight(@OrganizationId() orgId: string, @Body() dto: PreflightDto, @CurrentUser() user: JwtPayload) {
    return this.installer.preflight(orgId, dto.agentId, user);
  }

  @Post('install')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Install the engine on the machine behind a DC agent (STORAGE_NODE=1) and register it as a node' })
  install(@OrganizationId() orgId: string, @Body() dto: InstallDto, @CurrentUser() user: JwtPayload) {
    return this.installer.install(orgId, dto, user);
  }

  @Get('nodes/:id/engine')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: "The agent's view of an installed engine: version, supervisor, running" })
  engineStatus(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.installer.status(orgId, id, user);
  }

  @Delete('nodes/:id')
  @Roles(OrgRole.ADMIN)
  removeNode(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.s3.removeNode(id, orgId, user);
  }

  // ── Buckets ────────────────────────────────────────────────────────────────

  @Get('buckets')
  @Roles(OrgRole.VIEWER)
  @ApiOperation({ summary: 'Buckets: all for admins, the granted ones for members and viewers' })
  buckets(@OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.s3.buckets(orgId, user);
  }

  @Post('buckets')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Create a bucket on a node, pinned to a storage target' })
  createBucket(@OrganizationId() orgId: string, @Body() dto: BucketDto, @CurrentUser() user: JwtPayload) {
    return this.s3.createBucket(orgId, dto, user);
  }

  @Delete('buckets/:id')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Delete a bucket; with force=true everything in it first' })
  deleteBucket(@Param('id') id: string, @OrganizationId() orgId: string, @Query() q: DeleteBucketDto, @CurrentUser() user: JwtPayload) {
    return this.s3.deleteBucket(id, orgId, q.force === true || String(q.force) === 'true', user);
  }

  // ── Files ──────────────────────────────────────────────────────────────────

  @Get('buckets/:id/objects')
  @Roles(OrgRole.VIEWER)
  @ApiOperation({ summary: 'One level of a bucket: folders and files under a prefix, limited to what the person may see' })
  listObjects(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload, @Query('prefix') prefix?: string, @Query('token') token?: string) {
    return this.s3.listObjects(id, orgId, user, prefix, token);
  }

  @Post('buckets/:id/objects')
  @Roles(OrgRole.VIEWER)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file'))
  @ApiOperation({ summary: 'Upload one file (multipart form, field "file") under a prefix; needs Write there' })
  async upload(@Param('id') id: string, @OrganizationId() orgId: string, @UploadedFile() file: Express.Multer.File, @Query('prefix') prefix: string | undefined, @CurrentUser() user: JwtPayload) {
    if (!file) throw new Error('No file');
    const key = `${(prefix ?? '').replace(/^\/+/, '')}${file.originalname}`;
    try {
      return await this.s3.uploadObject(id, orgId, key, createReadStream(file.path), file.mimetype, file.size, user);
    } finally {
      await fs.unlink(file.path).catch(() => undefined);
    }
  }

  @Post('buckets/:id/folders')
  @Roles(OrgRole.VIEWER)
  createFolder(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: FolderDto, @CurrentUser() user: JwtPayload) {
    return this.s3.createFolder(id, orgId, dto.prefix, user);
  }

  @Get('buckets/:id/download')
  @Roles(OrgRole.VIEWER)
  @ApiOperation({ summary: 'Download one object through IronWatch; needs Read on it' })
  async download(@Param('id') id: string, @OrganizationId() orgId: string, @Query('key') key: string, @CurrentUser() user: JwtPayload, @Req() req: Request, @Res() res: Response) {
    const obj = await this.s3.downloadObject(id, orgId, key ?? '', user);
    res.setHeader('Content-Type', obj.contentType ?? 'application/octet-stream');
    if (obj.contentLength !== null) res.setHeader('Content-Length', String(obj.contentLength));
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(obj.fileName)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    req.on('close', () => obj.body.destroy());
    obj.body.on('error', () => res.destroy());
    obj.body.pipe(res);
  }

  @Post('buckets/:id/objects/delete')
  @Roles(OrgRole.VIEWER)
  @ApiOperation({ summary: 'Delete objects (a key ending in / deletes the folder); needs Write on each' })
  deleteObjects(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: DeleteObjectsDto, @CurrentUser() user: JwtPayload) {
    return this.s3.deleteObjects(id, orgId, dto.keys, user);
  }

  // ── Share links and presigned URLs ─────────────────────────────────────────

  @Post('buckets/:id/shares')
  @Roles(OrgRole.VIEWER)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'A link to one file for people without an account: expires, optional password, revocable' })
  createShare(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: ShareDto, @CurrentUser() user: JwtPayload) {
    return this.s3.createShare(id, orgId, dto, user);
  }

  @Get('shares')
  @Roles(OrgRole.VIEWER)
  shares(@OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.s3.shares(orgId, user);
  }

  @Delete('shares/:id')
  @Roles(OrgRole.VIEWER)
  revokeShare(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.s3.revokeShare(id, orgId, user);
  }

  @Get('buckets/:id/presign')
  @Roles(OrgRole.VIEWER)
  @ApiOperation({ summary: "A presigned download URL to the node's public endpoint (for S3-aware tools; needs Read)" })
  presign(@Param('id') id: string, @OrganizationId() orgId: string, @Query('key') key: string, @Query('minutes') minutes: string | undefined, @CurrentUser() user: JwtPayload) {
    return this.s3.presign(id, orgId, key ?? '', Number(minutes) || 60, user);
  }

  // ── Access keys ────────────────────────────────────────────────────────────

  @Get('keys')
  @Roles(OrgRole.ADMIN)
  keys(@OrganizationId() orgId: string) {
    return this.s3.keys(orgId);
  }

  @Post('keys')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Make a scoped access key; the secret is in this answer only' })
  createKey(@OrganizationId() orgId: string, @Body() dto: KeyDto, @CurrentUser() user: JwtPayload) {
    return this.s3.createKey(orgId, dto, user);
  }

  @Put('keys/:id/grants')
  @Roles(OrgRole.ADMIN)
  setGrants(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: GrantsDto, @CurrentUser() user: JwtPayload) {
    return this.s3.setGrants(id, orgId, dto.grants, user);
  }

  @Delete('keys/:id')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Revoke a key: it stops working on the engine within seconds' })
  revokeKey(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.s3.revokeKey(id, orgId, user);
  }

  // ── Usage ──────────────────────────────────────────────────────────────────

  @Get('usage')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Stored bytes, objects and egress per bucket over the last days' })
  usage(@OrganizationId() orgId: string, @Query('days') days?: string) {
    return this.ops.usage(orgId, Number(days) || 30);
  }

  @Get('usage.csv')
  @Roles(OrgRole.ADMIN)
  async usageCsv(@OrganizationId() orgId: string, @Query('days') days: string | undefined, @Res() res: Response) {
    const csv = await this.ops.usageCsv(orgId, Number(days) || 30);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="s3-usage.csv"');
    res.send(csv);
  }

  // ── Backups ────────────────────────────────────────────────────────────────

  @Get('backups')
  @Roles(OrgRole.ADMIN)
  listBackups(@OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.backups.list(orgId, user);
  }

  @Post('backups')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Back a bucket up to an S3-compatible destination outside the node, on a schedule' })
  createBackup(@OrganizationId() orgId: string, @Body() dto: BackupDto, @CurrentUser() user: JwtPayload) {
    return this.backups.create(orgId, dto, user);
  }

  @Patch('backups/:id')
  @Roles(OrgRole.ADMIN)
  updateBackup(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: BackupPatchDto, @CurrentUser() user: JwtPayload) {
    return this.backups.update(id, orgId, dto, user);
  }

  @Delete('backups/:id')
  @Roles(OrgRole.ADMIN)
  removeBackup(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.backups.remove(id, orgId, user);
  }

  @Get('backups/:id/runs')
  @Roles(OrgRole.ADMIN)
  backupRuns(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.backups.runs(id, orgId, user);
  }

  @Post('backups/:id/run')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Run the backup now' })
  runBackup(@Param('id') id: string, @OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.backups.start(id, orgId, 'BACKUP', user);
  }

  @Post('backups/:id/restore')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Copy back what the bucket lacks from the destination (optionally one prefix)' })
  restoreBackup(@Param('id') id: string, @OrganizationId() orgId: string, @Body() dto: RestoreDto, @CurrentUser() user: JwtPayload) {
    return this.backups.start(id, orgId, 'RESTORE', user, dto.prefix ?? '');
  }

  // ── Team ───────────────────────────────────────────────────────────────────

  @Get('team')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Staff members with their bucket / prefix grants' })
  team(@OrganizationId() orgId: string, @CurrentUser() user: JwtPayload) {
    return this.s3.team(orgId, user);
  }

  @Put('team/:userId/grants')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: "Replace a member's grants (an empty list removes their access)" })
  setMemberGrants(@Param('userId') userId: string, @OrganizationId() orgId: string, @Body() dto: MemberGrantsDto, @CurrentUser() user: JwtPayload) {
    return this.s3.setMemberGrants(orgId, userId, dto.grants, user);
  }
}
