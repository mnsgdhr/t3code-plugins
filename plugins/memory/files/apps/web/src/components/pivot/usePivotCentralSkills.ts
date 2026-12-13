import { dedupeProviderSkillsByName } from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentId, ServerProviderSkill } from "@t3tools/contracts";

import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";

/**
 * Fetches Pivot-T3's unified central skills (global + current project) and merges them
 * ahead of provider-specific skills so every agent—including SmartRouter—shares the same `$skill` catalog.
 */
export function useMergedPivotProviderSkills({
  environmentId,
  projectId,
  projectCwd,
  providerSkills,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: string | null;
  readonly projectCwd: string | null;
  readonly providerSkills: ReadonlyArray<ServerProviderSkill>;
}): ReadonlyArray<ServerProviderSkill> {
  const centralQuery = useEnvironmentQuery(
    environmentId
      ? serverEnvironment.pivotSkillList({
          environmentId,
          input: {
            projectId,
            projectCwd,
          },
        })
      : null,
  );

  const centralSkills: Array<ServerProviderSkill> = (centralQuery.data ?? [])
    .filter((skill) => skill.enabled)
    .map((skill) => ({
      name: skill.name,
      path: skill.path,
      description: skill.description || skill.name,
      scope: skill.scope === "project" ? "project" : "personal",
      enabled: true,
      userInvocable: true,
    }));

  if (centralSkills.length === 0) {
    return providerSkills;
  }
  return dedupeProviderSkillsByName([...centralSkills, ...providerSkills]);
}
