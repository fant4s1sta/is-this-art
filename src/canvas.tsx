import { useEffect, useRef, useLayoutEffect, useState } from "react";
import { W, H, blank, redraw, stamp, type Mark } from "./paint";
import { reference, type Reference } from "./score";
export function useReference(id: string) {
  const [art, setArt] = useState<Reference>();
  useEffect(() => {
    let active = true;
    let retry: number;
    function load() {
      reference(id)
        .then((result) => {
          if (active) setArt(result);
        })
        .catch(() => {
          if (active) retry = window.setTimeout(load, 2000);
        });
    }
    if (id) load();
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [id]);
  return art?.id === id ? art : undefined;
}

export function Art({ art }: { art?: Reference }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (art) canvas.current?.getContext("2d")?.putImageData(art.image, 0, 0);
  }, [art]);
  if (!art) return <span role="status">正在加载原画…</span>;
  return (
    <canvas
      className="reference"
      width={W}
      height={H}
      ref={canvas}
      role="img"
      aria-label={"原作 · " + art.name}
    />
  );
}
export function Thumb({ marks, time, height = H }: { marks: Mark[]; time: number; height?: number }) {
  const el = useRef<HTMLCanvasElement>(null);
  const cache = useRef<{
    marks: Mark[];
    image: ImageData;
    count: number;
  } | null>(null);
  useEffect(() => {
    if (!cache.current || cache.current.marks !== marks || cache.current.image.height !== height)
      cache.current = { marks, image: blank(height), count: 0 };
    const c = cache.current;
    if (c.count > 0 && marks[c.count - 1].t > time) {
      c.count = 0;
      c.image = blank(height);
    }
    // Several history commands can arrive in a single reconnect snapshot.
    // Replay the visible prefix just once instead of once per command.
    let end = c.count,
      needsReplay = false;
    while (end < marks.length && marks[end].t <= time) {
      if (marks[end].tool >= 5) needsReplay = true;
      end++;
    }
    if (needsReplay) c.image = redraw(marks.slice(0, end), blank(height));
    else for (let i = c.count; i < end; i++) stamp(c.image, marks[i], marks[i - 1], i);
    c.count = end;
    el.current?.getContext("2d")?.putImageData(c.image, 0, 0);
  }, [marks, marks.length, time, height]);
  return <canvas ref={el} width={W} height={height} />;
}
