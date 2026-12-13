import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type PivotRouterEvalSummary,
  type PivotRouterExportDatasetResult,
  type PivotRouterUtilityPreference,
} from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BarChart3Icon,
  CheckIcon,
  DownloadIcon,
  FlaskConicalIcon,
  RefreshCwIcon,
  RotateCcwIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { TIER_SHORT_LABEL, tierBadgeClass } from "../pivot/pivotRoutingClient";

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function SmartRouterEvalTab({
  environmentId,
  initialPreference,
}: {
  readonly environmentId: EnvironmentId;
  readonly initialPreference: PivotRouterUtilityPreference;
}) {
  const gt = useGT();
  const m = useMessages();
  const [preference, setPreference] = useState<PivotRouterUtilityPreference>(initialPreference);
  const [summary, setSummary] = useState<PivotRouterEvalSummary | null>(null);
  const [exportInfo, setExportInfo] = useState<PivotRouterExportDatasetResult | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [messageText, setMessageText] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const canSubmitFeedback = useAtomValue(
    serverEnvironment.pivotRouterSubmitFeedback.permissionAtom(environmentId),
  );
  const canRunShadow = useAtomValue(
    serverEnvironment.pivotRouterRunShadowEval.permissionAtom(environmentId),
  );
  const canMaintainLora = useAtomValue(
    serverEnvironment.pivotRouterExportDataset.permissionAtom(environmentId),
  );
  const mountedRef = useRef(true);
  const activeEnvRef = useRef(environmentId);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount lifetime and active environment for in-flight RPC callbacks
  useEffect(() => {
    mountedRef.current = true;
    activeEnvRef.current = environmentId;
    return () => {
      mountedRef.current = false;
    };
  }, [environmentId]);

  const isCurrentTarget = (envId: EnvironmentId) =>
    mountedRef.current && activeEnvRef.current === envId;

  const summaryCmd = useAtomCommand(serverEnvironment.pivotRouterEvalSummary, {
    label: "pivot router eval summary",
  });
  const feedbackCmd = useAtomCommand(serverEnvironment.pivotRouterSubmitFeedback, {
    label: "pivot router submit feedback",
  });
  const shadowCmd = useAtomCommand(serverEnvironment.pivotRouterRunShadowEval, {
    label: "pivot router run shadow eval",
  });
  const exportCmd = useAtomCommand(serverEnvironment.pivotRouterExportDataset, {
    label: "pivot router export dataset",
  });
  const trainCmd = useAtomCommand(serverEnvironment.pivotRouterTrainLora, {
    label: "pivot router train lora",
  });
  const rollbackCmd = useAtomCommand(serverEnvironment.pivotRouterRollbackLora, {
    label: "pivot router rollback lora",
  });

  const loadSummary = (nextPref: PivotRouterUtilityPreference = preference) => {
    const targetEnvId = environmentId;
    setBusyAction("summary");
    setErrorText(null);
    void summaryCmd({
      environmentId: targetEnvId,
      input: { limit: 30, utilityPreference: nextPref },
    }).then((res) => {
      if (!isCurrentTarget(targetEnvId)) return;
      setBusyAction(null);
      if (res._tag === "Success") {
        setSummary(res.value);
      } else {
        setErrorText(errorDisplayMessage(squashAtomCommandFailure(res)));
      }
    });
  };

  const handleFeedback = (
    decisionId: string,
    feedback: "too_weak" | "too_expensive" | "just_right",
  ) => {
    if (!canSubmitFeedback) return;
    const targetEnvId = environmentId;
    setBusyAction(`fb:${decisionId}`);
    setErrorText(null);
    setMessageText(null);
    void feedbackCmd({ environmentId: targetEnvId, input: { decisionId, feedback } }).then(
      (res) => {
        if (!isCurrentTarget(targetEnvId)) return;
        setBusyAction(null);
        if (res._tag === "Success") {
          setMessageText(gt`Feedback saved and examples updated.`);
          loadSummary(preference);
        } else {
          setErrorText(errorDisplayMessage(squashAtomCommandFailure(res)));
        }
      },
    );
  };

  const handleRunShadow = () => {
    if (!canRunShadow) return;
    const targetEnvId = environmentId;
    setBusyAction("shadow");
    setErrorText(null);
    setMessageText(null);
    void shadowCmd({
      environmentId: targetEnvId,
      input: { limit: 100, utilityPreference: preference },
    }).then((res) => {
      if (!isCurrentTarget(targetEnvId)) return;
      setBusyAction(null);
      if (res._tag === "Success") {
        setMessageText(
          gt`Compared ${{ count: String(res.value.sampleCount) }} samples in a shadow test.`,
        );
        loadSummary(preference);
      } else {
        setErrorText(errorDisplayMessage(squashAtomCommandFailure(res)));
      }
    });
  };

  const handleExportDataset = () => {
    if (!canMaintainLora) return;
    const targetEnvId = environmentId;
    setBusyAction("export");
    setErrorText(null);
    setMessageText(null);
    void exportCmd({ environmentId: targetEnvId, input: { holdoutRatio: 0.2 } }).then((res) => {
      if (!isCurrentTarget(targetEnvId)) return;
      setBusyAction(null);
      if (res._tag === "Success") {
        setExportInfo(res.value);
        setMessageText(
          gt`Exported ${{ train: String(res.value.trainCount) }} training and ${{ valid: String(res.value.holdoutCount) }} holdout samples.`,
        );
      } else {
        setErrorText(errorDisplayMessage(squashAtomCommandFailure(res)));
      }
    });
  };

  const handleTrainLora = () => {
    if (!canMaintainLora) return;
    const targetEnvId = environmentId;
    setBusyAction("train");
    setErrorText(null);
    setMessageText(null);
    void trainCmd({ environmentId: targetEnvId, input: {} }).then((res) => {
      if (!isCurrentTarget(targetEnvId)) return;
      setBusyAction(null);
      if (res._tag === "Success") {
        setMessageText(res.value.notes);
        loadSummary(preference);
      } else {
        setErrorText(errorDisplayMessage(squashAtomCommandFailure(res)));
      }
    });
  };

  const handleRollback = (versionId: string | null) => {
    if (!canMaintainLora) return;
    const targetEnvId = environmentId;
    setBusyAction("rollback");
    setErrorText(null);
    void rollbackCmd({ environmentId: targetEnvId, input: { versionId } }).then((res) => {
      if (!isCurrentTarget(targetEnvId)) return;
      setBusyAction(null);
      if (res._tag === "Success") {
        setSummary(res.value);
        setMessageText(gt`Active LoRA version changed.`);
      } else {
        setErrorText(errorDisplayMessage(squashAtomCommandFailure(res)));
      }
    });
  };

  return (
    <div data-testid="smart-router-eval-tab" className="space-y-4">
      {/* Header controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card/40 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <BarChart3Icon className="size-4 text-pivot-accent" />
          <span className="text-xs font-semibold text-foreground">
            <T>Cost and performance trade-off</T>
          </span>
          <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-0.5">
            {(
              [
                { id: "cost_first", label: gt`Lower cost` },
                { id: "balanced", label: gt`Balanced` },
                { id: "quality_first", label: gt`Higher reliability` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setPreference(opt.id);
                  loadSummary(opt.id);
                }}
                className={cn(
                  "rounded-md px-2 py-0.5 text-2xs transition-colors",
                  preference === opt.id
                    ? "bg-pivot-accent/15 font-semibold text-pivot-accent"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <Button
          data-testid="smart-router-eval-refresh"
          size="xs"
          variant="outline"
          disabled={busyAction !== null}
          onClick={() => loadSummary(preference)}
        >
          <RefreshCwIcon className={cn("size-3", busyAction === "summary" && "animate-spin")} />
          <T>Refresh metrics</T>
        </Button>
      </div>

      {messageText ? (
        <div className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-2xs text-success">
          {messageText}
        </div>
      ) : null}

      {errorText ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-2xs text-destructive">
          {errorText}
        </div>
      ) : null}

      {/* KPI Cards */}
      {summary ? (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-border bg-card/40 p-3">
              <div className="text-3xs text-muted-foreground">
                <T>First-pass success</T>
              </div>
              <div className="mt-1 font-mono text-lg font-semibold text-foreground">
                {pct(summary.metrics.estimatedFirstPassRate)}
              </div>
              <div className="text-3xs text-muted-foreground">
                <T>Labeled <Var>{summary.labeledDecisions}</Var> / <Var>{summary.totalDecisions}</Var></T>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card/40 p-3">
              <div className="text-3xs text-muted-foreground">
                <T>Savings vs. highest tier</T>
              </div>
              <div className="mt-1 font-mono text-lg font-semibold text-success">
                {pct(summary.metrics.costSavingsRate)}
              </div>
              <div className="text-3xs text-muted-foreground">
                <T>Overprovisioned <Var>{pct(summary.metrics.overRouteRate)}</Var></T>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card/40 p-3">
              <div className="text-3xs text-muted-foreground">
                <T>Underpowered failures (target below 5%)</T>
              </div>
              <div
                className={cn(
                  "mt-1 font-mono text-lg font-semibold",
                  summary.metrics.underRouteRate > 0.05 ? "text-destructive" : "text-foreground",
                )}
              >
                {pct(summary.metrics.underRouteRate)}
              </div>
              <div className="text-3xs text-muted-foreground">
                <T>Correction examples <Var>{summary.mistakeExemplarCount}</Var></T>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card/40 p-3">
              <div className="text-3xs text-muted-foreground">
                <T>Overall utility</T>
              </div>
              <div className="mt-1 font-mono text-lg font-semibold text-pivot-accent">
                {summary.metrics.utilityScore.toFixed(3)}
              </div>
              <div className="text-3xs text-muted-foreground">
                <T>Mean latency <Var>{summary.metrics.avgLatencyMs}</Var> ms</T>
              </div>
            </div>
          </div>

          {/* Shadow A/B Comparison */}
          <div className="space-y-3 rounded-xl border border-border bg-card/40 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-foreground">
                  <T>Offline comparison · Rules, Qwen3-4B and Qwen3-8B</T>
                </div>
                <div className="text-2xs text-muted-foreground">
                  <T>Replay the same labeled prompts locally and compare results without API charges.</T>
                </div>
              </div>
              <Button
                data-testid="smart-router-run-shadow"
                size="xs"
                variant="default"
                disabled={busyAction !== null || summary.labeledDecisions === 0 || !canRunShadow}
                onClick={handleRunShadow}
              >
                <FlaskConicalIcon className="size-3" />
                <T>Run comparison</T>
              </Button>
            </div>

            {summary.latestShadowRun ? (
              <div className="space-y-2.5 overflow-x-auto">
                <table className="w-full border-collapse text-left text-2xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-1.5 pr-2 font-medium">
                        <T>Engine</T>
                      </th>
                      <th className="px-2 py-1.5 font-medium">
                        <T>Exact match</T>
                      </th>
                      <th className="px-2 py-1.5 font-medium">
                        <T>First pass</T>
                      </th>
                      <th className="px-2 py-1.5 font-medium">
                        <T>Savings</T>
                      </th>
                      <th className="px-2 py-1.5 font-medium">
                        <T>Underpowered</T>
                      </th>
                      <th className="px-2 py-1.5 font-medium">
                        <T>Mean time</T>
                      </th>
                      <th className="py-1.5 pl-2 font-medium">
                        <T>Utility</T>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.latestShadowRun.metricsByEngine.map((row) => (
                      <tr key={row.engine} className="border-b border-border/50 font-mono">
                        <td className="py-1.5 pr-2 font-medium text-foreground">{row.engine}</td>
                        <td className="px-2 py-1.5">{pct(row.exactMatchRate)}</td>
                        <td className="px-2 py-1.5">{pct(row.estimatedFirstPassRate)}</td>
                        <td className="px-2 py-1.5 text-success">{pct(row.costSavingsRate)}</td>
                        <td className="px-2 py-1.5">{pct(row.underRouteRate)}</td>
                        <td className="px-2 py-1.5">{row.avgLatencyMs}ms</td>
                        <td className="py-1.5 pl-2 font-semibold text-pivot-accent">
                          {row.utilityScore.toFixed(3)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-border px-3 py-2.5 text-center text-2xs text-muted-foreground">
                <T>Label some decisions below to run your first comparison.</T>
              </div>
            )}
          </div>

          {/* Recent decisions + 1-click feedback */}
          <div className="space-y-2.5 rounded-xl border border-border bg-card/40 p-3.5">
            <div className="text-xs font-semibold text-foreground">
              <T>Recent routing decisions</T>
            </div>
            {summary.recentDecisions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border px-3 py-3 text-center text-2xs text-muted-foreground">
                <T>No decisions yet. Test the classifier or select Smart Router in a chat.</T>
              </div>
            ) : (
              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {summary.recentDecisions.map((rec) => (
                  <div
                    key={rec.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-2.5 py-2 text-2xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="truncate font-medium text-foreground">
                        {rec.promptSanitized}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-3xs text-muted-foreground">
                        <span
                          className={cn(
                            "rounded border px-1.5 py-0.5 font-medium",
                            tierBadgeClass(rec.predictedTier),
                          )}
                        >
                          {m(TIER_SHORT_LABEL[rec.predictedTier])}
                        </span>
                        <span className="font-mono">{rec.routerEngine}</span>
                        <span className="font-mono">{rec.routerLatencyMs}ms</span>
                        {rec.source === "assistant" ? (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                            <T>Bots</T>
                          </span>
                        ) : null}
                        {rec.resolvedModel ? (
                          <span className="font-mono">{rec.resolvedModel}</span>
                        ) : null}
                        {rec.confidence !== null ? (
                          <span className="font-mono">{Math.round(rec.confidence * 100)}%</span>
                        ) : null}
                        {rec.labelSource ? (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                            {rec.labelSource === "manual_selection" ? (
                              <T>Manual label</T>
                            ) : rec.labelSource === "user_feedback" ? (
                              <T>Correction</T>
                            ) : rec.labelSource === "judge_8b" ? (
                              <T>8B review</T>
                            ) : (
                              <T>Automatic result</T>
                            )}
                          </span>
                        ) : null}
                        {rec.goldTier ? (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                            <T>Best · <Var>{m(TIER_SHORT_LABEL[rec.goldTier])}</Var></T>
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busyAction !== null || !canSubmitFeedback}
                        title={gt`Too weak. Record as underpowered.`}
                        onClick={() => handleFeedback(rec.id, "too_weak")}
                      >
                        <ArrowUpIcon className="size-3 text-destructive" />
                        <T>Too weak</T>
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busyAction !== null || !canSubmitFeedback}
                        title={gt`Right tier`}
                        onClick={() => handleFeedback(rec.id, "just_right")}
                      >
                        <CheckIcon className="size-3 text-success" />
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busyAction !== null || !canSubmitFeedback}
                        title={gt`Too costly. Record as overprovisioned.`}
                        onClick={() => handleFeedback(rec.id, "too_expensive")}
                      >
                        <ArrowDownIcon className="size-3 text-warning" />
                        <T>Too costly</T>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Stage 2 Dataset Export & LoRA Gate */}
          <div className="space-y-3 rounded-xl border border-border bg-card/40 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-foreground">
                  <T>Training data · JSONL export and background LoRA training</T>
                </div>
                <div className="text-2xs text-muted-foreground">
                  <T>Labeled <Var>{summary.labeledDecisions}</Var> /{" "} <Var>{summary.nextLoraThreshold}</Var> suggested samples for LoRA ·{" "} <Var>
                      {summary.mlxAvailable
                        ? gt`mlx_lm detected`
                        : gt`Install mlx_lm with uv tool install mlx-lm`}
                    </Var></T>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busyAction !== null || summary.labeledDecisions < 2 || !canMaintainLora}
                  onClick={handleExportDataset}
                >
                  <DownloadIcon className="size-3" />
                  <T>Export JSONL</T>
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  disabled={busyAction !== null || !canMaintainLora}
                  onClick={handleTrainLora}
                >
                  <T>Start LoRA training</T>
                </Button>
              </div>
            </div>

            {exportInfo ? (
              <div className="rounded-lg border border-border/70 bg-background/70 px-3 py-2 font-mono text-3xs text-muted-foreground">
                {exportInfo.outputDir}
              </div>
            ) : null}

            {summary.loraVersions.length > 0 ? (
              <div className="space-y-1.5">
                {summary.loraVersions.map((ver) => (
                  <div
                    key={ver.versionId}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-2.5 py-1.5 text-2xs"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-mono font-medium text-foreground">{ver.versionId}</span>
                      <span className="ml-2 text-3xs text-muted-foreground">
                        {ver.status} · {ver.notes}
                      </span>
                    </div>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busyAction !== null || !canMaintainLora}
                      onClick={() => handleRollback(ver.active ? null : ver.versionId)}
                    >
                      <RotateCcwIcon className="size-3" />
                      {ver.active ? <T>Disable</T> : <T>Activate</T>}
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </>
      ) : (
        <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
          <T>Refresh metrics to load routing decisions, performance and cost data.</T>
        </div>
      )}
    </div>
  );
}
