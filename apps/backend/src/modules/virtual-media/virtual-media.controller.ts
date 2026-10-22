import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { VirtualMediaService } from './virtual-media.service';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OrganizationId } from '../../common/decorators/organization.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { RequireAssetAction } from '../../common/access/asset-action.guard';

@ApiTags('Virtual Media')
@ApiBearerAuth('JWT-auth')
@Controller('virtual-media')
export class VirtualMediaController {
  constructor(private readonly virtualMediaService: VirtualMediaService) {}

  @Get('library')
  @ApiOperation({ summary: 'Get virtual media library for the organization' })
  getLibrary(@OrganizationId() orgId: string, @Query() pagination: PaginationDto) {
    return this.virtualMediaService.getLibrary(orgId, pagination);
  }

  @Post('upload')
  @Roles(OrgRole.ADMIN)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a virtual media file (ISO, IMG, VMDK)' })
  uploadMedia(
    @OrganizationId() orgId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('name') name: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.virtualMediaService.uploadMedia(orgId, file, name, user.sub);
  }

  @Get('mounts')
  @ApiOperation({ summary: 'Get all active virtual media mounts for the organization' })
  getActiveMounts(@OrganizationId() orgId: string) {
    return this.virtualMediaService.getActiveMounts(orgId);
  }

  @RequireAssetAction('manage', 'assetId')
  @Post(':mediaId/mount/:assetId')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Mount virtual media to an asset' })
  mountMedia(
    @Param('mediaId') mediaId: string,
    @Param('assetId') assetId: string,
    @OrganizationId() orgId: string,
  ) {
    return this.virtualMediaService.mountMedia(mediaId, assetId, orgId);
  }

  @Delete('mounts/:mountId')
  @Roles(OrgRole.MEMBER)
  @ApiOperation({ summary: 'Unmount virtual media' })
  unmountMedia(@Param('mountId') mountId: string, @OrganizationId() orgId: string) {
    return this.virtualMediaService.unmountMedia(mountId, orgId);
  }

  @Delete(':mediaId')
  @Roles(OrgRole.ADMIN)
  @ApiOperation({ summary: 'Delete virtual media from library' })
  deleteMedia(@Param('mediaId') mediaId: string, @OrganizationId() orgId: string) {
    return this.virtualMediaService.deleteMedia(mediaId, orgId);
  }
}
