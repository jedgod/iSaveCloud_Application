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
import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/current-user.decorator.js";
import { JwtAuthGuard } from "../../common/jwt-auth.guard.js";
import { FilesService } from "./files.service.js";
let FilesController = class FilesController {
    files;
    constructor(files) {
        this.files = files;
    }
    list(user, folderId) {
        return this.files.list(user.sub, folderId);
    }
    createUploadUrl(user, body) {
        return this.files.createUploadUrl(user.sub, body);
    }
    completeUpload(user, id) {
        return this.files.completeUpload(user.sub, id);
    }
    downloadUrl(user, id) {
        return this.files.downloadUrl(user.sub, id);
    }
    remove(user, id) {
        return this.files.trash(user.sub, id);
    }
};
__decorate([
    Get(),
    __param(0, CurrentUser()),
    __param(1, Query("folderId")),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], FilesController.prototype, "list", null);
__decorate([
    Post("upload-url"),
    __param(0, CurrentUser()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], FilesController.prototype, "createUploadUrl", null);
__decorate([
    Post(":id/complete"),
    __param(0, CurrentUser()),
    __param(1, Param("id")),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], FilesController.prototype, "completeUpload", null);
__decorate([
    Get(":id/download-url"),
    __param(0, CurrentUser()),
    __param(1, Param("id")),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], FilesController.prototype, "downloadUrl", null);
__decorate([
    Delete(":id"),
    __param(0, CurrentUser()),
    __param(1, Param("id")),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], FilesController.prototype, "remove", null);
FilesController = __decorate([
    ApiTags("files"),
    ApiBearerAuth(),
    UseGuards(JwtAuthGuard),
    Controller("files"),
    __metadata("design:paramtypes", [FilesService])
], FilesController);
export { FilesController };
//# sourceMappingURL=files.controller.js.map