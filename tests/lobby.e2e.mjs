import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { keyboard, launchGame, screenLayout } from "./helpers.mjs";

test("inline entry, mobile artwork, guest departure and host dissolution", async (t) => {
  const url = await launchGame(t);
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : "chrome",
    executablePath: process.env.CHROME_PATH,
  });
  t.after(() => browser.close());
  const host = await browser.newPage({ viewport: { width: 320, height: 568 } });
  const guest = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  await Promise.all([host.goto(url), guest.goto(url)]);
  async function checkFrame(page) {
    const frame = await page.locator(".museum").boundingBox();
    const { width, height } = page.viewportSize();
    assert.ok(Math.abs(frame.x + frame.width / 2 - width / 2) < 5);
    assert.ok(Math.abs(frame.y + frame.height / 2 - height / 2) < 5);
    assert.ok(frame.y >= 0 && frame.y + frame.height <= height);
  }
  await checkFrame(host);
  await checkFrame(guest);
  const heights = await host
    .locator("form button")
    .evaluateAll((buttons) =>
      buttons.map((b) => b.getBoundingClientRect().height),
    );
  assert.ok(Math.abs(heights[0] - heights[1]) < 0.01, "Scaled buttons must have equal heights");
  const entryLayout = () => screenLayout(host, "main, .museum, .museum h1, .museum input, .museum button, .mode-option");
  const restingLayout = await entryLayout();
  await host.getByLabel("画家艺名").fill("房主");
  for (const [height, top] of [[520, 0], [410, 0], [365, 0], [310, 72], [260, 110]]) {
    await keyboard(host, height, top);
    assert.deepEqual(await entryLayout(), restingLayout, "The keyboard must not move or resize the entry form");
  }
  await keyboard(host);
  await host.getByRole("button", { name: "加入房间" }).click();
  const codeInput = host.getByLabel("房间号", { exact: true });
  assert.ok(await codeInput.evaluate(el => document.activeElement === el));
  const joinLayout = await entryLayout();
  await keyboard(host, 260, 110);
  await host.getByLabel("画家艺名").press("Enter");
  assert.ok(await codeInput.evaluate(el => document.activeElement === el));
  assert.deepEqual(await entryLayout(), joinLayout);
  await keyboard(host);
  await host.getByRole("button", { name: "收起" }).click();
  assert.deepEqual(await entryLayout(), restingLayout);
  await checkFrame(host);
  const cdp = await host.context().newCDPSession(host);
  await host.setViewportSize({ width: 390, height: 844 });
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 34 } });
  await host.getByLabel("画家艺名").focus();
  const safeLayout = await entryLayout();
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 0 } });
  await keyboard(host, 410, 60);
  assert.deepEqual(await entryLayout(), safeLayout);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 34 } });
  await keyboard(host);
  assert.deepEqual(await entryLayout(), safeLayout);
  await cdp.detach();
  assert.equal(await host.getByLabel("画家艺名").inputValue(), "房主");
  assert.ok(await host.getByRole("radio", {name:"限时临摹"}).isChecked());
  await host.getByRole("radio", {name:"你画我猜"}).check();
  await host.getByRole("button", { name: "创建房间" }).click();
  const code = await host.locator(".room-code strong").innerText();
  await guest.getByLabel("画家艺名").fill("小满");
  await guest.getByRole("button", { name: "加入房间" }).click();
  await checkFrame(guest);
  assert.equal(await guest.getByRole("radio").count(), 0);
  await guest.getByRole("button", { name: "收起" }).click();
  assert.equal(await guest.getByLabel("画家艺名").inputValue(), "小满");
  async function join() {
    await guest.getByRole("button", { name: "加入房间" }).click();
    await guest.getByLabel("房间号", { exact: true }).fill(code.toLowerCase());
    await guest.getByRole("button", { name: "确认加入" }).click();
    await guest.getByRole("heading", { name: "游戏大厅" }).waitFor();
  }
  await join();
  for (const p of [host, guest]) {
    await p.getByText("玩法 · 你画我猜").waitFor();
    assert.equal(await p.getByRole("radio").count(), 0);
  }
  await guest.getByRole("button", { name: "离开房间" }).click();
  await host.getByText("1 / 8 人").waitFor();
  await guest.getByLabel("画家艺名").fill("小满");
  await join();
  await host.getByRole("button", { name: "离开并解散房间" }).click();
  await host.getByRole("button", { name: "确认解散" }).click();
  await guest.getByText("房主已离开，房间已解散").waitFor();
  await host.getByLabel("画家艺名").waitFor();
});
