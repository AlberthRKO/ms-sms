import { VersioningType } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppController } from '../src/app.controller';
import { AppService } from '../src/app.service';
import { ResponseFormatInterceptor } from '../src/common/interceptors/response-format.interceptor';
import { configuration } from '../src/config/configuration';
import { SmsController } from '../src/modules/sms/sms.controller';
import { SmsService } from '../src/modules/sms/sms.service';

describe('Rutas de negocio (e2e)', () => {
  let app: NestFastifyApplication;
  const businessResponse = {
    error: false,
    message: 'Respuesta exitosa',
    response: { data: { total: 0 } },
    status: 200,
  };
  const smsService = {
    getMessageHealth: jest.fn().mockResolvedValue(businessResponse),
    listMessages: jest.fn().mockResolvedValue(businessResponse),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, load: [configuration] })],
      controllers: [AppController, SmsController],
      providers: [AppService, { provide: SmsService, useValue: smsService }],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalInterceptors(new ResponseFormatInterceptor(app.get(Reflector)));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => app?.close());

  it('conserva el ping y su contrato de respuesta', async () => {
    const response = await request(app.getHttpServer()).get('/ping').expect(200);
    expect(response.body.response.data.nameApp).toBe('ms-sms-v2');
    expect(response.body.error).toBe(false);
  });

  it('conserva la salud operativa de mensajes y el listado SMS', async () => {
    const health = await request(app.getHttpServer()).get('/v1/sms/messages/health').expect(200);
    expect(health.body).toEqual(businessResponse);

    const list = await request(app.getHttpServer()).get('/v1/sms/messages').expect(200);
    expect(list.body).toEqual(businessResponse);
  });

  it('retira el alias GET /health', async () => {
    await request(app.getHttpServer()).get('/health').expect(404);
  });
});
