import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { chromium } from "playwright-core";
import { drawnScore, launchGame, image, waitForImage, stroke } from "./helpers.mjs";

// A frame-level relay to the real Go server. Ordered delivery models TCP.
// Closing both halves and rejecting new connections models an unavailable link.
async function controlLink(page) {
  const link = {
    down: false,
    cut: null,
    dropAck: false,
    lostAck: false,
    films: null,
    round: null,
    player: null,
    ack: 0,
    offered: new Map(),
  };
  await page.routeWebSocket("**/ws", (route) => {
    if (link.down) {
      route.close({ code: 1013, reason: "link unavailable" });
      return;
    }
    const server = route.connectToServer();
    let alive = true;
    function close() {
      if (!alive) return;
      alive = false;
      route.close({ code: 1001, reason: "link interruption" });
      server.close();
    }
    link.cut = close;
    // Each direction has its own ordered queue. Latency varies per frame.
    function relay(forward, observe) {
      let tail = Promise.resolve(),
        index = 0;
      return (raw) => {
        const message = JSON.parse(raw.toString());
        const due = Date.now() + [135, 230, 165, 205][index++ % 4];
        tail = tail.then(async () => {
          await delay(Math.max(0, due - Date.now()));
          if (alive && observe(message) !== false) forward(raw);
        });
      };
    }
    route.onMessage(
      relay(
        (raw) => server.send(raw),
        (m) => {
          if (m.type === "ink") link.offered.set(m.seq, m.marks);
        },
      ),
    );
    server.onMessage(
      relay(
        (raw) => route.send(raw),
        (m) => {
          if (m.type === "welcome") {
            link.player = m.id;
            link.ack = m.seq;
          }
          if (m.type === "ack") {
            if (link.dropAck) {
              link.lostAck = true;
              return false;
            }
            link.ack = m.seq;
          }
          if (m.type === "state") link.round = m.room;
          if (m.type === "films") link.films = m.lines;
        },
      ),
    );
    route.onClose(close);
    server.onClose(close);
  });
  return link;
}
async function until(check, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(25);
  }
  assert.fail("Condition did not become true: " + check);
}
async function sample(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  return {
    png: await image(page.getByLabel("我的画布")),
    score: await drawnScore(page),
  };
}
async function scenario(browser, url, mode) {
  const contexts = await Promise.all(
    [1, 2].map(() =>
      browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      }),
    ),
  );
  try {
    const [host, guest] = await Promise.all(contexts.map((c) => c.newPage()));
    const errors = [];
    for (const page of [host, guest]) {
      page.setDefaultTimeout(10000);
      page.on("pageerror", (e) => errors.push(e.message));
    }
    const link = await controlLink(guest);
    await host.goto(url);
    await host.getByLabel("画家艺名").fill("房主");
    await host.getByRole("button", { name: /创建房间/ }).tap();
    await host.getByText("画友签到").waitFor();
    await guest.goto(host.url());
    await guest.getByLabel("画家艺名").fill("断线画友");
    await guest.getByRole("button", { name: /确认加入/ }).tap();
    await host.locator(".roster").getByText("断线画友", { exact: true }).waitFor();
    await host.getByRole("button", { name: /开始作画/ }).tap();
    await guest.getByLabel("我的画布").waitFor();
    await guest.getByLabel("笔刷粗细").selectOption("10");
    await stroke(guest, 0.2, 0);
    let base = await sample(guest);
    await until(
      () =>
        link.offered.size > 0 && link.ack === Math.max(...link.offered.keys()),
    );
    let baseSeq = link.ack;
    const deadline = link.round.start + 60000;
    const crossesDeadline = mode === "late" || mode === "partial";
    await delay(Math.max(0, deadline - Date.now() - 6500));
    if (mode === "recover" || mode === "late") {
      link.down = true;
      link.cut();
    }
    if (mode === "lost-ack") link.dropAck = true;
    if (mode === "partial") {
      // Keep the same finger down across the disconnect. The first half
      // must survive even though the server never receives the second half.
      await guest.locator(".swatch").nth(1).tap();
      const board = guest.getByLabel("我的画布");
      await board.scrollIntoViewIfNeeded();
      const box = await board.boundingBox();
      const cdp = await guest.context().newCDPSession(guest);
      const touch = (type, x) =>
        cdp.send("Input.dispatchTouchEvent", {
          type,
          touchPoints:
            type === "touchEnd"
              ? []
              : [{ x: box.x + box.width * x, y: box.y + box.height * 0.64 }],
        });
      try {
        await touch("touchStart", 0.22);
        await touch("touchMove", 0.4);
        base = await sample(guest);
        await until(
          () =>
            link.ack > baseSeq && link.ack === Math.max(...link.offered.keys()),
        );
        baseSeq = link.ack;
        link.down = true;
        link.cut();
        await touch("touchMove", 0.64);
        await touch("touchEnd");
      } finally {
        await cdp.detach();
      }
    } else await stroke(guest, 0.64, 1);
    const local = await sample(guest);
    assert.notEqual(base.png, local.png);
    // Different drawings can round to the same score for a random subject.
    if (mode === "lost-ack") {
      await until(() => link.lostAck);
      link.down = true;
      link.cut();
      link.dropAck = false;
    }
    if (mode === "recover" || mode === "lost-ack") {
      await delay(Math.max(0, deadline - Date.now() - 3800));
      link.down = false;
    }
    if (crossesDeadline) {
      await host.locator(".film").waitFor();
      await delay(350);
      link.down = false;
    } else {
      await until(
        () =>
          link.ack > baseSeq && link.ack === Math.max(...link.offered.keys()),
      );
      assert.ok(Date.now() < deadline, "last batch acknowledged before cutoff");
    }
    const expected = crossesDeadline ? base : local;
    for (const page of [host, guest]) {
      await page
        .getByRole("heading", { name: "最终排名" })
        .waitFor({ timeout: 23000 });
      const row = page.locator(".rank-row").filter({ hasText: "断线画友" });
      assert.equal(await image(row.locator("canvas")), expected.png);
      assert.equal(
        Number(await row.locator("strong").innerText()),
        expected.score,
      );
    }
    // Go omits a false "begin" when serializing continuation samples.
    const normalize = (mark) => ({ ...mark, begin: Boolean(mark.begin) });
    const offered = [...link.offered]
      .sort(([a], [b]) => a - b)
      .filter(([seq]) => !crossesDeadline || seq <= baseSeq)
      .flatMap(([, marks]) => marks);
    assert.deepEqual(
      link.films[link.player].map(normalize),
      offered.map(normalize),
    );
    const times = link.films[link.player].map((m) => m.t);
    assert.deepEqual(
      times,
      [...times].sort((a, b) => a - b),
    );
    assert.ok(times.every((v) => v >= 0 && v <= 60000));
    assert.deepEqual(errors, []);
    console.log(mode, {
      before: base.score,
      local: local.score,
      final: expected.score,
      accepted: times.length,
    });
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
}
test(
  "weak links and reconnects around the real round deadline",
  { timeout: 125000 },
  async (t) => {
    const url = await launchGame(t);
    const browser = await chromium.launch({
      channel: process.env.CHROME_PATH ? undefined : "chrome",
      executablePath: process.env.CHROME_PATH,
      headless: true,
    });
    try {
      const results = await Promise.allSettled(
        ["weak", "recover", "late", "lost-ack", "partial"].map((mode) =>
          scenario(browser, url, mode),
        ),
      );
      for (const [i, r] of results.entries())
        if (r.status === "rejected") console.error("case", i, r.reason);
      assert.ok(
        results.every((r) => r.status === "fulfilled"),
        "all network scenarios passed",
      );
    } finally {
      await browser.close();
    }
  },
);
