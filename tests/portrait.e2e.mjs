import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright-core";
import { launchGame } from "./helpers.mjs";

test("portrait screens fit every game phase with a full room", async t => {
  const url = await launchGame(t);
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : "chrome",
    executablePath: process.env.CHROME_PATH,
  });
  t.after(() => browser.close());
  const players = Array.from({ length: 16 }, (_, i) => ({
    id: String(i), name: "十二个字的玩家昵称用来测试", online: i === 0, score: 1000 - i,
  }));
  for (const [width, height] of [[320, 568], [360, 640], [390, 844], [430, 932]]) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
    let link;
    const room = { code: "ABC123", players, art: "pears", phase: "lobby", round: 1 };
    function state(phase, age = 0) {
      const now = Date.now();
      link.send(JSON.stringify({ type: "state", now, room: { ...room, phase, start: now - age } }));
    }
    await page.routeWebSocket("**/ws", ws => {
      link = ws;
      ws.onMessage(() => {
        ws.send(JSON.stringify({ type: "welcome", id: "0", token: "test", code: room.code, round: 1, seq: 0 }));
        state("lobby");
      });
    });
    async function check(selector) {
      await page.locator(selector).first().waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const issues = await page.evaluate(() => {
        const issues = [];
        const bounds = window.visualViewport;
        for (const el of document.querySelectorAll("main *")) {
          const rect = el.getBoundingClientRect();
          if (!rect.width || !rect.height) continue;
          if (rect.left < -1 || rect.top < -1 || rect.right > bounds.width + 1 || rect.bottom > bounds.height + 1) {
            issues.push(el.tagName + "." + el.className);
          }
        }
        const text = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
        while (text.nextNode()) {
          if (!text.currentNode.textContent.trim() || text.currentNode.parentElement.closest("select")) continue;
          const range = document.createRange();
          range.selectNodeContents(text.currentNode);
          for (const rect of range.getClientRects()) {
            if (rect.left < -1 || rect.right > bounds.width + 1 || rect.top < -1 || rect.bottom > bounds.height + 1)
              issues.push(text.currentNode.textContent);
          }
        }
        window.scrollTo(50, 50);
        if (scrollX || scrollY) issues.push("page scrolled");
        return issues;
      });
      assert.deepEqual(issues, [], width + "x" + height + " " + selector);
    }
    const artRequests = [];
    await page.route("**/art/*", route => {
      artRequests.push(new URL(route.request().url()).pathname);
      if (width === 320 && artRequests.length === 1) return route.abort();
      return route.continue();
    });
    await page.goto(url);
    await check(".museum");
    await page.getByRole("button", {name: "加入房间"}).tap();
    await check(".code");
    await page.setViewportSize({ width, height: height - 240 });
    await check(".code");
    await page.setViewportSize({ width, height });
    await page.getByRole("button", {name: "收起"}).tap();
    await page.getByLabel("画家艺名").fill("房主");
    await page.getByRole("button", {name: "创建房间"}).tap();
    await check(".roster li:nth-child(16)");
    await page.getByRole("button", {name: "离开并解散房间"}).tap();
    await check(".veil");
    await page.getByRole("button", {name: "留在房间"}).tap();
    assert.deepEqual(artRequests, []);
    state("draw");
    await page.getByRole("img", {name: /^原作/}).waitFor();
    await check(".board");
    state("scoring", 60000);
    await check("main.scoring");
    state("results", 61000);
    await check(".jury");
    await page.getByRole("img", {name: /^原作/}).waitFor();
    assert.deepEqual(artRequests, width === 320 ? ["/art/pears", "/art/pears"] : ["/art/pears"]);
    state("draw");
    await page.locator(".board").waitFor();
    state("results", 180000);
    await check(".rank-row:nth-child(16)");
    await page.close();
  }
});

test("mobile guess controls stay tappable above the keyboard in a full room", async t => {
  const url = await launchGame(t);
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : "chrome",
    executablePath: process.env.CHROME_PATH,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true,
  });
  const answer = "特种兵式旅游";
  const room = {
    code: "ABC123", mode: "guess", phase: "draw", round: 1, drawer: "0",
    answerLength: answer.length, deadline: Date.now() + 60000,
    players: Array.from({ length: 8 }, (_, i) => ({
      id: String(i), name: "玩家" + i, online: true, score: 0,
    })),
  };
  await page.routeWebSocket("**/ws", ws => {
    ws.onMessage(data => {
      const message = JSON.parse(data);
      if (message.type === "join") {
        ws.send(JSON.stringify({ type: "welcome", id: "1", token: "test", code: room.code, round: 1, seq: 0 }));
      } else if (message.type === "guess" && message.text === answer) {
        room.winners = ["1"];
      } else return;
      ws.send(JSON.stringify({ type: "state", now: Date.now(), room }));
    });
  });
  await page.goto(url + "?room=" + room.code);
  await page.getByLabel("画家艺名").fill("玩家1");
  await page.getByRole("button", { name: "确认加入" }).tap();
  const fields = page.getByRole("group", { name: /猜猜画的是什么/ }).getByRole("textbox");
  await fields.first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const viewportMeta = await page.locator('meta[name="viewport"]').getAttribute("content");
  assert.doesNotMatch(viewportMeta, /interactive-widget\s*=\s*overlays-content/i);

  // Mobile browsers may resize and pan only the visual viewport when the IME opens.
  async function keyboard(height, offsetTop = 0) {
    await page.evaluate(async ([height, offsetTop]) => {
      if (height) {
        Object.defineProperty(visualViewport, "height", { configurable: true, value: height });
        Object.defineProperty(visualViewport, "offsetTop", { configurable: true, value: offsetTop });
      } else {
        delete visualViewport.height;
        delete visualViewport.offsetTop;
      }
      visualViewport.dispatchEvent(new Event("resize"));
      visualViewport.dispatchEvent(new Event("scroll"));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, [height, offsetTop]);
  }

  async function checkGuessLayout() {
    const issues = await page.locator(".guess-canvas canvas, .guess-form input, .guess-form button").evaluateAll(controls => {
      const { width, height, offsetTop } = visualViewport;
      return controls.filter(control => {
        const box = control.getBoundingClientRect();
        return box.top < offsetTop - 1 || box.bottom > offsetTop + height + 1
          || box.left < -1 || box.right > width + 1 || box.width < 44 || box.height < 44
          || document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) !== control;
      }).map(control => control.getAttribute("aria-label") || control.textContent || control.tagName);
    });
    assert.deepEqual(issues, [], "The drawing and tappable guess controls must fit above the keyboard");
  }

  const canvas = page.locator(".guess-canvas canvas");
  const restingCanvas = await canvas.boundingBox();
  await fields.first().tap();
  await keyboard(360, 52);
  await fields.first().fill("特");
  await checkGuessLayout();
  await keyboard();
  assert.ok(await fields.nth(1).evaluate(field => document.activeElement === field));
  assert.equal(await fields.first().inputValue(), "特");
  assert.deepEqual(await canvas.boundingBox(), restingCanvas);

  await page.setViewportSize({ width: 740, height: 375 });
  await keyboard(200, 35);
  await fields.nth(1).fill(answer.slice(1));
  await checkGuessLayout();
  await keyboard(50, 164);
  await checkGuessLayout();
  await page.getByRole("button", { name: "提交猜测" }).tap();
  await page.getByText(/获得 5 分/).waitFor();
});
