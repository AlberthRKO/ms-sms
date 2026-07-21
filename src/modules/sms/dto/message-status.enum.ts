export enum MessageType {
  CODE = 'codigo', // SMS con código
  INFO = 'informativo', // Mensaje informativo
}

export enum MessageStatus {
  PENDING = 'pendiente', // Pendiente de envío
  SENT = 'enviado', // Enviado correctamente
  FAILED = 'fallido', // Falló el envío
  EXPIRED = 'expirado', // Pendiente sin confirmación a tiempo
}

/** Códigos de error detectables desde el microservicio */
export enum MessageErrorCode {
  WS_NO_CLIENTS = 'WS_NO_CLIENTS',
  TIMEOUT = 'TIMEOUT',
  FALLIDO_REPORTADO = 'FALLIDO_REPORTADO',
}

/** Quién registró el error en el documento */
export enum MessageErrorOrigen {
  MS_SMS = 'ms-sms',
  SISTEMA = 'sistema',
}

/** Entorno desde el que la aplicación cliente envía el SMS (dev, prod, etc.) */
export enum Entorno {
  DEV = 'dev',
  PROD = 'prod',
  STAGE = 'stage',
}

export const MESSAGE_TYPE_LABELS: Record<MessageType, string> = {
  [MessageType.CODE]: 'SMS con código',
  [MessageType.INFO]: 'Mensaje informativo',
};

export const MESSAGE_STATUS_LABELS: Record<MessageStatus, string> = {
  [MessageStatus.PENDING]: 'Pendiente',
  [MessageStatus.SENT]: 'Enviado',
  [MessageStatus.FAILED]: 'Fallido',
  [MessageStatus.EXPIRED]: 'Expirado',
};

export const MESSAGE_ERROR_CODE_LABELS: Record<MessageErrorCode, string> = {
  [MessageErrorCode.WS_NO_CLIENTS]: 'Problema con la conexión al centro de mensajería',
  [MessageErrorCode.TIMEOUT]: 'El mensaje no fue enviado a tiempo por el centro de mensajería',
  [MessageErrorCode.FALLIDO_REPORTADO]:
    'El mensaje falló y fue reportado por el centro de mensajería',
};
