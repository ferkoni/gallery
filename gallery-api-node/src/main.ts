import 'reflect-metadata';
import './load-env.js';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import { configureApp } from "./configure-app.js";
import type { Env } from './config/env.schema.js';

const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
app.enableShutdownHooks();
configureApp(app);
await app.listen(app.get(ConfigService<Env, true>).get('PORT', { infer: true }), '127.0.0.1');
