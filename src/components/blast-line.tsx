import { Check } from "lucide-react";
import { PlaneMark } from "@/components/brand";
import { cn } from "@/lib/utils";

export interface LineStep {
  label: string;
  done: boolean;
}

/**
 * The flight path under the header. Before a send, each leg is labeled with a part of the
 * draft, and the plane flies one leg per finished part. During a send, it tracks real progress.
 */
export function BlastLine({ progress, caption, sending, steps = [] }: { progress: number; caption: string; sending: boolean; steps?: LineStep[] }) {
  const percent = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  const current = steps.findIndex((step) => !step.done);
  const showSteps = !sending && steps.length > 0;
  return (
    <div className="border-b border-line bg-surface">
      <div className={cn("mx-auto flex max-w-[1280px] items-center gap-3 px-4", showSteps ? "h-10 sm:h-11" : "h-7")}>
        <p className="w-[170px] shrink-0 truncate text-xs text-muted" aria-live="polite">{caption}</p>
        <div className="relative mr-4 flex-1 self-stretch">
          <div
            role="progressbar"
            aria-label={sending ? "Send progress" : "Draft readiness"}
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className={cn("absolute inset-x-0 h-4", showSteps ? "top-1" : "top-1/2 -translate-y-1/2")}
          >
            <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 border-t border-dashed border-line" />
            <div className="line-fill absolute left-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-brand" style={{ width: `${percent}%` }} />
            <div className="line-plane absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: `${percent}%` }}>
              <PlaneMark className="size-4" />
            </div>
          </div>
          {showSteps && (
            <ol aria-label="Steps" className="absolute inset-x-0 bottom-1 hidden sm:flex">
              {steps.map((step, index) => (
                <li
                  key={step.label}
                  className={cn(
                    "flex flex-1 items-center justify-center gap-1 text-[11px] [&_svg]:size-3",
                    step.done ? "text-ink" : index === current ? "font-semibold text-ink" : "text-muted",
                  )}
                >
                  {step.done && <Check aria-hidden className="text-accent-text" />}
                  {step.label}
                  <span className="sr-only">{step.done ? ", done" : index === current ? ", next" : ""}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
