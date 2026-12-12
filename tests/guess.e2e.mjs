import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { setProfile, launchGame } from "./helpers.mjs";

test("four-player guess match with early and late guesses, two rotations and final standings", async (t) => {
  const url = await launchGame(t);
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : "chrome",
    executablePath: process.env.CHROME_PATH,
  });
  t.after(() => browser.close());
  const artist = await browser.newPage();
  const guest = await browser.newPage();
  await artist.goto(url);
  await setProfile(artist, "甲");
  await artist.getByRole("button", { name: "你画我猜" }).click();
  await artist.getByText("创建房间", { exact: true }).click();
  await artist.getByText("1 / 8 人").waitFor();
  const guestReceived = [];
  guest.on("websocket", (socket) =>
    socket.on("framereceived", (frame) => guestReceived.push(JSON.parse(frame.payload))),
  );
  await guest.goto(artist.url());
  await setProfile(guest, "乙");
  await guest.getByText("确认加入").click();
  const players = [artist, guest];
  const names = ["甲", "乙", "丙", "丁"];
  for (const name of names.slice(2)) {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true });
    await page.goto(artist.url());
    await setProfile(page, name);
    await page.getByText("确认加入").click();
    await page.getByText("等待房主开始作画…").waitFor();
    players.push(page);
  }
  await artist.getByText("开始游戏").click();
  const cards = artist.getByRole("group", { name: "本回合词卡" }).getByRole("button");
  await cards.nth(3).waitFor();
  const seen = new Set(await cards.allTextContents());
  for (let remaining = 3; remaining > 0; remaining--) {
    await artist.getByRole("button", { name: `刷新词卡（剩余 ${remaining} 次）` }).click();
    await artist.getByRole("button", { name: `刷新词卡（剩余 ${remaining - 1} 次）` }).waitFor();
    for (const word of await cards.allTextContents()) {
      assert.ok(!seen.has(word));
      seen.add(word);
    }
  }
  assert.equal(seen.size, 16);
  const hand = await cards.allTextContents();
  await guest.getByText(/等待画家选词/).waitFor();
  assert.equal(await guest.locator(".word-cards button").count(), 0);
  assert.ok([...seen].every((word) => !JSON.stringify(guestReceived).includes(word)));
  assert.equal(await guest.getByRole("button", { name: /刷新词卡/ }).count(), 0);
  await artist.reload();
  await cards.nth(3).waitFor();
  assert.deepEqual(await cards.allTextContents(), hand);
  assert.ok(await artist.getByRole("button", { name: "刷新词卡（剩余 0 次）" }).isDisabled());
  await cards.nth(2).click();
  const canvas = guest.locator(".guess-canvas canvas");
  const snapshot = () => canvas.evaluate((c) => c.toDataURL());
  const before = await snapshot();
  await artist.getByLabel("我的画布").click();
  await guest.waitForFunction(
    (blank) => document.querySelector(".guess-canvas canvas")?.toDataURL() !== blank,
    before,
  );
  await guest.reload();
  assert.notEqual(await snapshot(), before);
  const fields = guest.getByLabel("猜猜画的是什么");
  const letters = Array.from(hand[2]);
  assert.equal(await fields.count(), 1);
  assert.ok(await guest.getByLabel("提交猜测").isDisabled());
  const wrong = "错".repeat(letters.length);
  await fields.fill(wrong);
  await fields.press("Enter");
  await artist.getByLabel("查看猜词").click();
  await artist.locator(".messages").getByText(wrong).waitFor();
  await artist.getByLabel("关闭").click();
  await fields.first().focus();
  const ime = await guest.context().newCDPSession(guest);
  await ime.send("Input.imeSetComposition", { text: "pinyin", selectionStart: 6, selectionEnd: 6 });
  assert.ok(await fields.first().evaluate((el) => el === document.activeElement));
  await ime.send("Input.insertText", { text: hand[2] });
  assert.equal(await fields.inputValue(), letters.join(""));
  await guest.getByLabel("提交猜测").click();
  await guest.getByText(/获得 5 分/).waitFor();
  for (const page of players) {
    const list = page.getByRole("list", { name: "玩家积分" });
    await list.locator("li").nth(1).getByLabel("猜中", { exact: true }).waitFor();
    assert.equal(await list.getByLabel("猜中", { exact: true }).count(), 1);
  }
  await artist.getByLabel("完成作画并锁定").click();
  await guest.getByText("最后抢答").waitFor();
  await artist.getByText("画布已锁定，等待猜题结束。").waitFor();
  assert.equal(await artist.getByLabel("我的画布").count(), 0);
  async function guess(page, answer, points) {
    await page.getByLabel("猜猜画的是什么", { exact: true }).fill(answer);
    await page.getByRole("button", { name: "提交猜测" }).click();
    if (points) await page.getByText(new RegExp("获得 " + points + " 分")).waitFor();
  }
  await guess(players[2], hand[2], 3);
  await guess(players[3], hand[2]);
  await guest.locator(".word-cards button").first().waitFor({ timeout: 3000 });
  for (const page of players) {
    const list = page.getByRole("list", { name: "玩家积分" });
    await list.locator("li").last().getByText("1").waitFor();
    assert.deepEqual(await list.locator("strong").allTextContents(), ["3", "5", "3", "1"]);
    assert.equal(await list.getByLabel("猜中", { exact: true }).count(), 0);
    assert.equal(
      new Set(await list.locator(".player-avatar").evaluateAll((els) => els.map((e) => e.src))).size,
      4,
    );
  }
  await guest.getByText("查看上题").click();
  await guest.getByText(hand[2], { exact: true }).waitFor();
  await guest.getByLabel("关闭").click();
  const scores = [3, 5, 3, 1];
  for (let turn = 1; turn < players.length * 2; turn++) {
    const drawer = players[turn % players.length];
    const next = (turn + 1) % players.length;
    const card = drawer.getByRole("group", { name: "本回合词卡" }).getByRole("button").first();
    await card.waitFor({ timeout: 40000 });
    assert.equal(await drawer.getByLabel("猜中", { exact: true }).count(), 0);
    assert.ok(await drawer.getByRole("button", { name: "刷新词卡（剩余 3 次）" }).isEnabled());
    const answer = await card.innerText();
    await card.click();
    await drawer.getByLabel("我的画布").click();
    if (turn === 1) {
      // With missing guesses both the draw and the final guessing window expire normally.
      await players[next].getByText("最后抢答").waitFor({ timeout: 65000 });
      await guess(players[next], answer, 5);
      scores[next] += 5;
      scores[turn % players.length] += 1;
    } else {
      for (const [index, points] of [5, 3, 1].entries()) {
        const guesser = (next + index) % players.length;
        await guess(players[guesser], answer, index < 2 ? points : undefined);
        scores[guesser] += points;
        scores[turn % players.length] += 1;
      }
      const destination =
        turn + 1 === players.length * 2
          ? drawer.getByRole("heading", { name: "最终排名" })
          : players[next].locator(".word-cards button").first();
      await destination.waitFor({ timeout: 3000 });
    }
  }
  for (const page of players) {
    await page.getByRole("heading", { name: "最终排名" }).waitFor({ timeout: 40000 });
    const rows = page.locator(".rank-row");
    const ordered = scores.toSorted((a, b) => b - a);
    assert.deepEqual(await rows.locator("strong").allTextContents(), ordered.map(String));
    for (const [i, name] of names.entries()) {
      assert.equal(
        await rows.filter({ hasText: name }).locator(".place").innerText(),
        String(ordered.indexOf(scores[i]) + 1),
      );
    }
  }
});

