import { Body, Controller, Get, Param, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { S3Service } from './s3.service';

class ShareDownloadDto {
  @IsOptional() @IsString() @MaxLength(128) password?: string | null;
}

/** Used by whoever got a share link: no IronWatch login, only the link token (and its password, if set). */
@ApiTags('S3 Workspace')
@Public()
@Throttle({ default: { limit: 30, ttl: 60_000 } })
@Controller('public/s3/share')
export class S3ShareController {
  constructor(private readonly s3: S3Service) {}

  @Get(':token')
  info(@Param('token') token: string) {
    return this.s3.shareInfo(token);
  }

  @Post(':token/download')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async download(@Param('token') token: string, @Body() dto: ShareDownloadDto, @Req() req: Request, @Res() res: Response) {
    const obj = await this.s3.shareDownload(token, dto.password);
    res.setHeader('Content-Type', obj.contentType ?? 'application/octet-stream');
    if (obj.contentLength !== null) res.setHeader('Content-Length', String(obj.contentLength));
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(obj.fileName)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    req.on('close', () => obj.body.destroy());
    obj.body.on('error', () => res.destroy());
    obj.body.pipe(res);
  }
}
