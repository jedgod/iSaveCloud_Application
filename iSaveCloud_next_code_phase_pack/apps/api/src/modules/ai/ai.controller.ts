import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AiService } from './ai.service';
import { SemanticSearchService } from './semantic-search.service';

@Controller('ai')
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly search: SemanticSearchService,
  ) {}

  @Post('files/:fileId/analyze')
  analyzeFile(@Param('fileId') fileId: string) {
    return this.ai.analyzeFile(fileId);
  }

  @Get('search')
  searchFiles(@Query('q') query: string) {
    return this.search.search(query);
  }

  @Post('summarize')
  summarizeText(@Body() body: { text: string }) {
    return this.ai.summarizeText(body.text);
  }
}
