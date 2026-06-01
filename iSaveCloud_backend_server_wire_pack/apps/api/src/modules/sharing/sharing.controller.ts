import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, RequestUser } from "../../common/current-user.decorator.js";
import { JwtAuthGuard } from "../../common/jwt-auth.guard.js";

@ApiTags("sharing")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("sharing")
export class SharingController {
  private readonly shares: any[] = [];

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.shares.filter((s) => s.ownerId === user.sub);
  }

  @Post("links")
  createLink(@CurrentUser() user: RequestUser, @Body() body: { fileId: string; expiresInDays?: number }) {
    const share = {
      id: crypto.randomUUID(),
      ownerId: user.sub,
      fileId: body.fileId,
      url: `https://isavecloud.local/s/${crypto.randomUUID()}`,
      expiresAt: body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86400000).toISOString() : null,
      createdAt: new Date().toISOString()
    };
    this.shares.push(share);
    return share;
  }
}
