import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, RequestUser } from "../../common/current-user.decorator.js";
import { JwtAuthGuard } from "../../common/jwt-auth.guard.js";

@ApiTags("devices")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("devices")
export class DevicesController {
  private readonly memoryDevices: any[] = [];

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.memoryDevices.filter((d) => d.userId === user.sub);
  }

  @Post()
  register(@CurrentUser() user: RequestUser, @Body() body: { name: string; platform: string }) {
    const device = {
      id: crypto.randomUUID(),
      userId: user.sub,
      name: body.name,
      platform: body.platform,
      trusted: true,
      createdAt: new Date().toISOString()
    };
    this.memoryDevices.push(device);
    return device;
  }
}
