var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/current-user.decorator.js";
import { JwtAuthGuard } from "../../common/jwt-auth.guard.js";
let DevicesController = class DevicesController {
    memoryDevices = [];
    list(user) {
        return this.memoryDevices.filter((d) => d.userId === user.sub);
    }
    register(user, body) {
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
};
__decorate([
    Get(),
    __param(0, CurrentUser()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], DevicesController.prototype, "list", null);
__decorate([
    Post(),
    __param(0, CurrentUser()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], DevicesController.prototype, "register", null);
DevicesController = __decorate([
    ApiTags("devices"),
    ApiBearerAuth(),
    UseGuards(JwtAuthGuard),
    Controller("devices")
], DevicesController);
export { DevicesController };
//# sourceMappingURL=devices.controller.js.map