import { createFileRoute } from "@tanstack/react-router";

import { PivotAssistantPage } from "../components/pivot/PivotAssistantPage";

interface AssistantSearch {
  readonly tab?: "chat" | "connectors" | undefined;
}

export const Route = createFileRoute("/_chat/assistant")({
  validateSearch: (search: Record<string, unknown>): AssistantSearch => ({
    tab: search.tab === "connectors" ? "connectors" : search.tab === "chat" ? "chat" : undefined,
  }),
  component: PivotAssistantPage,
});
