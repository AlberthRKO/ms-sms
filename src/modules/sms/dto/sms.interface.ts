import {
  MessageErrorCode,
  MessageErrorOrigen,
  MessageStatus,
  MessageType,
} from './message-status.enum';

export interface MessageErrorInfo {
  codigo: MessageErrorCode;
  mensaje: string;
  origen: MessageErrorOrigen;
}

export interface Messages {
  _id?: string;
  origen?: {
    aplicacion: string;
    modulo: string;
    numero: string;
  };
  destino?: {
    numero: string;
    mensaje: string;
    fichero: boolean;
    tipo: MessageType;
    usuario?: {
      ci: string;
      nombreCompleto: string;
    };
  };
  estado?: MessageStatus;
  entorno?: string;
  error?: MessageErrorInfo;
  emitidoEn?: Date;
  procesadoEn?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Payload reducido para consulta de estado por ID (sin texto del SMS ni datos de usuario) */
export interface MessageStatusInfo {
  _id: string;
  estado: MessageStatus;
  error?: MessageErrorInfo;
  emitidoEn?: Date;
  procesadoEn?: Date;
  createdAt?: Date;
  destino: {
    numero: string;
    tipo: MessageType;
  };
}
