import {
  Body,
  Delete,
  FormField,
  Get,
  Hidden,
  Path,
  Post,
  Put,
  Query,
  Route,
  Security,
  Tags,
  UploadedFiles,
} from 'tsoa';
import { Service } from 'typedi';
import { MediaEntityType } from './media.config';
import {
  AttachMediaInput,
  IncomingFile,
  MediaDeleteResponse,
  MediaListResponse,
} from './media.schema';
import { MediaService } from './media.service';

/**
 * Generic media (image) storage backed by Cloudflare R2.
 *
 * Typical flow from a form: upload files (pending) → save the record → attach
 * the returned mediaIds to the saved record in display order.
 */
@Route('api/media')
@Tags('Media')
@Security('token')
@Service()
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  /**
   * Upload one or more images (multipart/form-data, field `files`).
   * Without `entityId` the files are pending until attached; pending files
   * are deleted after 24 hours.
   */
  @Post('/')
  public async upload(
    @FormField() entityType: MediaEntityType,
    @UploadedFiles('files') files: Express.Multer.File[],
    @FormField() entityId?: string,
    @FormField() category?: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MediaListResponse> {
    const data = await this.mediaService.upload({
      organizationId,
      userId,
      entityType,
      entityId,
      category,
      files: (files ?? []) as IncomingFile[],
    });
    return { success: true, data };
  }

  /** Images of one entity, in display order (primary first). */
  @Get('/')
  public async list(
    @Query() entityType: MediaEntityType,
    @Query() entityId: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MediaListResponse> {
    const data = await this.mediaService.list(organizationId, entityType, entityId);
    return { success: true, data };
  }

  /**
   * Set the complete, ordered image list of an entity. The first id becomes
   * primary; images previously on the entity but not listed are deleted.
   */
  @Put('/attach')
  public async attach(
    @Body() body: AttachMediaInput,
    @Hidden() @Query() organizationId = '',
  ): Promise<MediaListResponse> {
    const data = await this.mediaService.attach(organizationId, body);
    return { success: true, data };
  }

  /** Delete a single image (database row and stored file). */
  @Delete('/{id}')
  public async remove(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MediaDeleteResponse> {
    await this.mediaService.remove(organizationId, id);
    return { success: true, data: { mediaId: id } };
  }
}
