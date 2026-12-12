import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

export async function launchGame(t) {
  const dir = await mkdtemp(join(tmpdir(), "is-this-art-e2e-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const folder of ["dist", "public"]) {
    await symlink(join(root, folder), join(dir, folder), "dir");
  }
  const binary = join(dir, "game");
  execFileSync("go", ["build", "-o", binary, "."], { cwd: root });
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = "127.0.0.1:" + probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const server = spawn(binary, [], {
    cwd: dir,
    env: { ...process.env, ADDR: address, DATABASE_URL: "" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
  });
  const url = "http://" + address;
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error("Game server exited during startup");
    if (
      await fetch(url).then(
        (r) => r.ok,
        () => false,
      )
    )
      return url;
    await delay(50);
  }
  throw Error("Game server startup timed out");
}

export const image = (canvas) => canvas.evaluate((c) => c.toDataURL());
export async function waitForImage(canvas, expected) {
  await canvas.page().waitForFunction(
    ([selector, png]) => document.querySelector(selector)?.toDataURL() === png,
    [
      await canvas.evaluate((c) => {
        if (c.matches(".board")) return "canvas.board";
        return ".film canvas";
      }),
      expected,
    ],
  );
}
export async function stroke(page, y, swatchIndex) {
  await page.locator(".swatch").nth(swatchIndex).tap();
  const board = page.getByLabel("我的画布");
  await board.scrollIntoViewIfNeeded();
  const box = await board.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  try {
    for (let i = 0; i <= 6; i++) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: i ? "touchMove" : "touchStart",
        touchPoints: [
          {
            x: box.x + box.width * (0.22 + i * 0.075),
            y: box.y + box.height * y,
          },
        ],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } finally {
    await cdp.detach();
  }
}

// Independent expected score for the displayed canvas.
export async function drawnScore(page) {
  return page.evaluate(async () => {
    const board = document.querySelector("canvas.board");
    const original = document.querySelector(".reference");
    if (original instanceof HTMLImageElement) await original.decode();
    const pixels = (image) => {
      const surface = document.createElement("canvas");
      surface.width = board.width;
      surface.height = board.height;
      const ctx = surface.getContext("2d");
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, surface.width, surface.height).data;
    };
    const ink = pixels(board),
      target = pixels(original);
    const isPaper = (data, i) => data[i] === 255 && data[i + 1] === 253 && data[i + 2] === 245;
    let count = 0,
      credit = 0;
    for (let i = 0; i < ink.length; i += 4) {
      const blank = isPaper(ink, i),
        expectedBlank = isPaper(target, i);
      if (blank && expectedBlank) continue;
      count++;
      if (blank || expectedBlank) continue;
      const difference = Math.max(...[0, 1, 2].map((k) => Math.abs(ink[i + k] - target[i + k])));
      credit += 255 - difference;
    }
    return count ? Math.round((1000 * credit) / (255 * count)) / 10 : 0;
  });
}

// The keyboard can resize and pan the visual viewport without changing CSS vh.
export async function keyboard(page, height, offsetTop = 0) {
  await page.evaluate(
    async ([height, offsetTop]) => {
      for (const [key, value] of Object.entries({ height, offsetTop })) {
        if (height) Object.defineProperty(visualViewport, key, { configurable: true, value });
        else delete visualViewport[key];
      }
      visualViewport.dispatchEvent(new Event("resize"));
      visualViewport.dispatchEvent(new Event("scroll"));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    },
    [height, offsetTop],
  );
}

// Measure screen coordinates, including elements covered by the keyboard.
export async function screenLayout(page, selector) {
  return page.locator(selector).evaluateAll(async (elements) => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return elements.map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y - visualViewport.offsetTop, width, height].map((n) => Math.round(n * 10) / 10);
    });
  });
}

export async function setProfile(page, name) {
  await page.getByRole("button", { name: "编辑昵称和头像" }).last().click();
  await page.getByLabel("昵称", { exact: true }).fill(name);
  const avatar = { 甲: "橘猫", 乙: "小兔", 丙: "小狗", 丁: "青蛙" }[name];
  if (avatar) await page.getByRole("button", { name: avatar }).click();
  await page.getByRole("button", { name: "保存资料" }).click();
}
