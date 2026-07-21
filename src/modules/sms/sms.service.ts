import {
  Injectable,
  NotFoundException,
  Logger,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import { Message, MessageDocument } from './dto/sms.schema';
import { dataResponseSuccess, ResponseDTO } from 'fiscalia_bo-nest-helpers/dist/dto';
import {
  SendMessageTextDTO,
  UpdateMessageStatusDTO,
  ListMessagesQueryDTO,
} from './dto/sms.input.dto';
import {
  MESSAGE_ERROR_CODE_LABELS,
  MessageErrorCode,
  MessageErrorOrigen,
  MessageStatus,
  MessageType,
} from './dto/message-status.enum';
import { MessageErrorInfo, Messages, MessageStatusInfo } from './dto/sms.interface';
import { SmsGateway } from './sms.gateway';
import { ValidatorException } from 'src/common/filters/global-exception.filter';

const TERMINAL_STATUSES = new Set<MessageStatus>([
  MessageStatus.SENT,
  MessageStatus.FAILED,
  MessageStatus.EXPIRED,
]);

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(
    @InjectModel(Message.name) private readonly messageModel: Model<MessageDocument>,
    private readonly configService: ConfigService,
    private readonly someGateway: SmsGateway,
  ) {}

  /**
   * Crea un mensaje SMS y emite evento WebSocket para que la app externa lo envíe
   * SOLO emite el evento 'send-message', NO emite 'send-message-status'
   * Si no hay clientes WS, marca el mensaje como fallido inmediatamente
   */
  async sendMessageByPhone(inputDto: SendMessageTextDTO): Promise<ResponseDTO<any>> {
    const { origen, destino, entorno } = inputDto;
    const quotaValidation = await this.validateMonthlyQuotaOrThrow(entorno);

    const esProd = String(entorno).toLowerCase() === 'prod';
    const mensajeBase = esProd ? destino.mensaje : `[PRUEBA] ${destino.mensaje}`;
    const esCodigo = destino.tipo === MessageType.CODE;
    const autoFillHash = esCodigo ? this.getAutofillHash(esProd) : null;
    const mensajeTexto = autoFillHash
      ? this.appendAutofillHashAfterOtp(mensajeBase, autoFillHash)
      : mensajeBase;

    const createdMessage = await this.messageModel.create({
      entorno,
      origen,
      destino: {
        ...destino,
        mensaje: mensajeTexto,
      },
      estado: MessageStatus.PENDING,
    });

    let plainMessage = createdMessage.toObject();
    let payload = this.toMessagePayload(plainMessage);

    const emitted = this.someGateway.emitSendMessage(payload);

    if (!emitted) {
      const now = new Date();
      const error = this.buildError(MessageErrorCode.WS_NO_CLIENTS, MessageErrorOrigen.MS_SMS);
      const failedMessage = await this.messageModel.findByIdAndUpdate(
        createdMessage._id,
        {
          estado: MessageStatus.FAILED,
          error,
          procesadoEn: now,
        },
        { new: true },
      );

      plainMessage = failedMessage.toObject();
      payload = this.toMessagePayload(plainMessage);
      this.someGateway.emitStatusUpdate(payload);

      this.logger.warn(
        `SMS marcado como fallido (WS_NO_CLIENTS) - ID: ${payload._id} | App: ${origen.aplicacion} | Destino: ${destino.numero}`,
      );
    } else {
      const emitidoEn = new Date();
      const updatedMessage = await this.messageModel.findByIdAndUpdate(
        createdMessage._id,
        { emitidoEn },
        { new: true },
      );
      plainMessage = updatedMessage.toObject();
      payload = this.toMessagePayload(plainMessage);
    }

    if (quotaValidation.monthlyQuota !== null && quotaValidation.messagesThisMonth !== null) {
      const currentMonthlyCount = quotaValidation.messagesThisMonth + 1;
      this.logger.log(
        `Cuota mensual SMS [${entorno}]: ${currentMonthlyCount}/${quotaValidation.monthlyQuota} | ID: ${payload._id} | App: ${origen.aplicacion} | Destino: ${destino.numero}`,
      );
    }

    return dataResponseSuccess(
      { data: payload },
      {
        message: emitted
          ? 'Mensaje SMS registrado correctamente'
          : 'Mensaje SMS registrado pero no enviado: no hay clientes WebSocket conectados',
      },
    );
  }

  /**
   * Actualiza el estado de un mensaje
   * La app externa llama este endpoint después de enviar el SMS
   * ESTE es el ÚNICO lugar donde se emite 'send-message-status' desde el callback HTTP
   */
  async updateMessageStatus(inputDto: UpdateMessageStatusDTO): Promise<ResponseDTO<any>> {
    const existingMessage = await this.messageModel.findById(inputDto.messageId);

    if (!existingMessage) {
      throw new NotFoundException('Mensaje no encontrado');
    }

    const currentStatus = existingMessage.estado as MessageStatus;
    if (TERMINAL_STATUSES.has(currentStatus)) {
      throw new BadRequestException(
        `El mensaje ya está en estado terminal "${currentStatus}" y no puede actualizarse`,
      );
    }

    if (inputDto.estado !== MessageStatus.SENT && inputDto.estado !== MessageStatus.FAILED) {
      throw new BadRequestException(
        `No se permite actualizar el estado a "${inputDto.estado}" desde este endpoint`,
      );
    }

    const now = new Date();
    const $set: Record<string, unknown> = {
      estado: inputDto.estado,
      procesadoEn: now,
    };

    if (inputDto.estado === MessageStatus.FAILED) {
      $set.error = this.buildError(MessageErrorCode.FALLIDO_REPORTADO, MessageErrorOrigen.MS_SMS);
    }

    const update: Record<string, unknown> = { $set };
    if (inputDto.estado === MessageStatus.SENT) {
      update.$unset = { error: 1 };
    }

    const updatedMessage = await this.messageModel.findByIdAndUpdate(inputDto.messageId, update, {
      new: true,
    });

    const plainMessage = updatedMessage.toObject();
    const payload = this.toMessagePayload(plainMessage);

    this.someGateway.emitStatusUpdate(payload);

    this.logger.log(
      `Estado actualizado - ID: ${payload._id}, Estado: ${inputDto.estado}, App: ${updatedMessage.origen.aplicacion}`,
    );

    return dataResponseSuccess({ data: payload }, { message: 'Estado actualizado exitosamente' });
  }

  /**
   * Marca como expirados los mensajes pendientes que superaron el umbral configurado
   */
  async expireStalePendingMessages(): Promise<number> {
    const timeoutMinutes = this.getPendingTimeoutMinutes();
    const threshold = new Date(Date.now() - timeoutMinutes * 60 * 1000);
    const now = new Date();
    const error = this.buildError(MessageErrorCode.TIMEOUT, MessageErrorOrigen.SISTEMA);

    const result = await this.messageModel.updateMany(
      {
        estado: MessageStatus.PENDING,
        createdAt: { $lt: threshold },
      },
      {
        $set: {
          estado: MessageStatus.EXPIRED,
          error,
          procesadoEn: now,
        },
      },
    );

    const expiredCount = result.modifiedCount ?? 0;
    if (expiredCount > 0) {
      this.logger.warn(
        `Expirados ${expiredCount} SMS pendientes con antigüedad > ${timeoutMinutes} min`,
      );
    }

    return expiredCount;
  }

  /**
   * Salud operativa: conteos por estado, top códigos de error y latencia promedio
   */
  async getMessageHealth(
    filters: {
      hours?: number;
      entorno?: string;
    } = {},
  ): Promise<ResponseDTO<any>> {
    const hours = filters.hours && filters.hours > 0 ? filters.hours : 24;
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);
    const matchFilter: Record<string, unknown> = {
      createdAt: { $gte: since },
    };
    if (filters.entorno) matchFilter.entorno = filters.entorno;

    const [byEstado, topErrorCodes, latencyAgg] = await Promise.all([
      this.messageModel.aggregate([
        { $match: matchFilter },
        { $group: { _id: '$estado', count: { $sum: 1 } } },
        { $project: { _id: 0, estado: '$_id', count: 1 } },
        { $sort: { count: -1 } },
      ]),
      this.messageModel.aggregate([
        {
          $match: {
            ...matchFilter,
            'error.codigo': { $exists: true, $ne: null },
          },
        },
        { $group: { _id: '$error.codigo', count: { $sum: 1 } } },
        { $project: { _id: 0, codigo: '$_id', count: 1 } },
        { $sort: { count: -1 } },
        { $limit: 10 },
      ]),
      this.messageModel.aggregate([
        {
          $match: {
            ...matchFilter,
            emitidoEn: { $exists: true, $ne: null },
            procesadoEn: { $exists: true, $ne: null },
          },
        },
        {
          $project: {
            latencyMs: { $subtract: ['$procesadoEn', '$emitidoEn'] },
          },
        },
        {
          $group: {
            _id: null,
            avgLatencyMs: { $avg: '$latencyMs' },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const total = byEstado.reduce((acc: number, item: { count: number }) => acc + item.count, 0);
    const latency = latencyAgg[0] ?? null;

    return dataResponseSuccess(
      {
        data: {
          windowHours: hours,
          since,
          entorno: filters.entorno ?? null,
          total,
          byEstado,
          topErrorCodes,
          latency: latency
            ? {
                sampleCount: latency.count,
                avgLatencyMs: Math.round(latency.avgLatencyMs),
              }
            : null,
        },
      },
      { message: 'Salud operativa de SMS obtenida exitosamente' },
    );
  }

  private toMessagePayload(plainMessage: any): Messages {
    return {
      _id: plainMessage._id.toString(),
      origen: plainMessage.origen,
      destino: {
        numero: plainMessage.destino.numero,
        mensaje: plainMessage.destino.mensaje,
        fichero: plainMessage.destino.fichero,
        tipo: plainMessage.destino.tipo as MessageType,
        ...(plainMessage.destino.usuario && { usuario: plainMessage.destino.usuario }),
      },
      estado: plainMessage.estado as MessageStatus,
      entorno: plainMessage.entorno,
      ...(plainMessage.error && {
        error: {
          codigo: plainMessage.error.codigo as MessageErrorCode,
          mensaje: plainMessage.error.mensaje,
          origen: plainMessage.error.origen as MessageErrorOrigen,
        } satisfies MessageErrorInfo,
      }),
      ...(plainMessage.emitidoEn && { emitidoEn: plainMessage.emitidoEn }),
      ...(plainMessage.procesadoEn && { procesadoEn: plainMessage.procesadoEn }),
      createdAt: plainMessage.createdAt,
      updatedAt: plainMessage.updatedAt,
    };
  }

  private toMessageStatusPayload(plainMessage: any): MessageStatusInfo {
    return {
      _id: plainMessage._id.toString(),
      estado: plainMessage.estado as MessageStatus,
      ...(plainMessage.error && {
        error: {
          codigo: plainMessage.error.codigo as MessageErrorCode,
          mensaje: plainMessage.error.mensaje,
          origen: plainMessage.error.origen as MessageErrorOrigen,
        } satisfies MessageErrorInfo,
      }),
      ...(plainMessage.emitidoEn && { emitidoEn: plainMessage.emitidoEn }),
      ...(plainMessage.procesadoEn && { procesadoEn: plainMessage.procesadoEn }),
      createdAt: plainMessage.createdAt,
      destino: {
        numero: plainMessage.destino.numero,
        tipo: plainMessage.destino.tipo as MessageType,
      },
    };
  }

  private buildError(codigo: MessageErrorCode, origen: MessageErrorOrigen): MessageErrorInfo {
    return {
      codigo,
      mensaje: MESSAGE_ERROR_CODE_LABELS[codigo],
      origen,
    };
  }

  private getPendingTimeoutMinutes(): number {
    const raw = this.configService.get<string>('ENV_SMS_PENDING_TIMEOUT_MINUTES');
    if (!raw) {
      return 15;
    }

    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1) {
      this.logger.warn(
        'ENV_SMS_PENDING_TIMEOUT_MINUTES es inválida. Se usará el default de 15 minutos.',
      );
      return 15;
    }

    return parsed;
  }

  /**
   * Escapa caracteres especiales de regex
   */
  private escapeRegex(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Firma de la app móvil para autofill del código 2FA (SMS Retriever)
   */
  private getAutofillHash(esProd: boolean): string | null {
    const envKey = esProd ? 'ENV_SMS_AUTOFILL_HASH_PROD' : 'ENV_SMS_AUTOFILL_HASH_DEV';
    const hash = this.configService.get<string>(envKey)?.trim();

    if (!hash) {
      this.logger.warn(
        `La variable ${envKey} no está configurada. El SMS se enviará sin firma de autofill.`,
      );
      return null;
    }

    return hash;
  }

  /**
   * Inserta la firma de autofill justo debajo del primer código numérico (OTP) del mensaje.
   * Ej: "Codigo ROMA: 693484" -> "Codigo ROMA: 693484\n0rTy6JLO7h/"
   */
  private appendAutofillHashAfterOtp(mensaje: string, hash: string): string {
    const otpMatch = mensaje.match(/\d{4,}/);

    if (!otpMatch || otpMatch.index === undefined) {
      this.logger.warn(
        'No se encontró un código numérico OTP en el SMS. La firma se agregará al final del mensaje.',
      );
      return `${mensaje}\n${hash}`;
    }

    const insertAt = otpMatch.index + otpMatch[0].length;
    return `${mensaje.slice(0, insertAt)}\n${hash}${mensaje.slice(insertAt)}`;
  }

  private getMonthlyQuota(): number | null {
    const rawQuota = this.configService.get<string>('ENV_SMS_MONTHLY_QUOTA');

    if (!rawQuota) {
      return null;
    }

    const parsedQuota = Number(rawQuota);
    if (!Number.isInteger(parsedQuota) || parsedQuota < 0) {
      this.logger.warn(
        'La variable ENV_SMS_MONTHLY_QUOTA es inválida. Se ignorará el límite mensual.',
      );
      return null;
    }

    return parsedQuota;
  }

  private getCurrentMonthRange(): { startOfMonth: Date; startOfNextMonth: Date } {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const startOfNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0, 0);

    return { startOfMonth, startOfNextMonth };
  }

  private async countMessagesThisMonth(entorno: string): Promise<number> {
    const { startOfMonth, startOfNextMonth } = this.getCurrentMonthRange();

    return this.messageModel.countDocuments({
      entorno,
      createdAt: { $gte: startOfMonth, $lt: startOfNextMonth },
    });
  }

  private async validateMonthlyQuotaOrThrow(entorno: string): Promise<{
    monthlyQuota: number | null;
    messagesThisMonth: number | null;
  }> {
    const monthlyQuota = this.getMonthlyQuota();

    if (monthlyQuota === null) {
      return { monthlyQuota: null, messagesThisMonth: null };
    }

    const messagesThisMonth = await this.countMessagesThisMonth(entorno);
    if (messagesThisMonth >= monthlyQuota) {
      this.logger.warn(
        `Cuota mensual de SMS alcanzada [${entorno}] (${messagesThisMonth}/${monthlyQuota}). Se bloquea nuevo envío.`,
      );
      throw new ValidatorException(
        `Se alcanzó la cuota mensual de SMS para el entorno "${entorno}" (${monthlyQuota}). No es posible enviar más mensajes este mes.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return { monthlyQuota, messagesThisMonth };
  }

  /**
   * Cuenta SMS registrados por mes y entorno (America/La_Paz) para verificar la cuota mensual
   */
  async getMonthlyMessageCounts(
    filters: {
      entorno?: string;
      estado?: string;
    } = {},
  ): Promise<ResponseDTO<any>> {
    const { entorno, estado } = filters;
    const timezone = 'America/La_Paz';
    const monthlyQuota = this.getMonthlyQuota();
    const { startOfMonth, startOfNextMonth } = this.getCurrentMonthRange();

    const matchFilter: Record<string, unknown> = {};
    if (entorno) matchFilter.entorno = entorno;
    if (estado) matchFilter.estado = estado;

    const byMonth = await this.messageModel.aggregate([
      ...(Object.keys(matchFilter).length > 0 ? [{ $match: matchFilter }] : []),
      {
        $group: {
          _id: {
            year: { $year: { date: '$createdAt', timezone } },
            month: { $month: { date: '$createdAt', timezone } },
            entorno: '$entorno',
            estado: '$estado',
          },
          count: { $sum: 1 },
          firstMessageAt: { $min: '$createdAt' },
          lastMessageAt: { $max: '$createdAt' },
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1, '_id.entorno': 1, '_id.estado': 1 } },
      {
        $project: {
          _id: 0,
          year: '$_id.year',
          month: '$_id.month',
          entorno: '$_id.entorno',
          estado: '$_id.estado',
          period: {
            $concat: [
              { $toString: '$_id.year' },
              '-',
              {
                $cond: [
                  { $lt: ['$_id.month', 10] },
                  { $concat: ['0', { $toString: '$_id.month' }] },
                  { $toString: '$_id.month' },
                ],
              },
            ],
          },
          count: 1,
          firstMessageAt: 1,
          lastMessageAt: 1,
        },
      },
    ]);

    const currentMonthFilter: Record<string, unknown> = {
      createdAt: { $gte: startOfMonth, $lt: startOfNextMonth },
      ...matchFilter,
    };

    const currentMonthByEntornoRaw = await this.messageModel.aggregate([
      { $match: currentMonthFilter },
      {
        $group: {
          _id: '$entorno',
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      {
        $project: {
          _id: 0,
          entorno: '$_id',
          count: 1,
        },
      },
    ]);

    const currentMonthByEntorno = currentMonthByEntornoRaw.map(
      (item: { entorno: string; count: number }) => ({
        ...item,
        remaining: monthlyQuota === null ? null : Math.max(monthlyQuota - item.count, 0),
      }),
    );

    const total = byMonth.reduce((acc: number, item: { count: number }) => acc + item.count, 0);

    return dataResponseSuccess(
      {
        data: {
          timezone,
          monthlyQuota,
          entorno: entorno ?? null,
          estado: estado ?? null,
          currentMonth: {
            startOfMonth,
            startOfNextMonth,
            byEntorno: currentMonthByEntorno,
          },
          byMonth,
          total,
        },
      },
      { message: 'Conteo mensual de SMS obtenido exitosamente' },
    );
  }

  /**
   * Obtiene información de seguimiento de un mensaje por su ID
   */
  async getMessageById(messageId: string): Promise<ResponseDTO<MessageStatusInfo>> {
    const message = await this.messageModel.findById(messageId).lean().exec();

    if (!message) {
      throw new NotFoundException('Mensaje no encontrado');
    }

    return dataResponseSuccess(
      { data: this.toMessageStatusPayload(message) },
      { message: 'Mensaje obtenido exitosamente' },
    );
  }

  /**
   * Lista los mensajes guardados con filtros opcionales
   */
  async listMessages(queryDto: ListMessagesQueryDTO): Promise<ResponseDTO<any>> {
    const {
      tipo,
      estado,
      errorCodigo,
      numero,
      aplicacion,
      entorno,
      page = 1,
      limit = 10,
    } = queryDto;

    const filter: Record<string, unknown> = {};
    if (tipo !== undefined) filter['destino.tipo'] = tipo;
    if (estado !== undefined) filter.estado = estado;
    if (errorCodigo !== undefined) filter['error.codigo'] = errorCodigo;
    if (numero) filter['destino.numero'] = { $regex: this.escapeRegex(numero), $options: 'i' };
    if (aplicacion)
      filter['origen.aplicacion'] = { $regex: this.escapeRegex(aplicacion), $options: 'i' };
    if (entorno !== undefined) filter.entorno = entorno;

    const skip = (page - 1) * limit;

    const [messages, total] = await Promise.all([
      this.messageModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean().exec(),
      this.messageModel.countDocuments(filter),
    ]);

    const formattedMessages = messages
      .filter((msg: any) => msg.origen && msg.destino)
      .map((msg: any) => this.toMessagePayload(msg));

    return dataResponseSuccess(
      {
        data: formattedMessages,
        pagination: {
          total,
          page,
          size: limit,
        },
      },
      { message: 'Mensajes obtenidos exitosamente' },
    );
  }
}
