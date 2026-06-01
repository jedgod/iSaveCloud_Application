import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, RequestUser } from "../../common/current-user.decorator.js";
import { JwtAuthGuard } from "../../common/jwt-auth.guard.js";
import { VaultService } from "./vault.service.js";

@ApiTags("vault")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("vault")
export class VaultController {
  constructor(private readonly vault: VaultService) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.vault.list(user.sub);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: { title: string; category: string; secret: string }) {
    return this.vault.create(user.sub, body);
  }

  @Post("unlock")
  unlock(@CurrentUser() user: RequestUser, @Body() body: { pin: string }) {
    return this.vault.unlock(user.sub, body.pin);
  }
}
