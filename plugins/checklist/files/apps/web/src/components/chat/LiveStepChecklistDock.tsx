import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, OrchestrationV2PlanArtifact, RunId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  XIcon,
} from "lucide-react";
import { memo, useState } from "react";

import { tickTextContent } from "~/lib/tickTextContent";
import { cn } from "~/lib/utils";
import { deriveLiveStepChecklist, type LiveChecklistStep } from "./liveStepChecklist";
import { formatWorkingTimerNow } from "./TimelineWorkGroupRows.logic";

function FourDotActiveSpinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-grid size-3.5 shrink-0 grid-cols-2 grid-rows-2 place-items-center gap-0.5"
    >
      <span className="size-1 rounded-full bg-foreground/95" />
      <span className="size-1 rounded-full bg-foreground/70" />
      <span className="size-1 rounded-full bg-foreground/45" />
      <span className="size-1 rounded-full bg-foreground/70" />
    </span>
  );
}

function StepStatusIcon({ status }: { readonly status: LiveChecklistStep["status"] }) {
  if (status === "running") {
    return <FourDotActiveSpinner />;
  }
  if (status === "completed") {
    return <CheckCircle2Icon aria-hidden="true" className="size-3.5 shrink-0 text-success" />;
  }
  return (
    <span
      aria-hidden="true"
      className="inline-block size-3.5 shrink-0 rounded-full border border-muted-foreground/55"
    />
  );
}

