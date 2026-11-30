import { expect, test } from "bun:test";

import { UsageUseCase, buildUsage, money, withDeviceWindow } from "../../src/application/usage.ts";
import { CapyError } from "../../src/domain/errors.ts";
import type { CapyPublicPort } from "../../src/ports/capy-public.ts";

function publicPort(overrides: Partial<CapyPublicPort> = {}): CapyPublicPort {
  return {
    async listModels() { return { items: [] }; },
    async *streamThread() {},
    async uploadFiles() { return []; },
    async usage() { return {}; },
    async balance() { return {}; },
    ...overrides,
  };
}

test("buildUsage：无余额 → used=100；不显示本期消费", () => {
  const usage = buildUsage(
    { tokens: { inputTokens: 10, outputTokens: 2 } },
    { remainingDollars: null, unlimited: false },
  );
  expect(usage.windows[0]).toMatchObject({ name: "余额", used: 100 });
  expect(usage.windows[0]?.display).toContain("无可用余额");
  expect(usage.windows.every((window) => window.name !== "本期消费")).toBe(true);
  expect(usage.windows.some((window) => window.name === "Token")).toBe(true);
});

test("buildUsage：有余额 → used=0；unlimited", () => {
  const paid = buildUsage(
    { tokens: { inputTokens: 1500, outputTokens: 200 } },
    { remainingDollars: 12.25, currency: "USD", periodEnd: "2026-12-01T00:00:00.000Z" },
  );
  expect(paid.windows[0]).toMatchObject({ name: "余额", used: 0 });
  expect(paid.windows[0]?.display).toContain("$12.25");
  expect(paid.windows[0]?.resetsAt).toBe("2026-12-01T00:00:00.000Z");

  const unlimited = buildUsage({}, { unlimited: true });
  expect(unlimited.windows[0]?.display).toBe("无限额度");
  expect(unlimited.plan).toBe("Unlimited");
});

test("withDeviceWindow：已连接/未连接", () => {
  const usage = withDeviceWindow(buildUsage({}, { remainingDollars: 1 }), {
    connected: true,
    name: "magpie-headless",
  });
  const device = usage.windows.find((window) => window.name === "无头设备");
  expect(device).toMatchObject({ used: 0, aside: true });
  expect(device?.display).toContain("magpie-headless");
});

test("money", () => {
  expect(money(12.25)).toBe("$12.25");
  expect(money(120)).toBe("$120");
});

test("UsageUseCase：Token 接口失败不丢余额", async () => {
  const useCase = new UsageUseCase({
    publicApi: publicPort({
      async usage() {
        throw new CapyError("upstream_unavailable", "usage down");
      },
      async balance() {
        return { remainingDollars: 5, currency: "USD" };
      },
    }),
  });
  const snapshot = await useCase.load("capy_key");
  expect(snapshot.error).toBeUndefined();
  expect(snapshot.balance).toBe("$5.00");
  expect(snapshot.windows.some((window) => window.name === "余额")).toBe(true);
  expect(snapshot.windows.some((window) => window.name === "Token")).toBe(false);
});

test("UsageUseCase：余额接口失败仍返回 error", async () => {
  const useCase = new UsageUseCase({
    publicApi: publicPort({
      async balance() {
        throw new CapyError("upstream_unavailable", "balance down");
      },
    }),
  });
  const snapshot = await useCase.load("capy_key");
  expect(snapshot.windows).toEqual([]);
  expect(snapshot.error).toContain("balance down");
});

test("UsageUseCase：两个接口都失败仍返回 error", async () => {
  const useCase = new UsageUseCase({
    publicApi: publicPort({
      async usage() {
        throw new CapyError("upstream_unavailable", "usage down");
      },
      async balance() {
        throw new CapyError("upstream_unavailable", "balance down");
      },
    }),
  });
  const snapshot = await useCase.load("capy_key");
  expect(snapshot.windows).toEqual([]);
  expect(snapshot.error).toContain("balance down");
});

test("UsageUseCase：登录失效继续抛 sign_in_required", async () => {
  const useCase = new UsageUseCase({
    publicApi: publicPort({
      async balance() {
        throw new CapyError("sign_in_required", "expired");
      },
    }),
  });
  await expect(useCase.load("capy_key")).rejects.toThrow("expired");
});
