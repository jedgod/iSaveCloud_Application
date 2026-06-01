var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
import { Injectable } from '@nestjs/common';
let SmartTaggingService = class SmartTaggingService {
    async generateTags(text) {
        const lowered = text.toLowerCase();
        const tags = new Set();
        if (lowered.includes('invoice') || lowered.includes('payment'))
            tags.add('finance');
        if (lowered.includes('contract') || lowered.includes('agreement'))
            tags.add('legal');
        if (lowered.includes('passport') || lowered.includes('license'))
            tags.add('identity');
        if (lowered.includes('medical') || lowered.includes('patient'))
            tags.add('health');
        if (lowered.includes('tax') || lowered.includes('irs'))
            tags.add('tax');
        if (tags.size === 0)
            tags.add('general');
        return [...tags];
    }
};
SmartTaggingService = __decorate([
    Injectable()
], SmartTaggingService);
export { SmartTaggingService };
//# sourceMappingURL=smart-tagging.service.js.map