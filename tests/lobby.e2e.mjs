import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { launchGame } from "./helpers.mjs";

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
  assert.equal(heights[0], heights[1]);
  // Compare screen positions relative to the visible origin, including on
  // browsers that pan the visual viewport to reveal the focused field.
  const entryLayout = () => host.locator(".museum, .museum h1, .museum input, .museum button")
    .evaluateAll(elements => elements.map(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y - visualViewport.offsetTop, width, height];
    }));
  const restingLayout = await entryLayout();
  await host.getByLabel("画家艺名").fill("房主");
  await host.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: 310 });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  assert.deepEqual(await entryLayout(), restingLayout);
  await host.evaluate(() => {
    Object.defineProperty(visualViewport, "offsetTop", { configurable: true, value: 72 });
    visualViewport.dispatchEvent(new Event("scroll"));
  });
  assert.deepEqual(await entryLayout(), restingLayout);
  await host.evaluate(() => {
    delete visualViewport.offsetTop;
    delete visualViewport.height;
    visualViewport.dispatchEvent(new Event("resize"));
  });
  assert.deepEqual(await entryLayout(), restingLayout);
  await checkFrame(host);
  assert.equal(await host.getByLabel("画家艺名").inputValue(), "房主");
  await host.getByRole("button", { name: "创建房间" }).click();
  const code = await host.locator(".room-code strong").innerText();
  await guest.getByLabel("画家艺名").fill("小满");
  await guest.getByRole("button", { name: "加入房间" }).click();
  await checkFrame(guest);
  await guest.getByRole("button", { name: "收起" }).click();
  assert.equal(await guest.getByLabel("画家艺名").inputValue(), "小满");
  async function join() {
    await guest.getByRole("button", { name: "加入房间" }).click();
    await guest.getByLabel("房间号", { exact: true }).fill(code.toLowerCase());
    await guest.getByRole("button", { name: "确认加入" }).click();
    await guest.getByRole("heading", { name: "游戏大厅" }).waitFor();
  }
  await join();
  const guessMode = host.getByRole("radio", { name: "你画我猜" });
  const copyMode = host.getByRole("radio", { name: "限时临摹" });
  assert.ok(await copyMode.isChecked());
  await guessMode.click();
  await guest.getByText("玩法 · 你画我猜").waitFor();
  assert.ok(await guessMode.isChecked());
  await copyMode.click();
  await guest.getByText("玩法 · 限时临摹").waitFor();
  await guest.getByRole("button", { name: "离开房间" }).click();
  await host.getByText("1 / 16 人").waitFor();
  await guest.getByLabel("画家艺名").fill("小满");
  await join();
  await host.getByRole("button", { name: "离开并解散房间" }).click();
  await host.getByRole("button", { name: "确认解散" }).click();
  await guest.getByText("房主已离开，房间已解散").waitFor();
  await host.getByLabel("画家艺名").waitFor();
});
