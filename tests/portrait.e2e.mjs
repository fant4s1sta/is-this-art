import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { keyboard, launchGame, screenLayout } from "./helpers.mjs";

test("portrait screens fit every game phase with a full room", async (t) => {
  const url = await launchGame(t);
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : "chrome",
    executablePath: process.env.CHROME_PATH,
  });
  t.after(() => browser.close());
  const players = Array.from({ length: 16 }, (_, i) => ({
    id: String(i),
    name: "十二个字的玩家昵称用来测试",
    online: i === 0,
    score: 1000 - i,
  }));
  const sizes = [
    [280, 653],
    [320, 480],
    [320, 568],
    [360, 640],
    [375, 667],
    [390, 844, 47, 34],
    [412, 915, 24, 16],
    [430, 932, 59, 34],
    [480, 960],
  ];
  for (const [width, height, top = 0, bottom = 0] of sizes) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    if (top) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, bottom } });
    }
    let link;
    const room = { code: "ABC123", players, art: "pears", phase: "lobby", round: 1 };
    function state(phase, age = 0) {
      const now = Date.now();
      link.send(JSON.stringify({ type: "state", now, room: { ...room, phase, start: now - age } }));
    }
    await page.routeWebSocket("**/ws", (ws) => {
      link = ws;
      ws.onMessage(() => {
        ws.send(
          JSON.stringify({ type: "welcome", id: "0", token: "test", code: room.code, round: 1, seq: 0 }),
        );
        state("lobby");
      });
    });
    async function check(selector) {
      await page.locator(selector).first().waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const issues = await page.evaluate(
        ([top, bottom]) => {
          const issues = [];
          const bounds = window.visualViewport;
          const main = document.querySelector("main");
          const box = main.getBoundingClientRect();
          const scale = Math.min(
            bounds.width / main.offsetWidth,
            (bounds.height - top - bottom) / main.offsetHeight,
          );
          if (
            Math.abs(box.width - main.offsetWidth * scale) > 1 ||
            Math.abs(box.height - main.offsetHeight * scale) > 1
          )
            issues.push("uneven scale");
          if (
            Math.abs(box.left + box.right - bounds.width) > 1 ||
            Math.abs(box.top + box.bottom - bounds.height - top + bottom) > 1
          )
            issues.push("off center");
          if (main.scrollHeight > main.clientHeight + 1 || main.scrollWidth > main.clientWidth + 1)
            issues.push("page overflow");
          for (const el of document.querySelectorAll("main *")) {
            const rect = el.getBoundingClientRect();
            if (
              el.matches("canvas") &&
              (!rect.width || Math.abs(rect.width - (rect.height * el.width) / el.height) > 1)
            )
              issues.push("distorted canvas");
            if (!rect.width || !rect.height) continue;
            if (
              rect.left < -1 ||
              rect.top < top - 1 ||
              rect.right > bounds.width + 1 ||
              rect.bottom > bounds.height - bottom + 1
            ) {
              issues.push(el.tagName + "." + el.className);
            }
          }
          const text = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
          while (text.nextNode()) {
            if (!text.currentNode.textContent.trim() || text.currentNode.parentElement.closest("select"))
              continue;
            const range = document.createRange();
            range.selectNodeContents(text.currentNode);
            for (const rect of range.getClientRects()) {
              if (
                rect.left < -1 ||
                rect.right > bounds.width + 1 ||
                rect.top < top - 1 ||
                rect.bottom > bounds.height - bottom + 1
              )
                issues.push(text.currentNode.textContent);
            }
          }
          window.scrollTo(50, 50);
          if (scrollX || scrollY) issues.push("page scrolled");
          return issues;
        },
        [top, bottom],
      );
      assert.deepEqual(issues, [], width + "x" + height + " " + selector);
    }
    const artRequests = [];
    await page.route("**/art/*", (route) => {
      artRequests.push(new URL(route.request().url()).pathname);
      if (width === 320 && artRequests.length === 1) return route.abort();
      return route.continue();
    });
    await page.goto(url);
    await check(".hero");
    await page.getByRole("button", { name: "加入房间" }).tap();
    await check(".digits");
    await page.getByLabel("关闭").tap();
    await page.getByLabel("编辑昵称和头像").tap();
    await check(".editor");
    const nickname = page.getByLabel("昵称", { exact: true });
    await nickname.fill("房主");
    const joinLayout = () => screenLayout(page, "main, .hero, .editor, .field input, .editor button");
    const baseline = await joinLayout();
    // Some WebViews resize the layout viewport together with the visual one.
    await page.setViewportSize({ width, height: height - 240 });
    assert.deepEqual(await joinLayout(), baseline);
    await nickname.blur();
    await page.setViewportSize({ width, height: height - 120 });
    assert.deepEqual(
      await joinLayout(),
      baseline,
      "Blur must not resize the page as the keyboard slides away",
    );
    await page.setViewportSize({ width, height });
    assert.deepEqual(await joinLayout(), baseline);
    await page.getByRole("button", { name: "保存资料" }).tap();
    await page.getByRole("button", { name: "临摹大赛" }).tap();
    await page.getByRole("button", { name: "创建房间" }).tap();
    await check(".roster li:nth-child(16)");
    await page.getByRole("button", { name: "离开并解散房间" }).tap();
    await check(".veil");
    await page.getByRole("button", { name: "留在房间" }).tap();
    assert.deepEqual(artRequests, []);
    state("draw");
    await page.getByRole("img", { name: /^原作/ }).waitFor();
    await check(".board");
    state("scoring", 60000);
    await check("main.scoring");
    state("results", 61000);
    await check(".jury");
    await page.getByRole("img", { name: /^原作/ }).waitFor();
    assert.deepEqual(artRequests, width === 320 ? ["/art/pears", "/art/pears"] : ["/art/pears"]);
    state("draw");
    await page.locator(".board").waitFor();
    state("results", 180000);
    await check(".rank-row:nth-child(16)");
    await page.getByText("看作品").tap();
    await check(".gallery");
    await page.locator(".enlarge").first().tap();
    await check(".sheet canvas");
    await page.getByText("返回对比").tap();

    Object.assign(room, {
      mode: "guess",
      players: players.slice(0, 8),
      round: 2,
      drawer: "0",
      answerLength: 6,
      deadline: Date.now() + 60000,
    });
    state("lobby");
    await check(".roster li:nth-child(8)");
    state("prompt");
    link.send(
      JSON.stringify({
        type: "cards",
        round: 2,
        words: ["特种兵式旅游", "水杯", "咖啡", "猫"],
        refreshesLeft: 3,
      }),
    );
    await check(".word-cards");
    state("draw");
    await check(".square-board");
    room.drawer = "1";
    room.round++;
    room.winners = ["2", "3", "4", "5", "6", "7"];
    state("draw");
    await check(".guess-form");
    assert.equal(await page.locator(".guess-scores li:visible").count(), 8);
    state("guess");
    await check("main.guess");
    room.winners.push("0");
    state("over");
    await check("main.over");
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test("keyboard overlays the unchanged full-room layout and Enter submits guesses", async (t) => {
  const url = await launchGame(t);
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : "chrome",
    executablePath: process.env.CHROME_PATH,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
  });
  const answer = "特种兵式旅游";
  const room = {
    code: "ABC123",
    mode: "guess",
    phase: "draw",
    round: 1,
    drawer: "0",
    answerLength: answer.length,
    deadline: Date.now() + 60000,
    players: Array.from({ length: 8 }, (_, i) => ({
      id: String(i),
      name: "玩家" + i,
      online: true,
      score: 0,
    })),
  };
  await page.routeWebSocket("**/ws", (ws) => {
    ws.onMessage((data) => {
      const message = JSON.parse(data);
      if (message.type === "join") {
        ws.send(
          JSON.stringify({ type: "welcome", id: "1", token: "test", code: room.code, round: 1, seq: 0 }),
        );
      } else if (message.type === "guess" && message.text === answer) {
        room.winners = ["1"];
      } else if (message.type === "guess") {
        ws.send(JSON.stringify({ type: "error", message: "还没猜中，再试一次" }));
        return;
      } else return;
      ws.send(JSON.stringify({ type: "state", now: Date.now(), room }));
    });
  });
  await page.goto(url + "?room=" + room.code);
  assert.equal(await page.locator("input:focus").count(), 0, "An invite must not pop up the keyboard");
  await page.getByLabel("编辑昵称和头像").last().tap();
  await page.getByLabel("昵称", { exact: true }).fill("玩家1");
  const inviteLayout = () => screenLayout(page, ".hero, .field input, .editor button");
  const invite = await inviteLayout();
  await keyboard(page, 360, 80);
  assert.deepEqual(await inviteLayout(), invite);
  await page.getByLabel("昵称", { exact: true }).press("Enter");
  await keyboard(page);
  await page.getByText("确认加入").tap();
  const fields = page.getByLabel("猜猜画的是什么");
  await fields.first().waitFor();
  await keyboard(page);
  const viewportMeta = await page.locator('meta[name="viewport"]').getAttribute("content");
  assert.match(viewportMeta, /interactive-widget\s*=\s*overlays-content/i);
  const layout = () =>
    screenLayout(
      page,
      "main, nav, .turn-header, .guess-scores li, .guess-canvas canvas, .guess-form input, .guess-form button",
    );
  const resting = await layout();
  await fields.first().tap();
  for (const height of [490, 400, 300, 260, 360]) {
    await keyboard(page, height, 52);
    assert.deepEqual(await layout(), resting, "The keyboard must not move or resize the game");
  }
  await fields.first().fill("这次没有猜中");
  await page.keyboard.press("Enter");
  await page.getByText("还没猜中，再试一次").waitFor();
  assert.ok(await fields.first().evaluate((field) => document.activeElement === field));
  assert.deepEqual(await layout(), resting);
  await fields.first().fill("特");
  await keyboard(page);
  assert.ok(await fields.first().evaluate((field) => document.activeElement === field));
  assert.equal(await fields.first().inputValue(), "特");
  assert.deepEqual(await layout(), resting);

  for (const [width, height] of [
    [280, 260],
    [320, 260],
    [360, 300],
    [390, 420],
    [430, 510],
    [740, 50],
  ]) {
    await page.setViewportSize({ width, height: width === 740 ? 375 : 812 });
    const before = await layout();
    await keyboard(page, height, 90);
    assert.deepEqual(await layout(), before, `Keyboard changed layout at ${width}px`);
    await keyboard(page);
    assert.deepEqual(await layout(), before);
  }
  await keyboard(page, 50, 164);
  await fields.first().fill(answer);
  await page.keyboard.press("Enter");
  await page.getByText(/获得 5 分/).waitFor();
  assert.equal((await page.locator("#root").boundingBox()).y, 164);
  await keyboard(page);
  assert.equal((await page.locator("#root").boundingBox()).y, 0);
});
