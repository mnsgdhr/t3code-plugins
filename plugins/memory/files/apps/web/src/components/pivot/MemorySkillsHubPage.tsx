import type {
  EnvironmentId,
  PivotCuratorUpdateConfigInput,
  PivotManagedSkill,
  PivotMemoryExtractProjectResult,
  PivotMemoryImportExternalResult,
  PivotMemoryItem,
  PivotMemoryPromoteToSkillResult,
  PivotMemoryRecallPreviewResult,
  PivotMemorySaveInput,
  PivotMemoryStatus,
  PivotSkillEnrichResult,
  PivotSkillImportResult,
  PivotSkillSaveInput,
  PivotSkillScope,
  PivotSkillSyncTarget,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, Var, useGT, useLocale } from "gt-react";
import { ArrowLeftIcon, BrainIcon, WrenchIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { useProjects, useThreadShells } from "../../state/entities";
import {
  useEnvironmentIdentities,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { MemoryCenterTab } from "./MemoryCenterTab";
import { selectDefaultWarRoomProject } from "./pivotLiveThreadSync";
import { SkillLibraryTab } from "./SkillLibraryTab";
import { usePivotAction } from "./usePivotAction";

export function MemorySkillsHubPage() {
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/memory-skills" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environments = useEnvironmentIdentities();
  const providersByEnv = useEnvironmentProviders();
  const projects = useProjects();
  const allThreadShells = useThreadShells();

  const selectableProjects = projects.filter(
    (project) => !project.archivedAt && !project.isScratch,
  );
  const primaryEnvProjects = primaryEnvironmentId
    ? selectableProjects.filter((project) => project.environmentId === primaryEnvironmentId)
    : selectableProjects;

  const defaultProject =
    selectDefaultWarRoomProject(primaryEnvProjects, allThreadShells) ??
    selectDefaultWarRoomProject(selectableProjects, allThreadShells);
  const [overrideProjectId, setOverrideProjectId] = useState<string | null>(null);
  const activeTab: "skills" | "memories" = search.hubTab === "memories" ? "memories" : "skills";
  const { isBusy, errorMessage, setErrorMessage, runAction } = usePivotAction<string>();
  const [lastImportResult, setLastImportResult] = useState<PivotSkillImportResult | null>(null);
  const [lastEnrichResult, setLastEnrichResult] = useState<PivotSkillEnrichResult | null>(null);
  const [lastImportMemoriesResult, setLastImportMemoriesResult] =
    useState<PivotMemoryImportExternalResult | null>(null);
  const [lastPromotedResult, setLastPromotedResult] =
    useState<PivotMemoryPromoteToSkillResult | null>(null);
  const [recallPreviewResult, setRecallPreviewResult] =
    useState<PivotMemoryRecallPreviewResult | null>(null);
  const [lastExtractResult, setLastExtractResult] =
    useState<PivotMemoryExtractProjectResult | null>(null);

  const requestedProjectId = overrideProjectId ?? search.hubProjectId ?? null;
  const activeProject =
    (requestedProjectId
      ? selectableProjects.find((p) => String(p.id) === requestedProjectId)
      : null) ??
    defaultProject ??
    selectableProjects[0] ??
    null;

  const targetEnvironmentId: EnvironmentId | null =
    activeProject?.environmentId ?? primaryEnvironmentId ?? environments[0]?.environmentId ?? null;
  const providers = targetEnvironmentId ? (providersByEnv.get(targetEnvironmentId) ?? []) : [];
  const canManageSkills = useAtomValue(
    serverEnvironment.pivotSkillSave.permissionAtom(targetEnvironmentId),
  );
  const canManageMemories = useAtomValue(
    serverEnvironment.pivotMemorySave.permissionAtom(targetEnvironmentId),
  );
  const envLabelById = new Map(environments.map((env) => [String(env.environmentId), env.label]));

  const projectId = activeProject ? String(activeProject.id) : null;
  const projectCwd = activeProject?.workspaceRoot ?? null;
  const activeProjectName = activeProject?.title ?? gt`Global environment`;

  const skillsQuery = useEnvironmentQuery(
    targetEnvironmentId
      ? serverEnvironment.pivotSkillList({
          environmentId: targetEnvironmentId,
          input: { projectId, projectCwd },
        })
      : null,
  );

  const memoriesQuery = useEnvironmentQuery(
    targetEnvironmentId
      ? serverEnvironment.pivotMemoryList({
          environmentId: targetEnvironmentId,
          input: { projectId, includeAllProjects: true },
        })
      : null,
  );

  const externalMemoryScanQuery = useEnvironmentQuery(
    targetEnvironmentId
      ? serverEnvironment.pivotMemoryScanExternal({
          environmentId: targetEnvironmentId,
          input: { projectCwd },
        })
      : null,
  );

  const rulesQuery = useEnvironmentQuery(
    targetEnvironmentId && projectId && projectCwd
      ? serverEnvironment.pivotMemoryProjectRules({
          environmentId: targetEnvironmentId,
          input: { projectId, projectCwd },
        })
      : null,
  );

  const curatorStatusQuery = useEnvironmentQuery(
    targetEnvironmentId
      ? serverEnvironment.pivotMemoryCuratorStatus({
          environmentId: targetEnvironmentId,
          input: { limit: 8 },
        })
      : null,
  );

  const saveSkillCmd = useAtomCommand(serverEnvironment.pivotSkillSave, {
    label: "pivot skill save",
  });
  const deleteSkillCmd = useAtomCommand(serverEnvironment.pivotSkillDelete, {
    label: "pivot skill delete",
  });
  const toggleSkillCmd = useAtomCommand(serverEnvironment.pivotSkillToggle, {
    label: "pivot skill toggle",
  });
  const importSkillCmd = useAtomCommand(serverEnvironment.pivotSkillImport, {
    label: "pivot skill import",
  });
  const enrichSkillsCmd = useAtomCommand(serverEnvironment.pivotSkillEnrichAll, {
    label: "pivot skill enrich all",
  });
  const syncSymlinksCmd = useAtomCommand(serverEnvironment.pivotSkillSyncSymlinks, {
    label: "pivot skill sync symlinks",
  });

  const saveMemoryCmd = useAtomCommand(serverEnvironment.pivotMemorySave, {
    label: "pivot memory save",
  });
  const updateMemoryStatusCmd = useAtomCommand(serverEnvironment.pivotMemoryUpdateStatus, {
    label: "pivot memory update status",
  });
  const deleteMemoryCmd = useAtomCommand(serverEnvironment.pivotMemoryDelete, {
    label: "pivot memory delete",
  });
  const extractMemoryCmd = useAtomCommand(serverEnvironment.pivotMemoryExtractProject, {
    label: "pivot memory extract project",
  });
  const syncRulesCmd = useAtomCommand(serverEnvironment.pivotMemorySyncProjectRules, {
    label: "pivot memory sync rules",
  });
  const importExternalMemoriesCmd = useAtomCommand(serverEnvironment.pivotMemoryImportExternal, {
    label: "pivot memory import external",
  });
  const promoteToSkillCmd = useAtomCommand(serverEnvironment.pivotMemoryPromoteToSkill, {
    label: "pivot memory promote to skill",
  });
  const recallPreviewCmd = useAtomCommand(serverEnvironment.pivotMemoryRecallPreview, {
    label: "pivot memory recall preview",
  });
  const updateCuratorConfigCmd = useAtomCommand(serverEnvironment.pivotMemoryCuratorUpdateConfig, {
    label: "pivot memory curator update config",
  });
  const runCuratorCmd = useAtomCommand(serverEnvironment.pivotMemoryCuratorRun, {
    label: "pivot memory curator run",
  });

  const refreshAll = () => {
    skillsQuery.refresh();
    memoriesQuery.refresh();
    externalMemoryScanQuery.refresh();
    rulesQuery.refresh();
    curatorStatusQuery.refresh();
  };

  const handleBackToChat = () => {
    void navigate({ to: "/" });
  };

  const handleOpenThread = (threadId: string) => {
    if (!targetEnvironmentId) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: targetEnvironmentId, threadId },
    });
  };

  const handleSelectTab = (nextTab: "skills" | "memories") => {
    if (nextTab === activeTab) return;
    void navigate({
      to: "/memory-skills",
      search: (prev) => ({ ...prev, hubTab: nextTab }),
    });
  };

  const handleSaveSkill = (input: PivotSkillSaveInput) => {
    if (!targetEnvironmentId || !canManageSkills) return;
    void runAction(
      "saveSkill",
      () => saveSkillCmd({ environmentId: targetEnvironmentId, input }),
      gt`Could not save skill.`,
    ).then((res) => {
      if (res !== null) skillsQuery.refresh();
    });
  };

  const handleDeleteSkill = (skill: PivotManagedSkill) => {
    if (!targetEnvironmentId || !canManageSkills) return;
    void runAction(
      "deleteSkill",
      () =>
        deleteSkillCmd({
          environmentId: targetEnvironmentId,
          input: {
            id: skill.id,
            scope: skill.scope,
            projectCwd: skill.scope === "project" ? projectCwd : null,
          },
        }),
      gt`Could not delete skill.`,
    ).then((res) => {
      if (res !== null) skillsQuery.refresh();
    });
  };

  const handleToggleSkill = (
    skill: PivotManagedSkill,
    patch: { enabled?: boolean; autoMatch?: boolean },
  ) => {
    if (!targetEnvironmentId || !canManageSkills) return;
    void runAction(
      "toggleSkill",
      () =>
        toggleSkillCmd({
          environmentId: targetEnvironmentId,
          input: { id: skill.id, ...patch },
        }),
      gt`Could not update skill status.`,
    ).then((res) => {
      if (res !== null) skillsQuery.refresh();
    });
  };

  const handleImportExternal = (scope: PivotSkillScope) => {
    if (!targetEnvironmentId || !canManageSkills) return;
    void runAction(
      "importExternalSkills",
      () =>
        importSkillCmd({
          environmentId: targetEnvironmentId,
          input: {
            scope,
            projectId: scope === "project" ? projectId : null,
            projectCwd: scope === "project" ? projectCwd : null,
            locale,
          },
        }),
      gt`Could not import skills.`,
    ).then((res) => {
      if (res === null) return;
      setLastImportResult(res);
      skillsQuery.refresh();
    });
  };

  const handleEnrichSkills = (force = false) => {
    if (!targetEnvironmentId || !canManageSkills) return;
    void runAction(
      "enrichSkills",
      () =>
        enrichSkillsCmd({
          environmentId: targetEnvironmentId,
          input: {
            projectId,
            projectCwd,
            locale,
            force,
          },
        }),
      gt`Could not generate skill tags and descriptions.`,
    ).then((res) => {
      if (res === null) return;
      setLastEnrichResult(res);
      skillsQuery.refresh();
    });
  };

  const handleSyncSymlinks = (
    skill: PivotManagedSkill,
    targets: ReadonlyArray<PivotSkillSyncTarget>,
  ) => {
    if (!targetEnvironmentId || !canManageSkills) return;
    void runAction(
      "syncSymlinks",
      () =>
        syncSymlinksCmd({
          environmentId: targetEnvironmentId,
          input: {
            id: skill.id,
            targets: [...targets],
            projectCwd: skill.scope === "project" ? projectCwd : null,
          },
        }),
      gt`Could not sync symlinks.`,
    ).then((res) => {
      if (res !== null) skillsQuery.refresh();
    });
  };

  const handleSaveMemory = (input: PivotMemorySaveInput) => {
    if (!targetEnvironmentId || !canManageMemories) return;
    void runAction(
      "saveMemory",
      () => saveMemoryCmd({ environmentId: targetEnvironmentId, input }),
      gt`Could not save memory.`,
    ).then((res) => {
      if (res !== null) memoriesQuery.refresh();
    });
  };

  const handleUpdateMemoryStatus = (
    id: string,
    patch: { readonly status?: PivotMemoryStatus; readonly pinned?: boolean },
  ) => {
    if (!targetEnvironmentId || !canManageMemories) return;
    void runAction(
      "updateMemoryStatus",
      () =>
        updateMemoryStatusCmd({
          environmentId: targetEnvironmentId,
          input: { id, ...patch },
        }),
      gt`Could not update memory status.`,
    ).then((res) => {
      if (res !== null) memoriesQuery.refresh();
    });
  };

  const handleDeleteMemory = (id: string) => {
    if (!targetEnvironmentId || !canManageMemories) return;
    void runAction(
      "deleteMemory",
      () =>
        deleteMemoryCmd({
          environmentId: targetEnvironmentId,
          input: { id },
        }),
      gt`Could not delete memory.`,
    ).then((res) => {
      if (res !== null) memoriesQuery.refresh();
    });
  };

  const handleExtractProject = () => {
    if (!targetEnvironmentId || !projectId || !canManageMemories) return;
    void runAction(
      "extractProjectMemories",
      () =>
        extractMemoryCmd({
          environmentId: targetEnvironmentId,
          input: { projectId },
        }),
      gt`Could not extract project memories.`,
    ).then((res) => {
      if (res === null) return;
      setLastExtractResult(res);
      memoriesQuery.refresh();
    });
  };

  const handleSyncProjectRules = (direction: "import_from_agents_md" | "export_to_agents_md") => {
    if (!targetEnvironmentId || !projectId || !projectCwd || !canManageMemories) return;
    void runAction(
      "syncProjectRules",
      () =>
        syncRulesCmd({
          environmentId: targetEnvironmentId,
          input: { projectId, projectCwd, direction },
        }),
      gt`Could not sync project rules.`,
    ).then((res) => {
      if (res !== null) refreshAll();
    });
  };

  const handleImportExternalMemories = () => {
    if (!targetEnvironmentId || !canManageMemories) return;
    void runAction(
      "importExternalMemories",
      () =>
        importExternalMemoriesCmd({
          environmentId: targetEnvironmentId,
          input: { projectId, projectCwd, locale },
        }),
      gt`Could not import agent memories.`,
    ).then((res) => {
      if (res === null) return;
      setLastImportMemoriesResult(res);
      memoriesQuery.refresh();
      externalMemoryScanQuery.refresh();
    });
  };

  const handlePromoteMemoryToSkill = (memory: PivotMemoryItem, customSkillName?: string) => {
    if (!targetEnvironmentId || !canManageMemories || !canManageSkills) return;
    void runAction(
      "promoteMemoryToSkill",
      () =>
        promoteToSkillCmd({
          environmentId: targetEnvironmentId,
          input: {
            memoryId: memory.id,
            ...(customSkillName ? { skillName: customSkillName } : {}),
            scope: "global",
            projectId,
            projectCwd,
            locale,
          },
        }),
      gt`Could not create skill from memory.`,
    ).then((res) => {
      if (res === null) return;
      setLastPromotedResult(res);
      memoriesQuery.refresh();
      skillsQuery.refresh();
    });
  };

  const handleRecallPreview = (query: string, includeAllProjects: boolean) => {
    const trimmed = query.trim();
    if (!targetEnvironmentId || !trimmed) return;
    void runAction(
      "recallPreview",
      () =>
        recallPreviewCmd({
          environmentId: targetEnvironmentId,
          input: {
            query: trimmed,
            projectId,
            projectCwd,
            includeAllProjects,
            locale,
          },
        }),
      gt`Could not search project memories.`,
    ).then((res) => {
      if (res !== null) setRecallPreviewResult(res);
    });
  };

  const handleUpdateCuratorConfig = (input: PivotCuratorUpdateConfigInput) => {
    if (!targetEnvironmentId || !canManageMemories) return;
    void runAction(
      "updateCuratorConfig",
      () =>
        updateCuratorConfigCmd({
          environmentId: targetEnvironmentId,
          input,
        }),
      gt`Could not update curator settings.`,
    ).then((res) => {
      if (res !== null) curatorStatusQuery.refresh();
    });
  };

  const handleRunCurator = () => {
    if (!targetEnvironmentId || !canManageMemories) return;
    void runAction(
      "runCurator",
      () =>
        runCuratorCmd({
          environmentId: targetEnvironmentId,
          input: {
            projectId,
            projectCwd,
            locale,
            limit: 8,
            trigger: "manual",
          },
        }),
      gt`Automatic review failed.`,
    ).then((res) => {
      if (res === null) return;
      memoriesQuery.refresh();
      skillsQuery.refresh();
      curatorStatusQuery.refresh();
    });
  };

  const skills = skillsQuery.data ?? [];
  const memories = memoriesQuery.data ?? [];
  const pendingCount = memories.filter((m) => m.status === "pending").length;

  return (
    <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <div className="flex w-full items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={handleBackToChat}
              className="shrink-0"
            >
              <ArrowLeftIcon className="size-3.5" />
              <span className="hidden sm:inline">
                <T>Back to chat</T>
              </span>
            </Button>

            <WorkspaceBreadcrumb ariaLabel={gt`Memory and skills center`}>
              <WorkspaceBreadcrumbItem>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                  {activeProject ? (
                    <ProjectFavicon project={activeProject} className="size-3.5" />
                  ) : null}
                  <span className="max-w-36 truncate">{activeProjectName}</span>
                </span>
              </WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbSeparator>
              <WorkspaceBreadcrumbItem current>
                <WorkspaceBreadcrumbText>
                  <span className="inline-flex items-center gap-1.5">
                    <BrainIcon className="size-3.5 text-pivot-accent" />
                    <T>Memory and skills center</T>
                  </span>
                </WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="inline-flex rounded-lg border border-border bg-card/80 p-0.5 text-xs">
              <button
                type="button"
                data-testid="hub-tab-skills"
                onClick={() => handleSelectTab("skills")}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1 font-medium transition",
                  activeTab === "skills"
                    ? "bg-pivot-accent/15 text-pivot-accent"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <WrenchIcon className="size-3.5" />
                <T>Skill library</T>
              </button>
              <button
                type="button"
                data-testid="hub-tab-memories"
                onClick={() => handleSelectTab("memories")}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1 font-medium transition",
                  activeTab === "memories"
                    ? "bg-pivot-accent/15 text-pivot-accent"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <BrainIcon className="size-3.5" />
                <T>Memory library <Var>{pendingCount > 0 ? ` (${pendingCount})` : ""}</Var></T>
              </button>
            </div>

            {selectableProjects.length > 1 ? (
              <select
                aria-label={gt`Choose project`}
                value={projectId ?? ""}
                onChange={(event) => {
                  setOverrideProjectId(event.target.value);
                  setErrorMessage(null);
                  setLastImportResult(null);
                  setLastEnrichResult(null);
                  setLastImportMemoriesResult(null);
                  setLastPromotedResult(null);
                  setRecallPreviewResult(null);
                  setLastExtractResult(null);
                }}
                className="h-7 max-w-52 rounded-lg border border-border bg-card px-2 text-xs font-medium text-foreground outline-none focus:border-pivot-accent"
              >
                {selectableProjects.map((project) => {
                  const envLabel = envLabelById.get(String(project.environmentId));
                  return (
                    <option key={String(project.id)} value={String(project.id)}>
                      {environments.length > 1 && envLabel
                        ? `${project.title} (${envLabel})`
                        : project.title}
                    </option>
                  );
                })}
              </select>
            ) : null}
          </div>
        </div>
      </WorkspacePageHeader>

      {errorMessage ? (
        <div className="mx-6 mt-3 flex items-center justify-between rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="cursor-pointer font-medium hover:underline"
          >
            <T>Close</T>
          </button>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both px-6 py-5">
        <div className="mx-auto max-w-5xl">
          {activeTab === "skills" ? (
            <SkillLibraryTab
              skills={skills}
              projectId={projectId}
              projectCwd={projectCwd}
              isBusy={isBusy || !canManageSkills}
              lastImportResult={lastImportResult}
              lastEnrichResult={lastEnrichResult}
              onSaveSkill={handleSaveSkill}
              onDeleteSkill={handleDeleteSkill}
              onToggleSkill={handleToggleSkill}
              onImportExternal={handleImportExternal}
              onEnrichSkills={handleEnrichSkills}
              onSyncSymlinks={handleSyncSymlinks}
            />
          ) : (
            <MemoryCenterTab
              memories={memories}
              providers={providers}
              projectId={projectId}
              projectName={activeProject?.title ?? null}
              projectCwd={projectCwd}
              ruleFiles={rulesQuery.data?.files ?? []}
              externalScan={externalMemoryScanQuery.data ?? null}
              curatorStatus={curatorStatusQuery.data ?? null}
              isBusy={isBusy || !canManageMemories}
              lastImportResult={lastImportMemoriesResult}
              lastPromotedResult={lastPromotedResult}
              lastExtractResult={lastExtractResult}
              recallPreviewResult={recallPreviewResult}
              onSaveMemory={handleSaveMemory}
              onUpdateStatus={handleUpdateMemoryStatus}
              onDeleteMemory={handleDeleteMemory}
              onImportExternalMemories={handleImportExternalMemories}
              onUpdateCuratorConfig={handleUpdateCuratorConfig}
              onRunCurator={handleRunCurator}
              onPromoteToSkill={handlePromoteMemoryToSkill}
              onRecallPreview={handleRecallPreview}
              onExtractProject={handleExtractProject}
              onSyncProjectRules={handleSyncProjectRules}
              onOpenThread={handleOpenThread}
              onJumpToSkillsTab={() => handleSelectTab("skills")}
            />
          )}
        </div>
      </div>
    </SidebarInset>
  );
}
