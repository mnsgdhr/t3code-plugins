import type { PivotDevlogEntry } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveEntrySubRequirements } from "./projectDevlogSubRequirements";

const BASE_ENTRY: PivotDevlogEntry = {
  id: "req-1",
  ordinal: 1,
  title: "本地复刻 TradingView 看盘工具",
  summary: "实现本地 K 线看盘、指标脚本与真实行情接入",
  status: "completed",
  changes: ["完成框架搭建", "补全真实行情源"],
  threadIds: ["t-1"],
  iterations: [
    {
      id: "iter-1",
      threadId: "t-1",
      threadTitle: "规划本地 TradingView 看盘工具",
      messageId: "m-1",
      userPrompt: "我想做一个本地运行的 TradingView 看盘工具",
      changeSummary: "搭建 K 线渲染与基础指标框架",
      createdAt: "2026-11-27T01:00:00.000Z",
    },
    {
      id: "iter-2",
      threadId: "t-1",
      threadTitle: "规划本地 TradingView 看盘工具",
      messageId: "m-2",
      userPrompt: "呃，我看很多按钮都不能点，数据还是假的 ![image.png](t3-context://v1/image/abc)",
      changeSummary: "修复不可点击按钮并接入真实行情源",
      createdAt: "2026-11-27T02:00:00.000Z",
    },
  ],
  firstRequestedAt: "2026-11-27T01:00:00.000Z",
  lastUpdatedAt: "2026-11-27T02:00:00.000Z",
  userEdited: false,
};

describe("resolveEntrySubRequirements", () => {
  it("uses structured subRequirements and binds matching iterations", () => {
    const resolved = resolveEntrySubRequirements({
      ...BASE_ENTRY,
      subRequirements: [
        {
          id: "sub-1",
          title: "K 线与指标框架搭建",
          summary: "实现本地 K 线图表渲染和自定义指标系统",
          iterationIds: ["iter-1"],
          createdAt: "2026-11-27T01:00:00.000Z",
          lastUpdatedAt: "2026-11-27T01:00:00.000Z",
        },
        {
          id: "sub-2",
          title: "修复交互并接入真实行情",
          summary: "修复空白按钮并对接币安、OKX 与股票市场行情",
          iterationIds: ["iter-2"],
          createdAt: "2026-11-27T02:00:00.000Z",
          lastUpdatedAt: "2026-11-27T02:00:00.000Z",
        },
      ],
    });

    expect(resolved).toHaveLength(2);
    expect(resolved[0]?.title).toBe("K 线与指标框架搭建");
    expect(resolved[0]?.iterations.map((it) => it.id)).toEqual(["iter-1"]);
    expect(resolved[1]?.title).toBe("修复交互并接入真实行情");
    expect(resolved[1]?.iterations.map((it) => it.id)).toEqual(["iter-2"]);
  });

  it("gracefully derives cleaned sub-requirement summaries for legacy entries without subRequirements", () => {
    const resolved = resolveEntrySubRequirements(BASE_ENTRY);
    expect(resolved).toHaveLength(2);
    expect(resolved[0]?.ordinal).toBe(1);
    expect(resolved[1]?.ordinal).toBe(2);
    // Conversational fillers and embedded image placeholders should be cleaned up.
    expect(resolved[1]?.title).not.toContain("t3-context://");
    expect(resolved[1]?.title.startsWith("呃")).toBe(false);
    expect(resolved[1]?.iterations.map((it) => it.id)).toEqual(["iter-2"]);
  });

  it("defensively merges duplicate-title subRequirements for remote/older server payloads", () => {
    const baseTime = "2026-12-02T12:08:00.000Z";
    const entry: PivotDevlogEntry = {
      ...BASE_ENTRY,
      id: "req-15",
      ordinal: 15,
      title: "模拟服务器压力测试",
      iterations: [
        {
          id: "i-1",
          threadId: "t-stress",
          threadTitle: "模拟服务器压力测试",
          messageId: "m-1",
          userPrompt: "验证服务器压力测试是否会触发风控",
          changeSummary: "第 1 轮压测",
          createdAt: "2026-12-02T12:08:00.000Z",
        },
        {
          id: "i-2",
          threadId: "t-stress",
          threadTitle: "模拟服务器压力测试",
          messageId: "m-2",
          userPrompt: "模拟单并发压力测试",
          changeSummary: "单并发压测",
          createdAt: "2026-12-02T12:21:00.000Z",
        },
        {
          id: "i-3",
          threadId: "t-stress",
          threadTitle: "模拟服务器压力测试",
          messageId: "m-3",
          userPrompt: "接入OKX行情数据源做压测",
          changeSummary: "接入 OKX 行情数据源",
          createdAt: "2026-12-02T12:49:00.000Z",
        },
      ],
      subRequirements: [
        {
          id: "sub-1",
          title: "触发风控机制验证",
          summary: "验证服务器压力测试是否会触发风控",
          iterationIds: ["i-1"],
          createdAt: baseTime,
          lastUpdatedAt: baseTime,
        },
        {
          id: "sub-2",
          title: "触发风控机制验证",
          summary: "模拟单并发压力测试",
          iterationIds: ["i-2"],
          createdAt: "2026-12-02T12:21:00.000Z",
          lastUpdatedAt: "2026-12-02T12:21:00.000Z",
        },
        {
          id: "sub-3",
          title: "接入OKX行情数据源",
          summary: "接入 OKX 行情数据源做压测",
          iterationIds: ["i-3"],
          createdAt: "2026-12-02T12:49:00.000Z",
          lastUpdatedAt: "2026-12-02T12:49:00.000Z",
        },
      ],
    };

    const resolved = resolveEntrySubRequirements(entry);
    expect(resolved).toHaveLength(2);
    expect(resolved[0]?.ordinal).toBe(1);
    expect(resolved[0]?.title).toBe("触发风控机制验证");
    expect(resolved[0]?.iterations.map((it) => it.id)).toEqual(["i-1", "i-2"]);
    expect(resolved[0]?.summary).toContain("模拟单并发压力测试");
    expect(resolved[1]?.ordinal).toBe(2);
    expect(resolved[1]?.title).toBe("接入OKX行情数据源");
  });
});
