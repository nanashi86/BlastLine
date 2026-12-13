const INDENT_STEP_PX = 24;
const MARGIN_LEFT = /(?:^|;)\s*margin-left\s*:\s*(-?[\d.]+)\s*(px|pt|in|cm)?/i;
const PIXELS_PER_UNIT: Record<string, number> = { px: 1, pt: 96 / 72, in: 96, cm: 96 / 2.54 };

/** Moves a block's left margin one step. Word indents arrive in pt or in, so everything becomes px. */
export function shiftIndent(style: string | null, direction: 1 | -1) {
  const match = MARGIN_LEFT.exec(style ?? "");
  const current = match ? Number(match[1]) * PIXELS_PER_UNIT[(match[2] ?? "px").toLowerCase()] : 0;
  const next = Math.max(0, Math.round(current + direction * INDENT_STEP_PX));
  const rest = (style ?? "")
    .split(";")
    .map((rule) => rule.trim())
    .filter((rule) => rule && !/^margin-left\s*:/i.test(rule));
  if (next > 0) rest.push(`margin-left: ${next}px`);
  return rest.join("; ") || null;
}
