import { asc, eq } from "drizzle-orm";
import { attachmentChunks, db } from "@/db";

/** Under Cloudflare Durable Object SQLite's 2 MB limit per row. */
const CHUNK = 1_900_000;

/** First chunk goes in attachments.data; call inside the transaction that inserts the row. */
export const splitAttachment = (bytes: Buffer) => ({
  head: bytes.subarray(0, CHUNK),
  rest: Array.from({ length: Math.ceil(Math.max(0, bytes.length - CHUNK) / CHUNK) }, (_, i) =>
    bytes.subarray(CHUNK * (i + 1), CHUNK * (i + 2)),
  ),
});

export const saveAttachmentChunks = (attachmentId: string, rest: Buffer[]) => {
  rest.forEach((data, index) =>
    db
      .insert(attachmentChunks)
      .values({ attachmentId, seq: index + 1, data })
      .run(),
  );
};

export const loadAttachmentData = (attachmentId: string, head: Buffer): Buffer => {
  const rest = db
    .select({ data: attachmentChunks.data })
    .from(attachmentChunks)
    .where(eq(attachmentChunks.attachmentId, attachmentId))
    .orderBy(asc(attachmentChunks.seq))
    .all();
  return rest.length ? Buffer.concat([head, ...rest.map((chunk) => chunk.data)]) : head;
};
