import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, PivotRouterDecisionRecord } from "@t3tools/contracts";
import { T, useMessages, Var } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, RouteIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { TIER_SHORT_LABEL, tierBadgeClass } from "./pivotRoutingClient";

export interface InlineRouterFeedbackBarProps {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: string | null;
  readonly isWorking: boolean;
  readonly refreshKey?: number;
}

export function InlineRouterFeedbackBar({
  environmentId,
  threadId,
  isWorking,
  refreshKey = 0,
}: InlineRouterFeedbackBarProps) {
  const m = useMessages();
  const targetKey = `${environmentId ?? ""}:${threadId ?? ""}`;
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey);
  const [record, setRecord] = useState<PivotRouterDecisionRecord | null>(null);
  const [submitting, setSubmitting] = useState<"too_weak" | "just_right" | "too_expensive" | null>(
    null,
  );
  if (targetKey !== prevTargetKey) {
    setPrevTargetKey(targetKey);
    setRecord(null);
    setSubmitting(null);
  }

  const canSubmitFeedback = useAtomValue(
    serverEnvironment.pivotRouterSubmitFeedback.permissionAtom(environmentId),
  );
  const mountedRef = useRef(true);
  const targetKeyRef = useRef(targetKey);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks component mount lifetime and latest targetKey for in-flight RPC callbacks
  useEffect(() => {
    mountedRef.current = true;
    targetKeyRef.current = targetKey;
    return () => {
      mountedRef.current = false;
    };
  }, [targetKey]);

  const latestCmd = useAtomCommand(serverEnvironment.pivotRouterLatestForThread, {
    label: "pivot router latest for thread",
  });
  const feedbackCmd = useAtomCommand(serverEnvironment.pivotRouterSubmitFeedback, {
    label: "pivot router submit feedback",
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetches the latest server router decision when the thread becomes idle or a turn completes.
  useEffect(() => {
    if (!environmentId || !threadId || isWorking || refreshKey < 0) {
      return;
    }
    let cancelled = false;
    void latestCmd({ environmentId, input: { threadId } }).then((res) => {
      if (cancelled) return;
      if (res._tag === "Success") {
        setRecord(res.value);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, threadId, isWorking, refreshKey, latestCmd]);

  if (!environmentId || !threadId || !record) {
    return null;
  }

  const submit = (feedback: "too_weak" | "just_right" | "too_expensive") => {
    if (!canSubmitFeedback || submitting !== null) return;
    const callTargetKey = targetKey;
    setSubmitting(feedback);
    void feedbackCmd({
      environmentId,
      input: { decisionId: record.id, feedback },
    }).then((res) => {
      if (!mountedRef.current || targetKeyRef.current !== callTargetKey) return;
      setSubmitting(null);
      if (res._tag === "Success") {
        setRecord(res.value);
      }
    });
  };

  const isManualShadow = record.labelSource === "manual_selection";
  const isUserVerified = record.labelSource === "user_feedback";

  return (
    <div
      data-testid="inline-router-feedback"
      className="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/50 bg-muted/30 px-2.5 py-1 text-2xs text-muted-foreground"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <RouteIcon className="size-3 shrink-0 text-primary" />
        <span className="font-medium text-foreground">
          {isManualShadow ? <T>手选对照</T> : <T>本轮路由</T>}
        </span>
        <span
          className={cn(
            "rounded border px-1.5 py-0.5 text-3xs font-medium",
            tierBadgeClass(record.predictedTier),
          )}
        >
          {m(TIER_SHORT_LABEL[record.predictedTier])}
        </span>
        {record.resolvedModel ? (
          <span className="max-w-44 truncate font-mono text-3xs text-muted-foreground">
            {record.resolvedModel}
          </span>
        ) : null}
        {isManualShadow && record.goldTier ? (
          <span className="rounded bg-muted px-1.5 py-0.5 text-3xs text-foreground">
            <T>
              实选：<Var>{m(TIER_SHORT_LABEL[record.goldTier])}</Var>
            </T>
          </span>
        ) : null}
        {isUserVerified && record.goldTier ? (
          <span className="rounded bg-muted px-1.5 py-0.5 text-3xs text-foreground">
            <T>
              已标注：<Var>{m(TIER_SHORT_LABEL[record.goldTier])}</Var>
            </T>
          </span>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Button
          data-testid="inline-router-fb-weak"
          size="xs"
          variant="ghost"
          disabled={submitting !== null || !canSubmitFeedback}
          onClick={() => submit("too_weak")}
        >
          <ArrowUpIcon className="size-3 text-destructive" />
          <T>选弱</T>
        </Button>
        <Button
          data-testid="inline-router-fb-ok"
          size="xs"
          variant={
            isUserVerified && record.goldTier === record.predictedTier ? "secondary" : "ghost"
          }
          disabled={submitting !== null || !canSubmitFeedback}
          onClick={() => submit("just_right")}
        >
          <CheckIcon className="size-3 text-primary" />
          <T>合适</T>
        </Button>
        <Button
          data-testid="inline-router-fb-expensive"
          size="xs"
          variant="ghost"
          disabled={submitting !== null || !canSubmitFeedback}
          onClick={() => submit("too_expensive")}
        >
          <ArrowDownIcon className="size-3" />
          <T>选贵</T>
        </Button>
      </div>
    </div>
  );
}
