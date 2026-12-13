import { createFileRoute } from "@tanstack/react-router";

import { MemorySkillsHubPage } from "../components/pivot/MemorySkillsHubPage";

interface MemorySkillsSearch {
  readonly hubProjectId?: string | undefined;
  readonly hubTab?: "skills" | "memories" | undefined;
}

export const Route = createFileRoute("/_chat/memory-skills")({
  validateSearch: (search: Record<string, unknown>): MemorySkillsSearch => ({
    hubProjectId:
      typeof search.hubProjectId === "string" && search.hubProjectId.trim().length > 0
        ? search.hubProjectId.trim()
        : undefined,
    hubTab:
      search.hubTab === "memories" ? "memories" : search.hubTab === "skills" ? "skills" : undefined,
  }),
  component: MemorySkillsHubPage,
});
