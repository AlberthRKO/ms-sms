import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';
import { Messages } from './dto/sms.interface';
import { Logger } from '@nestjs/common';

@WebSocketGateway({ cors: { origin: '*' } })
export class SmsGateway {
  private readonly logger = new Logger(SmsGateway.name);

  @WebSocketServer()
  server: Server;

  /**
   * Indica si hay al menos un cliente WebSocket conectado
   */
  hasConnectedClients(): boolean {
    const sockets = this.server?.sockets?.sockets;
    return !!sockets && sockets.size > 0;
  }

  /**
   * Emite el evento cuando se crea un nuevo mensaje
   * La app externa escucha este evento para enviar el SMS
   * @returns true si se emitió a al menos un cliente conectado
   */
  emitSendMessage(payload: Messages): boolean {
    if (!this.hasConnectedClients()) {
      this.logger.warn(
        `No hay clientes WebSocket conectados. No se emite 'send-message' - App: ${payload.origen?.aplicacion || 'N/A'}, Destino: ${payload.destino?.numero || 'N/A'}`,
      );
      return false;
    }

    this.logger.log(
      `Emitiendo evento 'send-message' - Tipo: ${payload.destino?.tipo || 'N/A'}, App: ${payload.origen?.aplicacion || 'N/A'}, Destino: ${payload.destino?.numero || 'N/A'}`,
    );
    this.server.emit('send-message', payload);
    return true;
  }

  /**
   * Emite el evento cuando se actualiza el estado de un mensaje
   */
  emitStatusUpdate(payload: Messages) {
    this.logger.log(
      `Emitiendo evento 'send-message-status' - ID: ${payload._id || 'N/A'}, Estado: ${payload.estado || 'N/A'}`,
    );
    this.server.emit('send-message-status', payload);
  }
}
