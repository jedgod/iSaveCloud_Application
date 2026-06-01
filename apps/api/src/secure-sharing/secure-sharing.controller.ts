import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Sse,
} from "@nestjs/common";
import { interval, map, Observable } from "rxjs";
import { SecureSharingService } from "./secure-sharing.service";

@Controller("secure-sharing")
export class SecureSharingController {
  constructor(private service: SecureSharingService) {}

  @Get()
  listShares() {
    return this.service.listShares();
  }

  @Post()
  createShare(@Body() body: any) {
    return this.service.createShare(body);
  }

  @Patch(":id/revoke")
  revokeShare(@Param("id") id: string) {
    return this.service.revokeShare(id);
  }

  @Patch(":id/extend")
  extendShare(@Param("id") id: string, @Body() body: any) {
    return this.service.extendShare(id, Number(body.hours ?? 48));
  }

  @Sse("live")
  live(): Observable<any> {
    return interval(3000).pipe(
      map(async () => ({
        data: await this.service.getLiveSummary(),
      })) as any,
    );
  }
}
