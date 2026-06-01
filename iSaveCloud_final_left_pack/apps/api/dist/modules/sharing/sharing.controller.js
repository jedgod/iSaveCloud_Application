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
let SharingController = class SharingController {
    shares = [];
    list(user) {
        return this.shares.filter((s) => s.ownerId === user.sub);
    }
    createLink(user, body) {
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
};
__decorate([
    Get(),
    __param(0, CurrentUser()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SharingController.prototype, "list", null);
__decorate([
    Post("links"),
    __param(0, CurrentUser()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], SharingController.prototype, "createLink", null);
SharingController = __decorate([
    ApiTags("sharing"),
    ApiBearerAuth(),
    UseGuards(JwtAuthGuard),
    Controller("sharing")
], SharingController);
export { SharingController };
//# sourceMappingURL=sharing.controller.js.map