test("artist can choose an arbitrary RGB color and viewers recover it on reload", async (t) => {
  const url = await launchGame(t);
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : "chrome",
    executablePath: process.env.CHROME_PATH,
  });
  t.after(() => browser.close());
  const artist = await browser.newPage();
  const guest = await browser.newPage();
  await artist.goto(url);
  await setProfile(artist, "甲");
  await artist.getByRole("button", { name: "你画我猜" }).click();
  await artist.getByRole("button", { name: "创建房间" }).click();
  await artist.getByText("1 / 8 人").waitFor();
  await guest.goto(artist.url());
  await setProfile(guest, "乙");
  await guest.getByRole("button", { name: "确认加入" }).click();
  await artist.getByRole("button", { name: "开始游戏" }).click();
  await artist.locator(".word-cards button").first().click();
  await artist.getByLabel("画笔颜色").fill("#4a27cf");
  await artist.getByLabel("我的画布").click();
  async function expectColor(page, selector) {
    await page.waitForFunction((selector) => {
      const canvas = document.querySelector(selector);
      if (!canvas) return false;
      const [r, g, b] = canvas
        .getContext("2d")
        .getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
      return r === 0x4a && g === 0x27 && b === 0xcf;
    }, selector);
  }
  await expectColor(artist, ".board");
  await expectColor(guest, ".guess-canvas canvas");
  await guest.reload();
  await expectColor(guest, ".guess-canvas canvas");
});
