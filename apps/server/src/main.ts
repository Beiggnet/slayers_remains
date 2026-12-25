import 'reflect-metadata';
import type { Server as HttpServer } from 'node:http';
import { matchMaker, Server as GameServer } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { GAME_ROOM, STATUS_ROOM } from '@slayers-remains/shared';
import { AppModule } from './app.module.js';
import { readEnv } from './env.js';
import { GameRoom } from './rooms/game/game.room.js';
import { StatusRoom } from './rooms/status.room.js';

const env = readEnv();

// Better Auth lit lui-même le corps des requêtes ; son module réactive l'analyse pour les autres routes.
const app = await NestFactory.create(AppModule, { bodyParser: false });
app.setGlobalPrefix('api');
await app.init();

// Colyseus autorise par défaut toutes les origines, y compris sur les routes de NestJS.
matchMaker.controller.getCorsHeaders = () => ({ 'Access-Control-Allow-Origin': env.webOrigin });

// Colyseus partage le serveur HTTP de NestJS et lui laisse les routes qu'il ne connaît pas.
const gameServer = new GameServer({
  greet: false,
  transport: new WebSocketTransport({ server: app.getHttpServer() as HttpServer }),
});
gameServer.define(STATUS_ROOM, StatusRoom);
gameServer.define(GAME_ROOM, GameRoom);
gameServer.onShutdown(() => app.close());

await gameServer.listen(env.port);
new Logger('Bootstrap').log(`Serveur prêt sur le port ${env.port}`);
