import { describe, expect, it } from "vite-plus/test";

import {
  deleteGroupChatPreset,
  type PivotGroupChatConfigSnapshot,
  readGroupChatPresets,
  readLastGroupChatConfig,
  saveGroupChatPreset,
  writeLastGroupChatConfig,
} from "./pivotGroupChatPresets";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

const SAMPLE_CONFIG: PivotGroupChatConfigSnapshot = {
  members: [
    { instanceId: "codex", model: "gpt-6-astra" },
    { instanceId: "antigravity", model: "gemini-4-neon" },
    { instanceId: "antigravity", model: "claude-opus-5-5" },
  ],
  supervisor: { instanceId: "antigravity", model: "gemini-4-hydrogen" },
  mode: "fast",
  maxRounds: 12,
  stagnantLimit: 2,
  includeSourceContext: true,
};

describe("pivotGroupChatPresets", () => {
  it("persists and clamps last-used group chat config", () => {
    const storage = createMemoryStorage();
    expect(readLastGroupChatConfig(storage)).toBeNull();

    writeLastGroupChatConfig(
      {
        ...SAMPLE_CONFIG,
        maxRounds: 999,
        stagnantLimit: 0,
      },
      storage,
    );

    expect(readLastGroupChatConfig(storage)).toEqual({
      ...SAMPLE_CONFIG,
      maxRounds: 100,
      stagnantLimit: 1,
    });

    // Rejects invalid configs with fewer than 2 members
    writeLastGroupChatConfig(
      {
        ...SAMPLE_CONFIG,
        members: [{ instanceId: "codex", model: "gpt-6-astra" }],
      },
      storage,
    );
    expect(readLastGroupChatConfig(storage)?.members).toHaveLength(3);

    storage.setItem("pivot:group-chat:last-config:v1", "{bad json");
    expect(readLastGroupChatConfig(storage)).toBeNull();
  });

  it("saves, overwrites same-name presets (preserving id), and deletes presets", () => {
    const storage = createMemoryStorage();
    const first = saveGroupChatPreset("常用三人组", SAMPLE_CONFIG, storage);
    expect(first).not.toBeNull();
    expect(first?.presets).toHaveLength(1);
    const createdId = first!.preset.id;

    const second = saveGroupChatPreset(
      "深度审查档",
      {
        ...SAMPLE_CONFIG,
        mode: "deep",
        maxRounds: 25,
      },
      storage,
    );
    expect(second?.presets).toHaveLength(2);
    expect(readGroupChatPresets(storage).map((p) => p.name)).toContain("深度审查档");

    // Overwrite by case-insensitive matching name keeps the original id
    const updated = saveGroupChatPreset(
      " 常用三人组 ",
      {
        ...SAMPLE_CONFIG,
        maxRounds: 50,
      },
      storage,
    );
    expect(updated?.preset.id).toBe(createdId);
    expect(updated?.presets).toHaveLength(2);
    expect(updated?.preset.config.maxRounds).toBe(50);

    const remaining = deleteGroupChatPreset(createdId, storage);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.name).toBe("深度审查档");
  });
});
