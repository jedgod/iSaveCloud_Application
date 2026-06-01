import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import { DevicesService } from "./devices.service";
import { DeviceCommandService } from "./device-command.service";
import { RegisterDeviceDto } from "./dto/register-device.dto";
import { RenameDeviceDto } from "./dto/rename-device.dto";
import { DeviceCommandDto } from "./dto/device-command.dto";
import { UpdateDeviceSettingsDto } from "./dto/update-device-settings.dto";

@Controller("devices")
export class DevicesController {
  constructor(
    private readonly devicesService: DevicesService,
    private readonly commandService: DeviceCommandService
  ) {}

  @Get()
  list() {
    return this.devicesService.listForCurrentUser("demo-user-id");
  }

  @Post()
  register(@Body() dto: RegisterDeviceDto) {
    return this.devicesService.register("demo-user-id", dto);
  }

  @Patch(":id/rename")
  rename(@Param("id") id: string, @Body() dto: RenameDeviceDto) {
    return this.devicesService.rename("demo-user-id", id, dto.name);
  }

  @Patch(":id/settings")
  updateSettings(
    @Param("id") id: string,
    @Body() dto: UpdateDeviceSettingsDto
  ) {
    return this.devicesService.updateSettings("demo-user-id", id, dto);
  }

  @Post(":id/commands")
  command(@Param("id") id: string, @Body() dto: DeviceCommandDto) {
    return this.commandService.issueCommand("demo-user-id", id, dto);
  }

  @Get(":id/commands")
  commands(@Param("id") id: string) {
    return this.devicesService.listCommands("demo-user-id", id);
  }

  @Get(":id/audit-logs")
  auditLogs(@Param("id") id: string) {
    return this.devicesService.listAuditLogs("demo-user-id", id);
  }

  @Get(":id/heartbeats")
  heartbeats(@Param("id") id: string) {
    return this.devicesService.listHeartbeats("demo-user-id", id);
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return this.devicesService.remove("demo-user-id", id);
  }
}
