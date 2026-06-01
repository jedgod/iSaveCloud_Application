import { Controller, Get, Query } from '@nestjs/common';

@Controller('admin/support')
export class SupportToolingController {
  @Get('user-summary')
  userSummary(@Query('userId') userId: string) {
    return { userId, account: 'active', storage: 'mocked', openTickets: 0, risk: 'low' };
  }
}
