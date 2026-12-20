import type { PivotQuarantineEntry } from "@t3tools/contracts";
import { T, Var } from "gt-react";
import { RotateCcwIcon, Trash2Icon } from "lucide-react";

import { formatBytes } from "../../lib/formatBytes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

export function ArtifactQuarantineTab({
  entries,
  busy,
  canWrite,
  onRestore,
  onPurge,
}: {
  readonly entries: ReadonlyArray<PivotQuarantineEntry>;
  readonly busy: boolean;
  readonly canWrite: boolean;
  readonly onRestore: (ids: ReadonlyArray<string>) => void;
  readonly onPurge: (ids: ReadonlyArray<string>) => void;
}) {
  const active = entries.filter((e) => e.status === "quarantined");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">
            <T>Recoverable Quarantine Trash</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>
              Files moved here by Tier 1 or manual approval can be restored to their original path
              before expiry.
            </T>
          </p>
        </div>
        {active.length > 0 ? (
          <Button
            size="xs"
            variant="destructive"
            disabled={busy || !canWrite}
            onClick={() => onPurge(active.map((e) => e.id))}
          >
            <Trash2Icon className="size-3.5" />
            <T>
              Purge all (<Var>{active.length}</Var>)
            </T>
          </Button>
        ) : null}
      </div>

      {entries.length === 0 ? (
        <div className="rounded-xl border border-border bg-card px-4 py-8 text-center text-xs text-muted-foreground">
          <T>Quarantine is empty.</T>
        </div>
      ) : (
        <div className="divide-y divide-border rounded-xl border border-border bg-card">
          {entries.map((entry) => (
            <div key={entry.id} className="flex items-start justify-between gap-4 px-4 py-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="break-all text-xs font-medium">{entry.originalPath}</code>
                  <Badge variant={entry.status === "quarantined" ? "default" : "secondary"}>
                    {entry.status}
                  </Badge>
                  <Badge variant="outline">{entry.sourceAgent}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">{entry.reason}</p>
                <p className="text-2xs text-muted-foreground">
                  <T>
                    Quarantined: <Var>{entry.quarantinedAt.slice(0, 16).replace("T", " ")}</Var> ·
                    Expires: <Var>{entry.expiresAt.slice(0, 10)}</Var>
                  </T>
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2">
                <span className="text-xs font-semibold tabular-nums">
                  {formatBytes(entry.sizeBytes)}
                </span>
                {entry.status === "quarantined" ? (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy || !canWrite}
                      onClick={() => onRestore([entry.id])}
                    >
                      <RotateCcwIcon className="size-3.5" />
                      <T>Restore</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="destructive"
                      disabled={busy || !canWrite}
                      onClick={() => onPurge([entry.id])}
                    >
                      <Trash2Icon className="size-3.5" />
                      <T>Purge</T>
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
