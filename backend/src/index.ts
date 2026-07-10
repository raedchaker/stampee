import Fastify from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import {
  validatorCompiler,
  serializerCompiler,
  ZodTypeProvider,
} from "fastify-type-provider-zod";
import { messagesRoute } from "./routes/messages.route.js";

export const MAX_TOTAL_SIZE = 256 * 1024 * 1024; // 256MB
export const MAX_FILES = 10;

const app = Fastify({
  logger: true,
});

app.setValidatorCompiler(validatorCompiler);
app.setSerializerCompiler(serializerCompiler);

const fastify = app.withTypeProvider<ZodTypeProvider>();

await fastify.register(cors, {
  origin: true,
});

app.register(multipart, {
  limits: {
    files: 10,
    fileSize: MAX_TOTAL_SIZE,
  },
});

app.register(messagesRoute);

fastify.get("/health", async () => {
  return { status: "ok", timestamp: new Date().toISOString() };
});

fastify.get("/api/hello", async () => {
  return { message: "Hello World from Stampee!" };
});

const start = async () => {
  try {
    const port = parseInt(process.env.PORT || "3000", 10);
    const host = process.env.HOST || "0.0.0.0";

    await fastify.listen({ port, host });
    console.log(`Server is running on http://${host}:${port}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();
