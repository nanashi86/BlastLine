import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getServices } from "@/lib/services";
import { fail, handle } from "../_respond";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** Takes one image as the raw request body and returns its permanent address. */
export const POST = (request: Request) =>
  handle(async () => {
    const mime = (request.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!IMAGE_TYPES.has(mime)) return fail("Use a PNG, JPG, GIF, or WebP image.", 415);
    const data = Buffer.from(await request.arrayBuffer());
    if (data.length === 0) return fail("That image is empty.");
    if (data.length > MAX_IMAGE_BYTES) return fail("That image is over 10 MB. Compress it and try again.", 413);
    const hash = createHash("sha256").update(data).digest("hex").slice(0, 32);
    getServices().store.putImage(hash, mime, data);
    return NextResponse.json({ id: hash, url: `/api/assets/${hash}` });
  });
