import { Module } from "@nestjs/common";
import { BackupsModule } from "./backups/backups.module";
import { DevicesModule } from "./devices/devices.module";
import { RecoveryModule } from "./recovery/recovery.module";
import { SecureSharingModule } from "./secure-sharing/secure-sharing.module";
import { FilesModule } from "./files/files.module";

@Module({
  imports: [DevicesModule, RecoveryModule, BackupsModule, SecureSharingModule, FilesModule],
})
export class AppModule {}
