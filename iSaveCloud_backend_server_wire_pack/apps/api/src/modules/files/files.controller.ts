import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, RequestUser } from "../../common/current-user.decorator.js";
import { JwtAuthGuard } from "../../common/jwt-auth.guard.js";
import { FilesService } from "./files.service.js";

@ApiTags("files")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("files")
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Get()
  list(@CurrentUser() user: RequestUser, @Query("folderId") folderId?: string) {
    return this.files.list(user.sub, folderId);
  }

  @Post("upload-url")
  createUploadUrl(
    @CurrentUser() user: RequestUser,
    @Body() body: { fileName: string; contentType: string; size: number; folderId?: string }
  ) {
    return this.files.createUploadUrl(user.sub, body);
  }

  @Post(":id/complete")
  completeUpload(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.files.completeUpload(user.sub, id);
  }

  @Get(":id/download-url")
  downloadUrl(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.files.downloadUrl(user.sub, id);
  }

  @Delete(":id")
  remove(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.files.trash(user.sub, id);
  }
}
