import { EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { ArtifactCleanupHubPage } from "../components/pivot/ArtifactCleanupHubPage";

interface CleanupHubSearch {
  readonly environmentId?: EnvironmentId | undefined;
  readonly tab?: "overview" | "review" | "quarantine" | "config" | undefined;
}

export const Route = createFileRoute("/_chat/cleanup-hub")({
  validateSearch: (search: Record<string, unknown>): CleanupHubSearch => ({
    environmentId:
      typeof search.environmentId === "string" && search.environmentId.trim().length > 0
        ? EnvironmentId.make(search.environmentId.trim())
        : undefined,
    tab:
      search.tab === "review" ||
      search.tab === "quarantine" ||
      search.tab === "config" ||
      search.tab === "overview"
        ? search.tab
        : undefined,
  }),
  component: ArtifactCleanupHubPage,
});
