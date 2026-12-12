import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { setProfile, drawnScore, launchGame, image, waitForImage, stroke } from "./helpers.mjs";

test(
  "16-player mobile drawing, reconnection, replay, scoring and rematch",
  { timeout: 250000 },
  async (t) => {
    const url = await launchGame(t);
    const browser = await chromium.launch({
      channel: process.env.CHROME_PATH ? undefined : "chrome",
      executablePath: process.env.CHROME_PATH,
      headless: true,
    });
    t.after(() => browser.close());
    const errors = [];
    async function player(name, invitation = url) {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      page.setDefaultTimeout(10000);
      page.on("pageerror", (e) => errors.push(name + ": " + e.message));
      await page.goto(invitation);
      await setProfile(page, name);
      if (invitation === url) await page.getByRole("button", { name: "临摹大赛" }).tap();
      await page
        .getByRole("button", {
          name: invitation === url ? /创建房间/ : /确认加入/,
        })
        .tap();
      return page;
    }
    const host = await player("房主");
    const start = host.getByRole("button", { name: /开始游戏/ });
    await start.waitFor();
    assert.equal(await start.isEnabled(), true);
    await host.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await host.getByRole("button", { name: /复制邀请链接/ }).tap();
    await host.waitForFunction(async () => (await navigator.clipboard.readText()) === location.href);
    await host.getByText(/邀请链接已复制/).waitFor();
    const invitation = await host.evaluate(() => navigator.clipboard.readText());
    assert.equal(invitation, host.url());
    const guest = await player("画友", invitation);
    const peers = [host, guest];
    for (let i = 3; i <= 16; i++) peers.push(await player("画友" + i, invitation));
    await host.getByText("16 / 16 人").waitFor();
    const overflow = await player("候补", invitation);
    await overflow.getByRole("status").filter({ hasText: /满员/ }).waitFor();
    await overflow.context().close();
    assert.equal(await guest.getByRole("button", { name: /开始游戏/ }).count(), 0);
    t.diagnostic("16 isolated browser sessions joined via invite; seat 17 rejected");

    await start.tap();
    await Promise.all(peers.map((p) => p.getByLabel("我的画布").waitFor()));
    const board = host.getByLabel("我的画布");
    const subjectName = (page) =>
      page
        .locator(".reference")
        .evaluate((el) => el.getAttribute("aria-label") || el.getAttribute("alt"));
    const firstSubject = await subjectName(host);
    const blank = await image(board);
    for (const [i, tool] of ["画笔", "铅笔", "马克笔", "喷枪", "橡皮"].entries()) {
      if (i < 4) await host.getByRole("button", { name: "选择笔型" }).tap();
      await host.getByRole("button", { name: tool, exact: true }).tap();
      await stroke(host, 0.29 + i * 0.09, 1);
    }
    await host.getByRole("button", { name: /撤销一笔/ }).tap();
    await host.getByLabel("重做一笔").waitFor();
    const undone = await image(board);
    await host.getByLabel("重做一笔").tap();
    await host.getByLabel("撤销一笔").tap();
    await waitForImage(board, undone);
    await host.getByLabel("清空画布").tap();
    await waitForImage(board, blank);
    await host.getByLabel("撤销一笔").tap();
    await waitForImage(board, undone);
    await stroke(guest, 0.25, 0);
    for (const p of peers.slice(2)) await p.getByLabel("我的画布").tap();
    await host.waitForFunction(
      (png) => document.querySelector("canvas.board").toDataURL() !== png,
      blank,
    );
    const hostArt = await image(board),
      guestArt = await image(guest.getByLabel("我的画布"));
    assert.notEqual(guestArt, blank);
    assert.notEqual(hostArt, guestArt);
    await guest.reload();
    await guest.getByLabel("我的画布").waitFor();
    await waitForImage(guest.getByLabel("我的画布"), guestArt);

    assert.equal(await host.getByText("原画", { exact: true }).count(), 1);
    assert.equal(await host.getByText(/预估/).count(), 0);
    const expectedScores = await Promise.all([host, guest].map(drawnScore));
    await host.locator(".film canvas").waitFor({ timeout: 65000 });
    assert.equal(await host.locator(".film canvas").count(), 1);
    await Promise.all([host, guest].map((p) => waitForImage(p.locator(".film canvas"), hostArt)));
    await host.locator(".film figcaption").filter({ hasText: "画友 的作品" }).waitFor();
    await Promise.all([host, guest].map((p) => waitForImage(p.locator(".film canvas"), guestArt)));
    await host.getByRole("heading", { name: "最终排名" }).waitFor({ timeout: 120000 });
    await guest.getByRole("heading", { name: "最终排名" }).waitFor();
    const rows = (p) => p.locator(".rank-row").allTextContents();
    assert.deepEqual(await rows(host), await rows(guest));
    assert.equal((await rows(host)).length, 16);
    const totals = await host.locator(".rank-row strong").allTextContents();
    assert.deepEqual(
      totals.map(Number),
      totals.map(Number).sort((a, b) => b - a),
    );
    const places = (await host.locator(".place").allTextContents()).map(Number);
    assert.deepEqual(
      places,
      totals.map((v) => totals.indexOf(v) + 1),
    );
    for (const [i, p] of [host, guest].entries())
      assert.equal(parseFloat(await p.locator("#personal>b").innerText()), expectedScores[i]);
    t.diagnostic(
      "Both final canvases matched replay pixel-for-pixel; authoritative scores matched expected pixel scores",
    );
    const rematch = (p) => p.getByRole("button", { name: /再画一局/ });
    for (const p of peers.slice(0, -1)) await rematch(p).tap();
    const waiting = host.getByRole("button", { name: "已准备，等待其他玩家（15/16）" });
    await waiting.waitFor();
    assert.equal(await waiting.isDisabled(), true);
    await host.reload();
    await waiting.waitFor();
    await rematch(peers.at(-1)).tap();
    await Promise.all(peers.map((p) => p.getByLabel("我的画布").waitFor()));
    for (const p of [host, guest]) {
      await p.getByLabel("我的画布").waitFor();
      await p.getByRole("img", { name: /^原作/ }).waitFor();
      assert.notEqual(await subjectName(p), firstSubject);
      assert.equal(await subjectName(p), await subjectName(host));
      await waitForImage(p.getByLabel("我的画布"), blank);
    }
    assert.deepEqual(errors, []);
  },
);

