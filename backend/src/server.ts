import { createApp } from './app.js';
import { config } from './config.js';
import { db } from './db.js';

const server = createApp().listen(config.PORT, config.BIND_HOST, () => {
  console.log('Classroom API listening on %s:%d', config.BIND_HOST, config.PORT);
});
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;

function stop() {
  const deadline = setTimeout(() => { server.closeAllConnections(); }, 8_000);
  deadline.unref();
  server.close(async () => {
    clearTimeout(deadline);
    await db.$disconnect();
  });
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
