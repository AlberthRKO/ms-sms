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
