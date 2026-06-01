import { Controller, Get } from "@nestjs/common";

@Controller("health")
export class HealthController {
  @Get()
  check() {
    return {
      ok: true,
      service: "isavecloud-api",
      time: new Date().toISOString()
    };
  }

  @Get("ready")
  ready() {
    return { ready: true };
  }
}
