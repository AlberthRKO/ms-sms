import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { VersioningType } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configuration } from '../src/config/configuration';
import { ResponseFormatInterceptor } from '../src/common/interceptors/response-format.interceptor';
import { HealthModule } from '../src/modules/health';

describe('Health (e2e)', () => {
  let app: NestFastifyApplication;
  let dependencyServer: Server;
  let dependencyStatus = 200;
  const mongo = {
    readyState: 1,
    model: jest.fn(),
    db: { admin: () => ({ ping: jest.fn().mockResolvedValue({ ok: 1 }) }) },
  };
  const previousMongoUrl = process.env.ENV_MONGO_DB_URL;
  const previousHealthUrl = process.env.ENV_SERVICE_MS_LOGS_HEALTH_URL;

  beforeAll(async () => {
    dependencyServer = createServer((_incoming, outgoing) => {
      outgoing.writeHead(dependencyStatus, { 'content-type': 'application/json' });
      outgoing.end(JSON.stringify({ status: dependencyStatus === 200 ? 'ok' : 'degraded' }));
    });
    await new Promise<void>((resolve) => dependencyServer.listen(0, '127.0.0.1', resolve));
    const address = dependencyServer.address() as AddressInfo;
    process.env.ENV_MONGO_DB_URL = 'mongodb://127.0.0.1:27017/test';
    process.env.ENV_SERVICE_MS_LOGS_HEALTH_URL = `http://127.0.0.1:${address.port}/health/ready`;

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, load: [configuration] }), HealthModule],
      providers: [{ provide: 'TestMongoConnection', useValue: mongo }],
    }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalInterceptors(new ResponseFormatInterceptor(app.get(Reflector)));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await new Promise<void>((resolve, reject) =>
      dependencyServer.close((error) => (error ? reject(error) : resolve())),
    );
    if (previousMongoUrl === undefined) delete process.env.ENV_MONGO_DB_URL;
    else process.env.ENV_MONGO_DB_URL = previousMongoUrl;
    if (previousHealthUrl === undefined) delete process.env.ENV_SERVICE_MS_LOGS_HEALTH_URL;
    else process.env.ENV_SERVICE_MS_LOGS_HEALTH_URL = previousHealthUrl;
  });

  it('live responde el contrato de la librería sin sobre de negocio', async () => {
    const response = await request(app.getHttpServer()).get('/health/live').expect(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('ready comprueba MongoDB y la variable requerida', async () => {
    const response = await request(app.getHttpServer()).get('/health/ready').expect(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.checks).toEqual(
      expect.arrayContaining([expect.objectContaining({ status: 'ok' })]),
    );
    mongo.readyState = 0;
    try {
      const failed = await request(app.getHttpServer()).get('/health/ready').expect(503);
      expect(failed.body.status).toBe('degraded');
    } finally {
      mongo.readyState = 1;
    }
  });

  it('dependencies/internal usa la URL y respeta HTTP 200/503', async () => {
    const healthy = await request(app.getHttpServer())
      .get('/health/dependencies/internal')
      .expect(200);
    expect(healthy.body.checks).toEqual(
      expect.arrayContaining([expect.objectContaining({ service: 'ms-logs', status: 'ok' })]),
    );
    dependencyStatus = 503;
    try {
      const failed = await request(app.getHttpServer())
        .get('/health/dependencies/internal')
        .expect(503);
      expect(failed.body.checks).toEqual(
        expect.arrayContaining([expect.objectContaining({ service: 'ms-logs', status: 'down' })]),
      );
    } finally {
      dependencyStatus = 200;
    }
  });

  it('dependencies/external no tiene checks configurados', async () => {
    const response = await request(app.getHttpServer())
      .get('/health/dependencies/external')
      .expect(200);
    expect(response.body.checks).toEqual([]);
  });
});
