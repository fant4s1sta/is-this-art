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
    if (server.exitCode !== null)
      throw Error("Game server exited during startup");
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
export async function stroke(page, y, color) {
  await page.getByRole("button", { name: color, exact: true }).tap();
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

// Independent expected score for the displayed canvas, using the scoring mask.
export async function drawnScore(page) {
  return page.evaluate(async () => {
    const board = document.querySelector("canvas.board");
    const original = document.querySelector(".reference");
    const mask = new Image();
    mask.src = original.src.replace(/\.png$/, "-mask.png");
    await mask.decode();
    const pixels = (image) => {
      const surface = document.createElement("canvas");
      surface.width = board.width;
      surface.height = board.height;
      const ctx = surface.getContext("2d");
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, surface.width, surface.height).data;
    };
    const ink = pixels(board),
      target = pixels(original),
      regions = pixels(mask);
    const features = (data, i) => {
      const values = [data[i], data[i + 1], data[i + 2]];
      if (values[0] === 255 && values[1] === 253 && values[2] === 245)
        return null;
      const low = Math.min(...values),
        span = Math.max(24, Math.max(...values) - low);
      return values.concat(
        values.map((v) => Math.floor((96 * (v - low)) / span)),
      );
    };
    const reference = [],
      painted = [],
      area = [0, 0],
      required = [0, 0];
    for (let i = 0; i < ink.length; i += 4) {
      const r = regions[i] > 127 ? 0 : 1;
      const index = i / 4;
      reference.push(features(target, i));
      area[r]++;
      if (reference[index]) required[r]++;
      const color = features(ink, i);
      if (color)
        painted.push({
          x: index % board.width,
          y: Math.floor(index / board.width),
          r,
          color,
        });
    }
    let best = 0;
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -5; dx <= 5; dx++) {
        const count = [...required],
          credit = [0, 0];
        for (const { x, y, r: source, color } of painted) {
          const tx = x - dx,
            ty = y - dy;
          if (tx < 0 || ty < 0 || tx >= board.width || ty >= board.height) {
            count[source]++;
            continue;
          }
          const index = ty * board.width + tx,
            r = regions[index * 4] > 127 ? 0 : 1;
          const original = reference[index];
          if (!original) {
            count[r]++;
            continue;
          }
          let distance = 0;
          for (let k = 0; k < 6; k++)
            distance = Math.max(distance, Math.abs(color[k] - original[k]));
          credit[r] += Math.max(0, 64 - distance);
        }
        const fraction = credit.map((v, r) =>
          count[r] ? v / (64 * count[r]) : 0,
        );
        for (const r of [0, 1])
          if (!required[r] && area[r])
            fraction[r] = fraction[1 - r] * Math.max(0, 1 - count[r] / area[r]);
        best = Math.max(
          best,
          Math.round(700 * fraction[0]) + Math.round(300 * fraction[1]),
        );
      }
    return best / 10;
  });
}