test(
  "solo player can draw, watch the replay, receive a score and play again",
  { timeout: 100000 },
  async (t) => {
    const url = await launchGame(t);
    const browser = await chromium.launch({
      channel: process.env.CHROME_PATH ? undefined : "chrome",
      executablePath: process.env.CHROME_PATH,
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 } });
    await page.goto(url);
    await setProfile(page, "独自作画");
    await page.getByRole("button", { name: "临摹大赛" }).tap();
    await page.getByRole("button", { name: "创建房间" }).tap();
    await page.getByRole("button", { name: "开始游戏" }).tap();
    const board = page.getByLabel("我的画布");
    await board.waitFor();
    const blank = await image(board);
    await stroke(page, 0.5, 1);
    const drawing = await image(board);
    assert.notEqual(drawing, blank);
    const expected = await drawnScore(page);
    await page.getByText("叠图辅助").tap();
    await page.locator(".surface .reference").waitFor();
    assert.equal(await image(board), drawing);
    await page.getByText("提交作品").tap();
    await page.getByText("确认提交").tap();
    await page.getByText("已提交，等待结算").waitFor();
    await page.reload();
    await page.getByText("已提交，等待结算").waitFor();
    await board.tap({ position: { x: 10, y: 10 } });
    assert.equal(await image(board), drawing);
    await page.locator(".film canvas").waitFor({ timeout: 65000 });
    await waitForImage(page.locator(".film canvas"), drawing);
    await page.getByRole("heading", { name: "最终排名" }).waitFor();
    const rows = page.locator(".rank-row");
    assert.equal(await rows.count(), 1);
    assert.equal(Number(await rows.locator("strong").innerText()), expected);
    await page.getByRole("button", { name: /再画一局/ }).tap();
    await board.waitFor();
    await waitForImage(board, blank);
  },
);
