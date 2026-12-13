import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { PivotGroupChatPage } from "../components/pivot/PivotGroupChatPage";

export interface GroupChatSearch {
  readonly chatId?: string | undefined;
  readonly create?: string | undefined;
  readonly environmentId?: EnvironmentId | undefined;
  readonly projectId?: ProjectId | undefined;
  readonly fromThreadId?: string | undefined;
}

function trimmedParam(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

export const Route = createFileRoute("/_chat/group-chat")({
  validateSearch: (search: Record<string, unknown>): GroupChatSearch => {
    const rawEnvironmentId = trimmedParam(search.environmentId);
    const rawProjectId = trimmedParam(search.projectId);
    return {
      chatId: trimmedParam(search.chatId),
      create: trimmedParam(search.create),
      environmentId: rawEnvironmentId ? EnvironmentId.make(rawEnvironmentId) : undefined,
      projectId: rawProjectId ? ProjectId.make(rawProjectId) : undefined,
      fromThreadId: trimmedParam(search.fromThreadId),
    };
  },
  component: PivotGroupChatPage,
});
