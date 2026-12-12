import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { keyboard, launchGame, screenLayout } from "./helpers.mjs";

test("party profile, keypad, mobile artwork, guest departure and host dissolution", async (t) => {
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
  host.setDefaultTimeout(5000);
  guest.setDefaultTimeout(5000);
  await Promise.all([host.goto(url), guest.goto(url)]);
  async function checkFrame(page) {
    const frame = await page.locator("main").boundingBox();
    const { width, height } = page.viewportSize();
    assert.ok(Math.abs(frame.x + frame.width / 2 - width / 2) < 5);
    assert.ok(Math.abs(frame.y + frame.height / 2 - height / 2) < 5);
    assert.ok(frame.y >= -0.01 && frame.y + frame.height <= height + 0.01, JSON.stringify(frame));
  }
  await checkFrame(host);
  await checkFrame(guest);
  const heights = await host
    .locator(".actions button")
    .evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().height));
  assert.ok(Math.abs(heights[0] - heights[1]) < 0.01, "Scaled buttons must have equal heights");
  const edit = host.getByRole("button", { name: "编辑昵称和头像" });
  await edit.click();
  const nickname = host.getByLabel("昵称", { exact: true });
  const original = await nickname.inputValue();
  assert.ok(original);
  await host.getByLabel("随机昵称").click();
  assert.notEqual(await nickname.inputValue(), original);
  await nickname.fill("");
  assert.ok(await host.getByText("保存资料").isDisabled());
  await nickname.fill("房主");
  const entryLayout = () => screenLayout(host, "main, .hero, .field input, .editor button, .game-card");
  const restingLayout = await entryLayout();
  for (const [height, top] of [
    [520, 0],
    [410, 0],
    [365, 0],
    [310, 72],
    [260, 110],
  ]) {
    await keyboard(host, height, top);
    assert.deepEqual(
      await entryLayout(),
      restingLayout,
      "The keyboard must not move or resize the entry form",
    );
  }
  await keyboard(host);
  const cdp = await host.context().newCDPSession(host);
  await host.setViewportSize({ width: 390, height: 844 });
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 34 } });
  await nickname.focus();
  const safeLayout = await entryLayout();
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 0 } });
  await keyboard(host, 410, 60);
  assert.deepEqual(await entryLayout(), safeLayout);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 34 } });
  await keyboard(host);
  assert.deepEqual(await entryLayout(), safeLayout);
  await cdp.detach();
  assert.equal(await nickname.inputValue(), "房主");
  await host.getByLabel("熊猫").click();
  await host.getByText("保存资料").click();
  await host.reload();
  await edit.getByAltText("熊猫").waitFor();
  assert.equal(await edit.innerText(), "房主");
  assert.equal(await host.getByLabel("你画我猜").getAttribute("aria-pressed"), "true");
  await host.getByText("创建房间").click();
  const code = await host.locator(".ticket strong").innerText();
  assert.match(code, /^\d{6}$/);
  assert.ok(await host.getByText("等待好友加入").isDisabled());
  await guest.getByText("加入房间").click();
  await checkFrame(guest);
  await guest.getByText("字母键盘").click();
  await guest.getByLabel("A", { exact: true }).click();
  const codeInput = guest.getByLabel("房间号", { exact: true });
  assert.equal(await codeInput.inputValue(), "A");
  await guest.getByLabel("退格").click();
  assert.equal(await codeInput.inputValue(), "");
  await guest.getByText("数字键盘").click();
  await guest.getByLabel("编辑昵称和头像").last().click();
  await guest.getByLabel("昵称", { exact: true }).fill("小满");
  await guest.getByText("保存资料").click();
  for (const digit of code) await guest.getByRole("button", { name: digit, exact: true }).click();
  assert.equal(await codeInput.inputValue(), code);
  await guest.getByText("确认加入").click();
  for (const p of [host, guest]) {
    await p.getByRole("heading", { name: "派对房间" }).waitFor();
    await p.getByText("2 / 8 人").waitFor();
    await p.locator(".roster li").first().getByAltText("熊猫").waitFor();
    await p.locator(".roster").getByText("小满").waitFor();
    assert.equal(await p.locator("button.game-card").count(), 0);
    assert.equal(await p.locator(".game-card b").innerText(), "你画我猜");
  }
  await guest.getByLabel("离开房间").click();
  await host.getByText("1 / 8 人").waitFor();
  await guest.getByText("加入房间").click();
  await guest.getByText("最近房间 · " + code).click();
  assert.equal(await codeInput.inputValue(), code);
  await guest.getByText("确认加入").click();
  await host.getByText("2 / 8 人").waitFor();
  await host.getByLabel("离开并解散房间").click();
  await host.getByText("确认解散").click();
  await guest.getByText("房主已离开，房间已解散").waitFor();
  await edit.waitFor();
});