export const LiveStepChecklistDock = memo(function LiveStepChecklistDock({
  environmentId,
  threadKey,
  plans,
  visibleTurnItems,
  latestRunId,
  isWorking,
  hasPendingNewUserMessage = false,
  activeTurnStartedAt,
  providerStartingLabel,
  workspaceRoot,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadKey: string;
  readonly plans: ReadonlyArray<OrchestrationV2PlanArtifact>;
  readonly visibleTurnItems: ReadonlyArray<ThreadStructureVisibleTurnItem>;
  readonly latestRunId: RunId | null;
  readonly isWorking: boolean;
  readonly hasPendingNewUserMessage?: boolean;
  readonly activeTurnStartedAt: string | null;
  readonly providerStartingLabel?: string | null;
  readonly workspaceRoot?: string;
}) {
  const gt = useGT();
  const [activityOpen, setActivityOpen] = useState(false);
  const [checklistCollapsedKey, setChecklistCollapsedKey] = useState<string | null>(null);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  const snapshot = deriveLiveStepChecklist({
    plans,
    visibleTurnItems,
    latestRunId,
    isWorking,
    hasPendingNewUserMessage,
    providerStartingLabel: providerStartingLabel ?? null,
    ...(workspaceRoot ? { workspaceRoot } : {}),
  });

  if (!snapshot) return null;

  const instanceKey = `${threadKey}:${snapshot.planKey ?? String(latestRunId ?? "active")}`;
  if (!snapshot.isWorking && dismissedKey === instanceKey) {
    return null;
  }

  const isChecklistCollapsed = checklistCollapsedKey === instanceKey && snapshot.steps.length > 0;
  const hasSteps = snapshot.steps.length > 0;
  const hasActivityDetails = snapshot.recentActivities.length > 0;

  return (
    <div data-testid="live-step-checklist-dock" className="mb-2 flex flex-col gap-1.5">
      {/* Antigravity-style Live Step Checklist Card */}
      {hasSteps ? (
        <div
          data-testid="live-step-checklist-card"
          className="group/checklist relative rounded-xl border border-border/80 bg-card/85 px-4 py-3 shadow-xs backdrop-blur-md"
        >
          {/* Subtle top-right collapse & dismiss actions */}
          <div className="absolute top-2 right-2 flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/checklist:opacity-100">
            <button
              type="button"
              aria-label={isChecklistCollapsed ? gt`展开步骤清单` : gt`折叠步骤清单`}
              onClick={() =>
                setChecklistCollapsedKey((prev) => (prev === instanceKey ? null : instanceKey))
              }
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
            >
              {isChecklistCollapsed ? (
                <ChevronRightIcon className="size-3.5" />
              ) : (
                <ChevronDownIcon className="size-3.5" />
              )}
            </button>
            {!snapshot.isWorking ? (
              <button
                type="button"
                aria-label={gt`关闭步骤清单`}
                onClick={() => setDismissedKey(instanceKey)}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
              >
                <XIcon className="size-3.5" />
              </button>
            ) : null}
          </div>

          {isChecklistCollapsed ? (
            <button
              type="button"
              onClick={() => setChecklistCollapsedKey(null)}
              className="flex w-full cursor-pointer items-center gap-2.5 pr-12 text-left text-sm text-foreground/90"
            >
              {snapshot.isWorking ? (
                <FourDotActiveSpinner />
              ) : (
                <CheckCircle2Icon aria-hidden="true" className="size-3.5 shrink-0 text-success" />
              )}
              <span className="min-w-0 flex-1 truncate font-medium">
                <T>
                  执行步骤 · <Var>{snapshot.completedCount}</Var>/<Var>{snapshot.totalCount}</Var>{" "}
                  已完成
                </T>
              </span>
            </button>
          ) : (
            <ol aria-label={gt`当前执行步骤`} className="max-h-60 space-y-2.5 overflow-y-auto pr-6">
              {snapshot.steps.map((step) => (
                <li
                  key={step.id}
                  data-step-status={step.status}
                  className="flex items-center gap-3 text-sm leading-snug"
                >
                  <StepStatusIcon status={step.status} />
                  <span
                    className={cn(
                      "min-w-0 flex-1 break-words",
                      step.status === "running"
                        ? "font-medium text-foreground"
                        : step.status === "completed"
                          ? "text-muted-foreground"
                          : "text-foreground/85",
                    )}
                  >
                    {step.text}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : null}

      {/* Bottom Live Activity Focus Strip ("Reading 120_PivotRouterEval.ts  42s >") */}
      {snapshot.currentActivityLabel ? (
        <div className="px-1">
          <button
            type="button"
            data-testid="live-step-activity-strip"
            aria-expanded={hasActivityDetails ? activityOpen : undefined}
            disabled={!hasActivityDetails}
            onClick={() => {
              if (hasActivityDetails) setActivityOpen((prev) => !prev);
            }}
            className={cn(
              "inline-flex max-w-full items-center gap-2 rounded-md py-0.5 text-left text-xs text-muted-foreground transition-colors",
              hasActivityDetails && "cursor-pointer hover:text-foreground",
            )}
          >
            {!hasSteps && snapshot.isWorking ? <FourDotActiveSpinner /> : null}
            <span className="min-w-0 truncate">{snapshot.currentActivityLabel}</span>
            {snapshot.isWorking && activeTurnStartedAt ? (
              <span
                ref={tickTextContent(
                  () => formatWorkingTimerNow(activeTurnStartedAt, environmentId),
                  true,
                )}
                className="shrink-0 tabular-nums text-muted-foreground/80"
              />
            ) : null}
            {hasActivityDetails ? (
              activityOpen ? (
                <ChevronDownIcon className="size-3 shrink-0 opacity-70" />
              ) : (
                <ChevronRightIcon className="size-3 shrink-0 opacity-70" />
              )
            ) : null}
          </button>

          {activityOpen && hasActivityDetails ? (
            <div
              data-testid="live-step-activity-details"
              className="mt-1.5 rounded-lg border border-border/70 bg-card/70 px-3 py-2 text-2xs"
            >
              <ul className="space-y-1">
                {snapshot.recentActivities.map((item) => (
                  <li key={item.id} className="flex items-center gap-2 text-muted-foreground">
                    {item.status === "running" ? (
                      <span className="size-1.5 shrink-0 rounded-full bg-info" />
                    ) : item.status === "failed" ? (
                      <CircleAlertIcon className="size-3 shrink-0 text-error" />
                    ) : (
                      <CheckCircle2Icon className="size-3 shrink-0 text-success/80" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
