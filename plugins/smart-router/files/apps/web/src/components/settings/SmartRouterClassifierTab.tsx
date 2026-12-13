import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type PivotLocalRouterModelPreset,
  type PivotRouterClassifierConfig,
  type PivotRouterRuntimeStatus,
  type PivotRouterTestClassifyResult,
} from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  CpuIcon,
  DownloadIcon,
  Loader2Icon,
  PlayIcon,
  RefreshCwIcon,
  SaveIcon,
  SquareIcon,
  ZapIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { TIER_LABEL, tierBadgeClass } from "../pivot/pivotRoutingClient";

function formatBytesMb(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}

export function SmartRouterClassifierTab({
  environmentId,
  initialClassifier,
  readOnly,
  onSaveClassifier,
}: {
  readonly environmentId: EnvironmentId;
  readonly initialClassifier: PivotRouterClassifierConfig;
  readonly readOnly: boolean;
  readonly onSaveClassifier: (next: PivotRouterClassifierConfig) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [draft, setDraft] = useState<PivotRouterClassifierConfig>(initialClassifier);
  const [prevIncomingKey, setPrevIncomingKey] = useState(() => JSON.stringify(initialClassifier));
  const [status, setStatus] = useState<PivotRouterRuntimeStatus | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [testPrompt, setTestPrompt] = useState(
    "请帮我重构分布式锁与并发鉴权架构，排查偶发死锁根因",
  );
  const [testResult, setTestResult] = useState<PivotRouterTestClassifyResult | null>(null);

  const canMaintainRuntime = useAtomValue(
    serverEnvironment.pivotRouterDownloadModel.permissionAtom(environmentId),
  );
  const canTestClassify = useAtomValue(
    serverEnvironment.pivotRouterTestClassify.permissionAtom(environmentId),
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

  const statusCmd = useAtomCommand(serverEnvironment.pivotRouterStatus, {
    label: "pivot router status",
  });
  const downloadCmd = useAtomCommand(serverEnvironment.pivotRouterDownloadModel, {
    label: "pivot router download model",
  });
  const startCmd = useAtomCommand(serverEnvironment.pivotRouterStartRuntime, {
    label: "pivot router start runtime",
  });
  const stopCmd = useAtomCommand(serverEnvironment.pivotRouterStopRuntime, {
    label: "pivot router stop runtime",
  });
  const testCmd = useAtomCommand(serverEnvironment.pivotRouterTestClassify, {
    label: "pivot router test classify",
  });

  const isDirty = JSON.stringify(draft) !== JSON.stringify(initialClassifier);
  const incomingKey = JSON.stringify(initialClassifier);
  if (incomingKey !== prevIncomingKey) {
    setPrevIncomingKey(incomingKey);
    if (!isDirty) {
      setDraft(initialClassifier);
    }
  }

  const pollStatusOnce = useEffectEvent(
    async (targetEnvId: EnvironmentId, isActive: () => boolean) => {
      const res = await statusCmd({ environmentId: targetEnvId, input: {} });
      if (!isActive() || activeEnvRef.current !== targetEnvId) return;
      if (res._tag === "Success") {
        setStatus(res.value);
      }
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads local-router runtime status when tab mounts or environment changes
  useEffect(() => {
    let active = true;
    void statusCmd({ environmentId, input: {} }).then((res) => {
      if (!active || activeEnvRef.current !== environmentId) return;
      if (res._tag === "Success") {
        setStatus(res.value);
      }
    });
    return () => {
      active = false;
    };
  }, [environmentId, statusCmd]);

  const activeDownloadingModel = status?.models.find((m) => m.downloading) ?? null;
  const isTransitioning =
    status?.state === "downloading" ||
    status?.state === "starting" ||
    activeDownloadingModel !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls model download and llama-server startup progress with chained timeout until settled
  useEffect(() => {
    if (!isTransitioning) return;
    let active = true;
    let timeoutId: number | null = null;
    const tick = () => {
      if (!active) return;
      timeoutId = window.setTimeout(() => {
        void pollStatusOnce(environmentId, () => active).finally(() => {
          if (active) tick();
        });
      }, 1500);
    };
    tick();
    return () => {
      active = false;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [environmentId, isTransitioning]);

  const isCurrentTarget = (envId: EnvironmentId) =>
    mountedRef.current && activeEnvRef.current === envId;

  const runRefreshStatus = () => {
    const targetEnvId = environmentId;
    setBusyAction("status");
    setErrorText(null);
    void statusCmd({ environmentId: targetEnvId, input: {} }).then((res) => {
      if (!isCurrentTarget(targetEnvId)) return;
      setBusyAction(null);
      if (res._tag === "Success") {
        setStatus(res.value);
      } else {
        setErrorText(errorDisplayMessage(squashAtomCommandFailure(res)));
      }
    });
  };

  const runDownload = (preset: PivotLocalRouterModelPreset) => {
    if (!canMaintainRuntime) return;
    const targetEnvId = environmentId;
    setBusyAction(`download:${preset}`);
    setErrorText(null);
    void downloadCmd({ environmentId: targetEnvId, input: { preset } }).then((res) => {
      if (!isCurrentTarget(targetEnvId)) return;
      setBusyAction(null);
      if (res._tag === "Success") {
        setStatus(res.value);
      } else {
        setErrorText(errorDisplayMessage(squashAtomCommandFailure(res)));
      }
    });
  };

  const runStart = (preset: PivotLocalRouterModelPreset) => {
    if (!canMaintainRuntime) return;
    const targetEnvId = environmentId;
    setBusyAction(`start:${preset}`);
    setErrorText(null);
    void startCmd({ environmentId: targetEnvId, input: { preset } }).then((res) => {
      if (!isCurrentTarget(targetEnvId)) return;
      setBusyAction(null);
      if (res._tag === "Success") {
        setStatus(res.value);
      } else {
        setErrorText(errorDisplayMessage(squashAtomCommandFailure(res)));
      }
    });
  };

  const runStop = () => {
    if (!canMaintainRuntime) return;
    const targetEnvId = environmentId;
    setBusyAction("stop");
    setErrorText(null);
    void stopCmd({ environmentId: targetEnvId, input: {} }).then((res) => {
      if (!isCurrentTarget(targetEnvId)) return;
      setBusyAction(null);
      if (res._tag === "Success") {
        setStatus(res.value);
      } else {
        setErrorText(errorDisplayMessage(squashAtomCommandFailure(res)));
      }
    });
  };

  const runTestClassify = () => {
    const trimmed = testPrompt.trim();
    if (!trimmed || !canTestClassify) return;
    const targetEnvId = environmentId;
    setBusyAction("test");
    setErrorText(null);
    void testCmd({
      environmentId: targetEnvId,
      input: {
        promptText: trimmed,
        engine: draft.engine,
        localModelPreset: draft.localModelPreset,
        recordDecision: true,
      },
    }).then((res) => {
      if (!isCurrentTarget(targetEnvId)) return;
      setBusyAction(null);
      if (res._tag === "Success") {
        setTestResult(res.value);
        runRefreshStatus();
      } else {
        setErrorText(errorDisplayMessage(squashAtomCommandFailure(res)));
      }
    });
  };

  const runtimeStateLabel =
    status === null
      ? gt`未检查（点右侧刷新）`
      : status.state === "ready"
        ? gt`运行中（端口 ${{ port: String(status.port ?? "") }}）`
        : status.state === "starting"
          ? gt`正在加载 Metal 权重…`
          : status.state === "downloading"
            ? activeDownloadingModel && activeDownloadingModel.downloadProgress > 0
              ? gt`正在后台下载 ${{ name: activeDownloadingModel.displayName }}（${{ percent: String(Math.round(activeDownloadingModel.downloadProgress * 100)) }}% · ${{ size: formatBytesMb(activeDownloadingModel.sizeBytes) }}）`
              : activeDownloadingModel && activeDownloadingModel.sizeBytes > 0
                ? gt`正在后台下载 ${{ name: activeDownloadingModel.displayName }}（已下载 ${{ size: formatBytesMb(activeDownloadingModel.sizeBytes) }}）`
                : gt`正在连接镜像源并下载 GGUF…`
            : status.state === "error"
              ? gt`运行异常`
              : gt`已停止（按需启动 / 闲置自动卸载）`;

  return (
    <div data-testid="smart-router-classifier-tab" className="space-y-4">
      {/* Engine selection */}
      <div className="space-y-3 rounded-xl border border-border bg-card/40 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-foreground">
              <T>判档引擎选择</T>
            </div>
            <div className="text-2xs text-muted-foreground">
              <T>
                本地托管模式复用本机 llama-server（单 Token + logprobs 判别），超时或未下载时自动
                0ms 无感回落规则。
              </T>
            </div>
          </div>
          <Button
            size="xs"
            variant="outline"
            disabled={busyAction !== null}
            onClick={runRefreshStatus}
          >
            <RefreshCwIcon className={cn("size-3", busyAction === "status" && "animate-spin")} />
            <T>检查运行状态</T>
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(
            [
              {
                id: "local_managed",
                title: gt`内置托管本地模型`,
                desc: gt`Qwen3-4B / 8B · Metal 40–90ms`,
              },
              {
                id: "rule",
                title: gt`极速确定性规则`,
                desc: gt`0ms 零内存 · 关键词与长度规则`,
              },
              {
                id: "openai_compatible",
                title: gt`自定义 OpenAI 端点`,
                desc: gt`兼容外部本地/云端轻量模型`,
              },
            ] as const
          ).map((option) => {
            const active = draft.engine === option.id;
            return (
              <button
                key={option.id}
                type="button"
                disabled={readOnly}
                onClick={() => {
                  setSavedNotice(false);
                  setDraft((prev) => ({ ...prev, engine: option.id }));
                }}
                className={cn(
                  "rounded-lg border px-3 py-2 text-left transition-colors",
                  active
                    ? "border-pivot-accent bg-pivot-accent/10 text-foreground"
                    : "border-border bg-background/60 text-muted-foreground hover:border-border/80 hover:text-foreground",
                )}
              >
                <div className="text-xs font-medium text-foreground">{option.title}</div>
                <div className="mt-0.5 text-3xs text-muted-foreground">{option.desc}</div>
              </button>
            );
          })}
        </div>

        {draft.engine === "local_managed" ? (
          <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="block text-2xs font-medium text-muted-foreground">
                <T>默认本地决策模型</T>
              </span>
              <select
                aria-label={gt`默认本地决策模型`}
                disabled={readOnly}
                value={draft.localModelPreset}
                onChange={(event) => {
                  setSavedNotice(false);
                  setDraft((prev) => ({
                    ...prev,
                    localModelPreset: event.target.value as PivotLocalRouterModelPreset,
                  }));
                }}
                className="h-8 w-full rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-pivot-accent"
              >
                <option value="qwen3-4b-instruct">
                  {gt`Qwen3-4B-Instruct-2507 (Q4_K_M · ~2.5GB · 推荐)`}
                </option>
                <option value="qwen3-8b">{gt`Qwen3-8B (Q4_K_M · ~5.0GB · 高精度对比)`}</option>
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="block text-2xs font-medium text-muted-foreground">
                <T>闲置自动卸载内存（分钟，0 为常驻）</T>
              </span>
              <input
                type="number"
                min={0}
                max={240}
                disabled={readOnly}
                value={draft.idleUnloadMinutes}
                onChange={(event) => {
                  setSavedNotice(false);
                  setDraft((prev) => ({
                    ...prev,
                    idleUnloadMinutes: Math.max(0, Number(event.target.value) || 0),
                  }));
                }}
                className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
              />
            </label>
          </div>
        ) : null}

        {draft.engine === "openai_compatible" ? (
          <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="block text-2xs font-medium text-muted-foreground">
                <T>Endpoint URL</T>
              </span>
              <input
                type="text"
                disabled={readOnly}
                value={draft.customEndpointUrl}
                onChange={(event) => {
                  setSavedNotice(false);
                  setDraft((prev) => ({ ...prev, customEndpointUrl: event.target.value }));
                }}
                placeholder="http://127.0.0.1:8080/v1"
                className="h-8 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-xs text-foreground outline-none focus:border-pivot-accent"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="block text-2xs font-medium text-muted-foreground">
                <T>模型 ID</T>
              </span>
              <input
                type="text"
                disabled={readOnly}
                value={draft.customModelId}
                onChange={(event) => {
                  setSavedNotice(false);
                  setDraft((prev) => ({ ...prev, customModelId: event.target.value }));
                }}
                placeholder="qwen3-4b-instruct"
                className="h-8 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-xs text-foreground outline-none focus:border-pivot-accent"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="block text-2xs font-medium text-muted-foreground">
                <T>API Key 环境变量名（可选）</T>
              </span>
              <input
                type="text"
                disabled={readOnly}
                value={draft.customApiKeyEnv}
                onChange={(event) => {
                  setSavedNotice(false);
                  setDraft((prev) => ({ ...prev, customApiKeyEnv: event.target.value }));
                }}
                placeholder={gt`ROUTER_API_KEY`}
                className="h-8 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-xs text-foreground outline-none focus:border-pivot-accent"
              />
            </label>
          </div>
        ) : null}

        {/* Calibration & Mistake Book */}
        <div className="grid grid-cols-1 gap-3 border-t border-border/60 pt-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="flex items-center justify-between text-2xs font-medium text-muted-foreground">
              <span>
                <T>低置信度保守升档阈值</T>
              </span>
              <span className="font-mono text-foreground">
                {Math.round(draft.minConfidence * 100)}%
              </span>
            </span>
            <input
              type="range"
              min={50}
              max={95}
              step={5}
              disabled={readOnly}
              value={Math.round(draft.minConfidence * 100)}
              onChange={(event) => {
                setSavedNotice(false);
                setDraft((prev) => ({ ...prev, minConfidence: Number(event.target.value) / 100 }));
              }}
              className="w-full accent-pivot-accent"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="block text-2xs font-medium text-muted-foreground">
              <T>判档硬超时（毫秒，超时自动回落规则）</T>
            </span>
            <input
              type="number"
              min={200}
              max={5000}
              step={100}
              disabled={readOnly}
              value={draft.timeoutMs}
              onChange={(event) => {
                setSavedNotice(false);
                setDraft((prev) => ({
                  ...prev,
                  timeoutMs: Math.max(200, Number(event.target.value) || 800),
                }));
              }}
              className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
            />
          </label>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-border/60 pt-2.5 text-xs">
          <div>
            <div className="font-medium text-foreground">
              <T>启用 Stage 1 路由错题本（动态 Few-Shot 自学习）</T>
            </div>
            <div className="text-2xs text-muted-foreground">
              <T>
                自动检索历史翻车或你手动纠偏过的相似案例注入提示词，零训练耗时实时提升判档准度。
              </T>
            </div>
          </div>
          <input
            type="checkbox"
            disabled={readOnly}
            checked={draft.enableMistakeBookFewShot}
            onChange={(event) => {
              setSavedNotice(false);
              setDraft((prev) => ({ ...prev, enableMistakeBookFewShot: event.target.checked }));
            }}
            className="size-4 accent-pivot-accent"
          />
        </label>

        <div className="flex items-center justify-end gap-2 pt-1">
          {savedNotice ? (
            <span className="text-2xs font-medium text-success">
              <T>已保存判档引擎设置</T>
            </span>
          ) : null}
          <Button
            size="xs"
            variant="default"
            disabled={readOnly || !isDirty}
            onClick={() => {
              onSaveClassifier(draft);
              setSavedNotice(true);
            }}
          >
            <SaveIcon className="size-3" />
            <T>保存判档配置</T>
          </Button>
        </div>
      </div>

      {/* Managed llama-server status & model downloads */}
      <div className="space-y-3 rounded-xl border border-border bg-card/40 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CpuIcon className="size-4 text-pivot-accent" />
            <div>
              <div className="text-xs font-semibold text-foreground">
                <T>内置托管 llama-server 与本地模型缓存（~/.t3/models/）</T>
              </div>
              <div className="text-2xs text-muted-foreground">
                <T>
                  当前状态：<Var>{runtimeStateLabel}</Var>
                </T>
                {status?.llamaServerPath ? ` · ${status.llamaServerPath}` : ""}
              </div>
            </div>
          </div>

          {status?.state === "ready" || status?.state === "starting" ? (
            <Button
              size="xs"
              variant="outline"
              disabled={busyAction !== null || !canMaintainRuntime}
              onClick={runStop}
            >
              <SquareIcon className="size-3" />
              <T>停止并释放内存</T>
            </Button>
          ) : null}
        </div>

        {status?.lastError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-2xs text-destructive">
            {status.lastError}
          </div>
        ) : null}

        {errorText ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-2xs text-destructive">
            {errorText}
          </div>
        ) : null}

        {status ? (
          <div className="space-y-2">
            {status.models.map((model) => {
              const isActive = status.state === "ready" && status.activePreset === model.preset;
              return (
                <div
                  key={model.preset}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-background/60 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-medium text-foreground">
                        {model.displayName}
                      </span>
                      {isActive ? (
                        <span className="rounded-full border border-success/40 bg-success/12 px-2 py-0.5 text-3xs font-medium text-success">
                          <T>已热加载</T>
                        </span>
                      ) : model.downloaded ? (
                        <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-3xs text-muted-foreground">
                          <T>
                            已缓存 (<Var>{formatBytesMb(model.sizeBytes)}</Var>)
                          </T>
                        </span>
                      ) : model.downloading ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-info/40 bg-info/12 px-2 py-0.5 text-3xs font-medium text-info-foreground">
                          <Loader2Icon className="size-3 animate-spin" />
                          {model.downloadProgress > 0 ? (
                            <T>
                              下载中 <Var>{Math.round(model.downloadProgress * 100)}</Var>% ·{" "}
                              <Var>{formatBytesMb(model.sizeBytes)}</Var>
                            </T>
                          ) : model.sizeBytes > 0 ? (
                            <T>
                              下载中 · <Var>{formatBytesMb(model.sizeBytes)}</Var>
                            </T>
                          ) : (
                            <T>连接下载源…</T>
                          )}
                        </span>
                      ) : (
                        <span className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-3xs text-muted-foreground">
                          <T>
                            未下载 (<Var>{model.approxSizeLabel}</Var>)
                          </T>
                        </span>
                      )}
                    </div>
                    <div className="truncate font-mono text-3xs text-muted-foreground">
                      {model.localPath}
                    </div>
                    {model.downloading ? (
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all duration-300",
                            model.downloadProgress > 0
                              ? "bg-pivot-accent"
                              : "w-1/3 bg-pivot-accent/70",
                          )}
                          style={
                            model.downloadProgress > 0
                              ? {
                                  width: `${Math.max(2, Math.min(100, Math.round(model.downloadProgress * 100)))}%`,
                                }
                              : undefined
                          }
                        />
                      </div>
                    ) : null}
                    {model.error ? (
                      <div className="text-3xs text-destructive">{model.error}</div>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {!model.downloaded ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={model.downloading || busyAction !== null || !canMaintainRuntime}
                        onClick={() => runDownload(model.preset)}
                      >
                        {model.downloading || busyAction === `download:${model.preset}` ? (
                          <>
                            <Loader2Icon className="size-3 animate-spin" />
                            <T>下载中…</T>
                          </>
                        ) : (
                          <>
                            <DownloadIcon className="size-3" />
                            <T>一键下载</T>
                          </>
                        )}
                      </Button>
                    ) : (
                      <Button
                        size="xs"
                        variant={isActive ? "secondary" : "default"}
                        disabled={
                          busyAction !== null || !status.llamaServerAvailable || !canMaintainRuntime
                        }
                        onClick={() => runStart(model.preset)}
                      >
                        <PlayIcon className="size-3" />
                        {isActive ? <T>重新加载</T> : <T>启动托管</T>}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-border px-3 py-3 text-center text-2xs text-muted-foreground">
            <T>点击上方「检查运行状态」查看本机 llama-server 与 ~/.t3/models 缓存。</T>
          </div>
        )}
      </div>

      {/* Live classifier tester */}
      <div className="space-y-2.5 rounded-xl border border-border bg-card/40 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <ZapIcon className="size-3.5 text-pivot-accent" />
          <T>实时判档试跑（自动写入评估遥测）</T>
        </div>
        <div className="flex gap-2">
          <input
            data-testid="smart-router-test-input"
            type="text"
            value={testPrompt}
            onChange={(event) => setTestPrompt(event.target.value)}
            placeholder={gt`输入一句开发需求测试判档速度、档位与置信度…`}
            className="h-8 flex-1 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-pivot-accent"
          />
          <Button
            data-testid="smart-router-test-run"
            size="xs"
            variant="default"
            disabled={busyAction !== null || !testPrompt.trim() || !canTestClassify}
            onClick={runTestClassify}
          >
            <T>测试判档</T>
          </Button>
        </div>

        {testResult ? (
          <div
            data-testid="smart-router-test-result"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-border/80 bg-background/70 px-3 py-2 text-xs"
          >
            <span
              className={cn(
                "rounded-full border px-2 py-0.5 text-2xs font-semibold",
                tierBadgeClass(testResult.tier),
              )}
            >
              {m(TIER_LABEL[testResult.tier])}
            </span>
            <span className="font-mono text-2xs text-foreground">{testResult.engineUsed}</span>
            <span className="font-mono text-2xs text-muted-foreground">
              {testResult.latencyMs}ms
            </span>
            {testResult.confidence !== null ? (
              <span className="font-mono text-2xs text-muted-foreground">
                <T>
                  置信度 <Var>{Math.round(testResult.confidence * 100)}</Var>%
                </T>
              </span>
            ) : null}
            {testResult.fallbackUsed ? (
              <span className="rounded bg-warning/15 px-1.5 py-0.5 text-3xs text-warning">
                <T>已回落规则</T>
              </span>
            ) : null}
            <span className="w-full text-2xs text-muted-foreground">{testResult.reason}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
