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
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AiService } from './ai.service.js';
import { SemanticSearchService } from './semantic-search.service.js';
let AiController = class AiController {
    ai;
    search;
    constructor(ai, search) {
        this.ai = ai;
        this.search = search;
    }
    analyzeFile(fileId) {
        return this.ai.analyzeFile(fileId);
    }
    searchFiles(query = '') {
        return this.search.search(query);
    }
    summarizeText(body) {
        return this.ai.summarizeText(body.text);
    }
};
__decorate([
    Post('files/:fileId/analyze'),
    __param(0, Param('fileId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], AiController.prototype, "analyzeFile", null);
__decorate([
    Get('search'),
    __param(0, Query('q')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AiController.prototype, "searchFiles", null);
__decorate([
    Post('summarize'),
    __param(0, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AiController.prototype, "summarizeText", null);
AiController = __decorate([
    Controller('ai'),
    __metadata("design:paramtypes", [AiService,
        SemanticSearchService])
], AiController);
export { AiController };
//# sourceMappingURL=ai.controller.js.map