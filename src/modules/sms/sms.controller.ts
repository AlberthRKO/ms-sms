import { Controller, Post, Body, Get, Query } from '@nestjs/common';
import { SmsService } from './sms.service';
import {
  SendMessageTextDTO,
  UpdateMessageStatusDTO,
  ListMessagesQueryDTO,
  MonthlyCountQueryDTO,
} from './dto/sms.input.dto';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { VersionDescription } from 'fiscalia_bo-nest-helpers/dist/decorators/controller.decorator';
import { ResponseDTO } from 'fiscalia_bo-nest-helpers/dist/dto/response.dto';
import { Messages } from './dto/sms.interface';

@ApiTags('SMS SERVICES')
@Controller('sms')
export class SmsController {
  constructor(private readonly someService: SmsService) {}

  @Post('send-message')
  @VersionDescription('1', 'Crear y enviar mensaje SMS')
  @ApiOperation({
    summary: 'Enviar mensaje SMS',
    description:
      'Crea un mensaje SMS (tipo "Codigo" o "Informativo") y emite evento WebSocket "send-message". NO emite evento de estado automáticamente.',
  })
  async sendMessage(@Body() InputDto: SendMessageTextDTO): Promise<ResponseDTO<Messages>> {
    return this.someService.sendMessageByPhone(InputDto);
  }

  @Post('send-message/status')
  @VersionDescription('1', 'Actualizar estado de mensaje enviado')
  @ApiOperation({
    summary: 'Actualizar estado del mensaje',
    description:
      'La app externa llama este endpoint después de enviar el SMS para actualizar el estado ("Pendiente", "Enviado", "Fallido"). SOLO aquí se emite "send-message-status".',
  })
  async updateMessageStatus(
    @Body() inputDto: UpdateMessageStatusDTO,
  ): Promise<ResponseDTO<Messages>> {
    return this.someService.updateMessageStatus(inputDto);
  }

  @Get('messages/monthly-count')
  @VersionDescription('1', 'Contar SMS registrados por mes')
  @ApiOperation({
    summary: 'Conteo mensual de SMS',
    description:
      'Agrupa los mensajes en BD por mes, entorno y estado (America/La_Paz). Filtros opcionales: entorno y estado. Si se omiten, cuenta todos.',
  })
  async getMonthlyMessageCounts(
    @Query() queryDto: MonthlyCountQueryDTO,
  ): Promise<ResponseDTO<any>> {
    return this.someService.getMonthlyMessageCounts({
      entorno: queryDto.entorno,
      estado: queryDto.estado,
    });
  }

  @Get('messages')
  @VersionDescription('1', 'Listar mensajes guardados')
  @ApiOperation({
    summary: 'Listar mensajes',
    description:
      'Obtiene la lista de mensajes guardados con filtros opcionales (tipo, estado, número, aplicación) y paginación',
  })
  async listMessages(@Query() queryDto: ListMessagesQueryDTO): Promise<ResponseDTO<any>> {
    return this.someService.listMessages(queryDto);
  }
}
