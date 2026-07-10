import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { pipeline } from 'stream/promises';
import { MAX_FILES, MAX_TOTAL_SIZE } from '../index.js';

const messageSchema = z.object({
  subject: z.string().min(1).max(200),
  body: z.string().min(1),
  recipients: z.preprocess(
    (value) => {
      if (typeof value === "string") {
        try {
          return JSON.parse(value);
        } catch {
          return value;
        }
      }
      return value;
    },
    z
    .array(z.email())
    .min(1)
    .transform((emails) => [
      ...new Set(emails.map((email) => email.toLowerCase())),
    ]),
  ),
});

const UPLOAD_DIR = path.join(process.cwd(), 'private_uploads');

const allowedMimeTypes = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'image/png',
  'image/jpeg'
]);

const allowedExtensions = new Set([
  '.pdf',
  '.docx',
  '.xlsx',
  '.pptx',
  '.txt',
  '.png',
  '.jpg',
  '.jpeg'
]);

function sanitizeFilename(filename: string) {
  return path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
}

async function ensureUploadDir() {
  await fs.promises.mkdir(UPLOAD_DIR, {
    recursive: true,
    mode: 0o700
  });
}

export async function messagesRoute(app: FastifyInstance) {
  app.post('/messages', async (request, reply) => {
    await ensureUploadDir();

    const fields: Record<string, unknown> = {};
    const recipients: string[] = [];

    const attachments: Array<{
      originalName: string;
      storedName: string;
      path: string;
      mimetype: string;
      size: number;
    }> = [];

    let totalSize = 0;

    for await (const part of request.parts()) {
      if (part.type === 'file') {
        if (attachments.length >= MAX_FILES) {
          return reply.code(400).send({
            error: 'Maximum 10 files allowed per message'
          });
        }

        const originalName = sanitizeFilename(part.filename);
        const extension = path.extname(originalName).toLowerCase();

        if (
          !allowedMimeTypes.has(part.mimetype) ||
          !allowedExtensions.has(extension)
        ) {
          return reply.code(400).send({
            error: `Unsupported file type: ${originalName}`
          });
        }

        const storedName = `${crypto.randomUUID()}${extension}`;
        const filePath = path.join(UPLOAD_DIR, storedName);

        let fileSize = 0;

        part.file.on('data', (chunk) => {
          fileSize += chunk.length;
          totalSize += chunk.length;

          if (totalSize > MAX_TOTAL_SIZE) {
            part.file.destroy(
              new Error('Total attachment size exceeds 256MB')
            );
          }
        });

        try {
          await pipeline(part.file, fs.createWriteStream(filePath, {
            mode: 0o600
          }));
        } catch {
          return reply.code(400).send({
            error: 'Total combined file size must not exceed 256MB'
          });
        }

        attachments.push({
          originalName,
          storedName,
          path: filePath,
          mimetype: part.mimetype,
          size: fileSize
        });
      } else {
        if (part.fieldname === 'recipients') {
          recipients.push(String(part.value));
        } else {
          fields[part.fieldname] = part.value;
        }
      }
    }

    fields.recipients = recipients;

    const result = messageSchema.safeParse(fields);

    if (!result.success) {
      return reply.code(400).send({
        error: 'Validation failed',
        details: result.error.format()
      });
    }

    return reply.code(201).send({
      message: 'Message accepted',
      data: {
        subject: result.data.subject,
        body: result.data.body,
        recipients: result.data.recipients,
        attachments: attachments.map((file) => ({
          originalName: file.originalName,
          mimetype: file.mimetype,
          size: file.size
        }))
      }
    });
  });
}