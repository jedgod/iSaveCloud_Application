import { Body, Controller, Post } from '@nestjs/common';
import { RecoveryService } from './recovery.service';
import { AgentHeartbeatDto } from './dto/agent-heartbeat.dto';

@Controller('recovery-agent')
export class RecoveryAgentController {
  constructor(private readonly recoveryService: RecoveryService) {}

  @Post('heartbeat')
  heartbeat(@Body() dto: AgentHeartbeatDto) {
    return this.recoveryService.ingestAgentHeartbeat(dto);
  }
}
