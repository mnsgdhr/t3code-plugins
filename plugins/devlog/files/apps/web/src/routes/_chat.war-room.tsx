import { createFileRoute } from "@tanstack/react-router";

import { ProjectDevlogPage } from "../components/pivot/ProjectDevlogPage";

interface WarRoomDevlogSearch {
  readonly devlogEnvironmentId?: string | undefined;
  readonly devlogProjectId?: string | undefined;
  readonly fromThreadId?: string | undefined;
}

export const Route = createFileRoute("/_chat/war-room")({
  validateSearch: (search: Record<string, unknown>): WarRoomDevlogSearch => ({
    devlogEnvironmentId:
      typeof search.devlogEnvironmentId === "string" && search.devlogEnvironmentId.trim().length > 0
        ? search.devlogEnvironmentId.trim()
        : undefined,
    devlogProjectId:
      typeof search.devlogProjectId === "string" && search.devlogProjectId.trim().length > 0
        ? search.devlogProjectId.trim()
        : undefined,
    fromThreadId:
      typeof search.fromThreadId === "string" && search.fromThreadId.trim().length > 0
        ? search.fromThreadId.trim()
        : undefined,
  }),
  component: ProjectDevlogPage,
});
