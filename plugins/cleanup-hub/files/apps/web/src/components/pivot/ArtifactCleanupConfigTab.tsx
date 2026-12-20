import type {
  PivotCleanupBenchmarkInput,
  PivotCleanupBenchmarkResult,
  PivotCleanupConfig,
  PivotCleanupModelMode,
  PivotCleanupUpdateConfigInput,
  PivotExternalAgentKind,
  PivotLocalRouterModelPreset,
  ServerProvider,
} from "@t3tools/contracts";
import { T, Var, useGT } from "gt-react";
import { FlaskConicalIcon, SaveIcon } from "lucide-react";
import { useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";

const EXTERNAL_AGENTS: ReadonlyArray<PivotExternalAgentKind> = ["codex", "antigravity", "pi"];

export function ArtifactCleanupConfigTab({
  config,
  providers,
  busy,
  canWrite,
  benchmarkResult,
  onSaveConfig,
  onRunBenchmark,
}: {
  readonly config: PivotCleanupConfig;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly busy: boolean;
  readonly canWrite: boolean;
  readonly benchmarkResult: PivotCleanupBenchmarkResult | null;
  readonly onSaveConfig: (patch: PivotCleanupUpdateConfigInput) => void;
  readonly onRunBenchmark: (input: PivotCleanupBenchmarkInput) => void;
}) {
  const gt = useGT();
  const [enabled, setEnabled] = useState(config.enabled);
  const [dryRunOnly, setDryRunOnly] = useState(config.dryRunOnly);
  const [scheduleHours, setScheduleHours] = useState(String(config.tier1AutoScheduleHours));
  const [quarantineDays, setQuarantineDays] = useState(String(config.quarantineRetentionDays));
  const [staleDays, setStaleDays] = useState(String(config.tier2StaleProjectDays));
  const [modelMode, setModelMode] = useState<PivotCleanupModelMode>(config.modelMode);
  const [providerInstanceId, setProviderInstanceId] = useState(config.providerInstanceId ?? "");
  const [modelSlug, setModelSlug] = useState(config.modelSlug ?? "");
  const [localModelPreset, setLocalModelPreset] = useState<PivotLocalRouterModelPreset>(
    config.localModelPreset,
  );
  const [scanRootsText, setScanRootsText] = useState(config.scanRoots.join("\n"));
  const [externalAgents, setExternalAgents] = useState<ReadonlyArray<PivotExternalAgentKind>>(
    config.externalAgents,
  );

  const selectedProvider = providers.find((p) => String(p.instanceId) === providerInstanceId);

  const toggleAgent = (agent: PivotExternalAgentKind) => {
    setExternalAgents((prev) =>
      prev.includes(agent) ? prev.filter((a) => a !== agent) : [...prev, agent],
    );
  };

  const handleSave = () => {
    const parsedRoots = scanRootsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    onSaveConfig({
      enabled,
      dryRunOnly,
      tier1AutoScheduleHours: Math.min(168, Math.max(1, Number(scheduleHours) || 6)),
      quarantineRetentionDays: Math.min(90, Math.max(1, Number(quarantineDays) || 7)),
      tier2StaleProjectDays: Math.min(365, Math.max(1, Number(staleDays) || 14)),
      modelMode,
      providerInstanceId: providerInstanceId.trim() || null,
      modelSlug: modelSlug.trim() || null,
      localModelPreset,
      scanRoots: parsedRoots,
      externalAgents: [...externalAgents],
    });
  };

  return (
    <div className="space-y-6">
      {/* Dedicated Cleanup Model */}
      <section className="space-y-4 rounded-xl border border-border bg-card p-4">
        <div>
          <h3 className="text-sm font-semibold">
            <T>Dedicated Cleanup Analysis Model</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>
              Choose a strong agent model (such as Codex), the local smart-router small model, or
              hybrid escalation.
            </T>
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor="pivot-cleanup-model-mode">
              <T>Model Mode</T>
            </label>
            <select
              id="pivot-cleanup-model-mode"
              className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
              value={modelMode}
              onChange={(event) => setModelMode(event.target.value as PivotCleanupModelMode)}
            >
              <option value="custom_provider">{gt`Dedicated Strong Provider (e.g. Codex)`}</option>
              <option value="hybrid_local_then_strong">
                {gt`Hybrid (Local Small Model → Escalate to Strong Provider)`}
              </option>
              <option value="local_small">{gt`Local Small Model Only`}</option>
              <option value="auto_strongest">{gt`Auto Strongest Available Provider`}</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor="pivot-cleanup-local-preset">
              <T>Local Small Model Preset</T>
            </label>
            <select
              id="pivot-cleanup-local-preset"
              className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
              value={localModelPreset}
              onChange={(event) =>
                setLocalModelPreset(event.target.value as PivotLocalRouterModelPreset)
              }
            >
              <option value="qwen3-8b">qwen3-8b</option>
              <option value="qwen3-4b-instruct">qwen3-4b-instruct</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor="pivot-cleanup-provider">
              <T>Strong Provider Instance</T>
            </label>
            <select
              id="pivot-cleanup-provider"
              className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
              value={providerInstanceId}
              onChange={(event) => {
                setProviderInstanceId(event.target.value);
                setModelSlug("");
              }}
            >
              <option value="">{gt`Auto-select strongest ready provider`}</option>
              {providers.map((provider) => (
                <option key={String(provider.instanceId)} value={String(provider.instanceId)}>
                  {provider.displayName || String(provider.driver)} ({String(provider.instanceId)})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor="pivot-cleanup-model-slug">
              <T>Provider Model</T>
            </label>
            {selectedProvider && selectedProvider.models.length > 0 ? (
              <select
                id="pivot-cleanup-model-slug"
                className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
                value={modelSlug}
                onChange={(event) => setModelSlug(event.target.value)}
              >
                <option value="">{gt`Provider default model`}</option>
                {selectedProvider.models.map((m) => (
                  <option key={m.slug} value={m.slug}>
                    {m.name || m.slug}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                id="pivot-cleanup-model-slug"
                value={modelSlug}
                placeholder={gt`Optional model slug`}
                onChange={(event) => setModelSlug(event.target.value)}
              />
            )}
          </div>
        </div>

        {/* Dry-Run A/B Benchmark */}
        <div className="rounded-lg border border-border bg-muted/30 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold">
                <T>Local Small Model vs Strong Model Dry-Run Benchmark</T>
              </div>
              <p className="text-2xs text-muted-foreground">
                <T>
                  Compare decisions side-by-side on up to 8 real files without deleting anything.
                </T>
              </p>
            </div>
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() =>
                onRunBenchmark({
                  limit: 8,
                  localModelPreset,
                  strongProviderInstanceId: providerInstanceId.trim() || null,
                  strongModelSlug: modelSlug.trim() || null,
                })
              }
            >
              <FlaskConicalIcon className="size-3.5" />
              <T>Run A/B Comparison</T>
            </Button>
          </div>

          {benchmarkResult ? (
            <div className="mt-3 space-y-2 border-t border-border pt-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant="secondary">
                  <T>
                    Samples: <Var>{benchmarkResult.sampleCount}</Var>
                  </T>
                </Badge>
                <Badge variant="default">
                  <T>
                    Verdict agreement:{" "}
                    <Var>{Math.round(benchmarkResult.verdictAgreementRate * 100)}</Var>%
                  </T>
                </Badge>
                <span className="text-2xs text-muted-foreground">
                  {benchmarkResult.localModelLabel} vs {benchmarkResult.strongModelLabel}
                </span>
              </div>
              <div className="divide-y divide-border rounded-md border border-border bg-background">
                {benchmarkResult.rows.map((row) => (
                  <div key={row.artifactId} className="space-y-1 p-2 text-2xs">
                    <div className="flex items-center justify-between gap-2">
                      <code className="truncate font-medium">{row.filePath}</code>
                      <span>{formatBytes(row.sizeBytes)}</span>
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      <div>
                        <T>
                          <span className="font-semibold">Local:</span>{" "}
                          <Var>{row.localDecision.verdict}</Var> (
                          <Var>{row.localDecision.lifecycle}</Var>,{" "}
                          <Var>{row.localDecision.latencyMs}</Var>ms):{" "}
                          <Var>{row.localDecision.reason}</Var>
                        </T>
                      </div>
                      <div>
                        <T>
                          <span className="font-semibold">Strong:</span>{" "}
                          <Var>{row.strongDecision.verdict}</Var> (
                          <Var>{row.strongDecision.lifecycle}</Var>,{" "}
                          <Var>{row.strongDecision.latencyMs}</Var>ms):{" "}
                          <Var>{row.strongDecision.reason}</Var>
                        </T>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* Three-tier Schedule & Scan Scope */}
      <section className="space-y-4 rounded-xl border border-border bg-card p-4">
        <h3 className="text-sm font-semibold">
          <T>Policy, Schedule & External Agents</T>
        </h3>

        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium">
              <T>Enable Live Tracking & Scheduled Tier 1 Cleanup</T>
            </div>
            <p className="text-2xs text-muted-foreground">
              <T>Track files after each Pivot-T3 run and periodically sweep expired Tier 1 junk.</T>
            </p>
          </div>
          <Switch checked={enabled} onCheckedChange={(val) => setEnabled(Boolean(val))} />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium">
              <T>Dry-Run Shadow Mode (Observe Only)</T>
            </div>
            <p className="text-2xs text-muted-foreground">
              <T>
                When on, scheduled Tier 1 sweeps only record predictions and never move files until
                you switch it off.
              </T>
            </p>
          </div>
          <Switch checked={dryRunOnly} onCheckedChange={(val) => setDryRunOnly(Boolean(val))} />
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="pivot-cleanup-hours">
              <T>Tier 1 Sweep Interval (hours)</T>
            </label>
            <Input
              id="pivot-cleanup-hours"
              type="number"
              min={1}
              max={168}
              value={scheduleHours}
              onChange={(e) => setScheduleHours(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="pivot-cleanup-quarantine-days">
              <T>Quarantine Retention (days)</T>
            </label>
            <Input
              id="pivot-cleanup-quarantine-days"
              type="number"
              min={1}
              max={90}
              value={quarantineDays}
              onChange={(e) => setQuarantineDays(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="pivot-cleanup-stale-days">
              <T>Tier 2 Stale Project Threshold (days)</T>
            </label>
            <Input
              id="pivot-cleanup-stale-days"
              type="number"
              min={1}
              max={365}
              value={staleDays}
              onChange={(e) => setStaleDays(e.target.value)}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium">
            <T>External Agent Sessions to Index on This Machine</T>
          </div>
          <div className="flex flex-wrap gap-3">
            {EXTERNAL_AGENTS.map((agent) => (
              <label key={agent} className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={externalAgents.includes(agent)}
                  onChange={() => toggleAgent(agent)}
                />
                <span className="capitalize">{agent}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium" htmlFor="pivot-cleanup-scan-roots">
            <T>Additional Multi-Project Directories to Scan (one absolute path per line)</T>
          </label>
          <textarea
            id="pivot-cleanup-scan-roots"
            rows={3}
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs"
            value={scanRootsText}
            placeholder="/path/to/extra-project-a&#10;/path/to/extra-project-b"
            onChange={(event) => setScanRootsText(event.target.value)}
          />
        </div>

        <div className="flex justify-end">
          <Button size="sm" disabled={busy || !canWrite} onClick={handleSave}>
            <SaveIcon className="size-3.5" />
            <T>Save Cleanup Settings</T>
          </Button>
        </div>
      </section>
    </div>
  );
}
