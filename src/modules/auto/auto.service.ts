import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { SmsService } from '../sms/sms.service';

/**
 * Servicio global para gestión de tareas automáticas y programadas
 * Todas las tareas CRON del sistema deben estar centralizadas aquí
 */
@Injectable()
export class AutoService {
  private readonly logger = new Logger(AutoService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly smsService: SmsService,
  ) {}

  /**
   * Tarea programada: Limpieza automática de bloques huérfanos
   * Ejecuta todos los días a las 2:00 AM
   */
  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  async tareaLimpiezaAutomatica(): Promise<void> {
    this.logger.log('Iniciando tarea programada: Cleanup de bloques de contenido huérfanos');
  }

  /**
   * Expira mensajes SMS pendientes que superaron el umbral configurado
   * (ENV_SMS_PENDING_TIMEOUT_MINUTES, default 15)
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async expireStalePendingSms(): Promise<void> {
    this.logger.debug('Iniciando tarea programada: expiración de SMS pendientes');
    try {
      const expiredCount = await this.smsService.expireStalePendingMessages();
      if (expiredCount > 0) {
        this.logger.log(
          `Tarea de expiración SMS finalizada: ${expiredCount} mensaje(s) expirado(s)`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Error en tarea de expiración de SMS pendientes: ${error instanceof Error ? error.message : error}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
