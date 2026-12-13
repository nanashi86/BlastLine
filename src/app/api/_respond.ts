import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";

export const fail = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

/** Keeps every route's error shape the same: { error: string }. */
export async function handle(run: () => Promise<Response> | Response) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ZodError) return fail(error.issues[0]?.message ?? "That request wasn't valid.");
    return fail(error instanceof Error ? error.message : "Something went wrong.");
  }
}

export const readJson = async <T,>(request: Request, schema: ZodType<T>) => schema.parse(await request.json());
