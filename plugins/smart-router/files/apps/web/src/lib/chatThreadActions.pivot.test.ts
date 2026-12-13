import { ProviderInstanceId, type ModelSelection } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { resolveNewThreadModelSelectionOverride } from "./chatThreadActions";

const PROJECT_DEFAULT_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "project-default",
};
const CARRIED_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "carried-model",
};
const SMART_ROUTER_DEFAULT_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("smartRouter"),
  model: "smart-auto",
};
const LAST_USED_SELECTION: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-4-6",
};

describe("chatThreadActions (Pivot)", () => {
  it("prioritizes the user's last-used selection over project default, smartRouter, and carry", () => {
    expect(
      resolveNewThreadModelSelectionOverride({
        lastUsedSelection: LAST_USED_SELECTION,
        smartRouterDefaultSelection: SMART_ROUTER_DEFAULT_SELECTION,
        projectDefaultSelection: PROJECT_DEFAULT_SELECTION,
        carrySelection: CARRIED_SELECTION,
        carrySourceDraftId: "draft-a",
        destinationDraftId: "draft-b",
      }),
    ).toEqual(LAST_USED_SELECTION);
  });

  it("defaults to smartRouter when there is no last-used or explicit project default selection", () => {
    expect(
      resolveNewThreadModelSelectionOverride({
        lastUsedSelection: null,
        smartRouterDefaultSelection: SMART_ROUTER_DEFAULT_SELECTION,
        projectDefaultSelection: null,
        carrySelection: CARRIED_SELECTION,
        carrySourceDraftId: "draft-a",
        destinationDraftId: "draft-b",
      }),
    ).toEqual(SMART_ROUTER_DEFAULT_SELECTION);
  });
});
