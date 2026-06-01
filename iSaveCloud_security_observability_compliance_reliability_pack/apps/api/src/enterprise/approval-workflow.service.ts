import { Injectable } from '@nestjs/common';

@Injectable()
export class ApprovalWorkflowService {
  async requestApproval(input: { tenantId: string; actorId: string; action: string; resourceId: string }) {
    return { id: `approval_${Date.now()}`, status: 'PENDING', ...input };
  }
  async approve(input: { approvalId: string; approverId: string }) {
    return { ...input, status: 'APPROVED', approvedAt: new Date().toISOString() };
  }
}
