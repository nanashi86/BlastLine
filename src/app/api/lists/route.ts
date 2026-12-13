import { NextResponse } from "next/server";
import { z } from "zod";
import { getServices } from "@/lib/services";
import { handle, readJson } from "../_respond";

const schema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, "Name the list."),
  table: z.object({ columns: z.array(z.string()), rows: z.array(z.record(z.string(), z.string())) }),
});

export const POST = (request: Request) =>
  handle(async () => {
    const id = getServices().store.saveList(await readJson(request, schema));
    return NextResponse.json({ id });
  });
