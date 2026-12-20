import { createServer } from "./server.js";

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? "0.0.0.0";
const CORS_ORIGIN = process.env.CORS_ORIGIN ?? true;

async function main() {
  const { app } = await createServer({
    port: PORT,
    host: HOST,
    corsOrigin: CORS_ORIGIN,
    logger: true,
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Shutting down SyncRoom server");
    await app.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ port: PORT, host: HOST });
}

main().catch((err) => {
  process.stderr.write(`Fatal server error: ${String(err)}\n`);
  process.exit(1);
});
