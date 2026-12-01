import { Module, SetMetadata } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import {
  HealthController as LibraryHealthController,
  HealthModule as LibraryHealthModule,
  type HealthModuleOptions,
} from '@fge-bo-nest/health';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SKIP_RESPONSE_FORMAT } from '../../common/decorators/interceptor.decorator';
import { IPackageJson } from '../../config/configuration';

ApiTags('HEALTH')(LibraryHealthController);

function documentHealthRoute(method: string, summary: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(LibraryHealthController.prototype, method);
  if (!descriptor) return;
  SetMetadata(SKIP_RESPONSE_FORMAT, true)(LibraryHealthController.prototype, method, descriptor);
  ApiOperation({ summary })(LibraryHealthController.prototype, method, descriptor);
}

documentHealthRoute('getLive', 'Verifica que el proceso esté activo');
documentHealthRoute('getReady', 'Verifica MongoDB y la configuración requerida');
documentHealthRoute('getInternalDependencies', 'Verifica dependencias internas');
documentHealthRoute('getExternalDependencies', 'Verifica dependencias externas');

@Module({
  imports: [
    LibraryHealthModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService): HealthModuleOptions => {
        const metadata = config.get<IPackageJson>('packageJson');
        const msLogsHealthUrl = config.get<string>('msLogsHealthUrl');

        return {
          serviceName: metadata?.name ?? 'ms-sms-v2',
          version: metadata?.version,
          timeoutMs: 3000,
          requiredEnvVars: ['ENV_MONGO_DB_URL'],
          customChecks: msLogsHealthUrl
            ? [{ name: 'ms-logs', scope: 'internal', url: msLogsHealthUrl }]
            : [],
        };
      },
    }),
  ],
})
export class HealthModule {}
