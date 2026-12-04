import { DynamicModule, Module, Provider } from '@nestjs/common';
import { RemoteProtectionController } from './remote-protection.controller';
import { RemoteProtectionService } from './remote-protection.service';
import { DeviceActionPolicyService } from './policy/device-action-policy.service';
import { RemoteProviderResultHandler } from './provider-result.handler';
import { RemoteActionDispatchAuthorizationService } from './dispatch-authorization.service';
import { TheftRecoveryService } from './theft-recovery.service';

export interface RemoteProtectionBindings {
  devices: Provider;
  actions: Provider;
  dispatcher: Provider;
  audit: Provider;
  entitlements: Provider;
  secondApprover: Provider;
  stepUp: Provider;
  platformAdapter: Provider;
  recoveryDevices: Provider;
  recoveryCases: Provider;
  backupPreservation: Provider;
  recoveryEvidence: Provider;
}

@Module({})
export class RemoteProtectionModule {
  static register(bindings: RemoteProtectionBindings): DynamicModule {
    const providers: Provider[] = [
      DeviceActionPolicyService,
      RemoteProtectionService,
      RemoteProviderResultHandler,
      RemoteActionDispatchAuthorizationService,
      TheftRecoveryService,
      bindings.devices,
      bindings.actions,
      bindings.dispatcher,
      bindings.audit,
      bindings.entitlements,
      bindings.secondApprover,
      bindings.stepUp,
      bindings.platformAdapter,
      bindings.recoveryDevices,
      bindings.recoveryCases,
      bindings.backupPreservation,
      bindings.recoveryEvidence,
    ];
    return {
      module: RemoteProtectionModule,
      controllers: [RemoteProtectionController],
      providers,
      exports: [RemoteProtectionService, RemoteProviderResultHandler, RemoteActionDispatchAuthorizationService, TheftRecoveryService],
    };
  }
}
