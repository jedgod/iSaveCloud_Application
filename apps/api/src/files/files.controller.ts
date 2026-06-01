import { Controller, Get, Param, Res } from "@nestjs/common";
import type { Response } from "express";
import { FilesService } from "./files.service";

@Controller("secure-files")
export class FilesController {
  constructor(private readonly service: FilesService) {}

  @Get(":id/preview")
  async preview(@Param("id") id: string, @Res() res: Response) {
    const preview = await this.service.getPreviewFile(id);

    res.setHeader("Content-Type", preview.mimeType);
    res.setHeader("Content-Disposition", `inline; filename="${preview.name}"`);
    res.setHeader("Cache-Control", "no-store");

    return res.send(preview.buffer);
  }
}
