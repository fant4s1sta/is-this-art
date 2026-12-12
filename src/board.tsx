import { useLayoutEffect, useEffect, useRef, useState, type PointerEvent as PenEvent } from "react";
import { W, H, blank, redraw, stamp, historyOf, palette, type Mark } from "./paint";
import { command, add, flush, now, myMarks, type Room, type Attempt } from "./session";
import { Art, useReference } from "./canvas";
import { Face, Icon, Nav, Sheet } from "./ui";
import { GuessScores, Messages, TurnHeader } from "./turn";
const tools = ["画笔", "铅笔", "马克笔", "喷枪"];
const colors = [0x312c43, 0xff6171, 0xff9944, 0xffdc45, 0x68d58f, 0x55bbfa, 0x9675f6, 0xff95ce].map(
  (c) => c + palette.length,
);
function hex(c: number) {
  return palette[c] ?? "#" + (c - palette.length).toString(16).padStart(6, "0");
}
export function Board({
  room,
  id,
  online,
  secret,
  attempts = [],
}: {
  room: Room;
  id: string;
  online: boolean;
  secret?: string;
  attempts?: Attempt[];
}) {
  const locked = room.phase !== "draw" || room.players.find((p) => p.id === id)?.submitted;
  const [panel, setPanel] = useState<"pen" | "zoom" | "submit" | "chat">();
  const [overlay, setOverlay] = useState(false),
    [grid, setGrid] = useState(false);
  const [undoable, setUndoable] = useState(false),
    [redoable, setRedoable] = useState(false);
  function refreshHistory() {
    const { groups, undone } = historyOf(myMarks());
    setUndoable(!!groups.length);
    setRedoable(!!undone.length);
  }
  function pick(c: number) {
    colorSet(c);
    if (tool === 4) toolSet(0);
    setPicking(false);
  }
  const guessing = room.mode === "guess";
  const [tool, toolSet] = useState(0),
    [color, colorSet] = useState(guessing ? colors[0] : 2),
    [size, sizeSet] = useState(5),
    [seconds, setSeconds] = useState(60);
  const canvas = useRef<HTMLCanvasElement>(null),
    bitmap = useRef<ImageData | null>(null),
    pointer = useRef<number | null>(null),
    frame = useRef(0);
  const canvasHeight = guessing ? W : H;
  const art = useReference(guessing ? "" : room.art);
  const [picking, setPicking] = useState(false);
  const paint = () => {
    if (!frame.current)
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        if (bitmap.current) canvas.current?.getContext("2d")?.putImageData(bitmap.current, 0, 0);
      });
  };
  useLayoutEffect(() => {
    refreshHistory();
    bitmap.current = redraw(myMarks(), blank(canvasHeight));
    canvas.current?.getContext("2d")?.putImageData(bitmap.current, 0, 0);
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [online, room.round, canvasHeight]);
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.ceil((room.start + 60000 - now()) / 1000)));
    tick();
    const h = setInterval(tick, 100);
    return () => clearInterval(h);
  }, [room.start]);
  function record(e: PenEvent<HTMLCanvasElement>, begin: boolean) {
    if (locked || now() >= room.start + 60000 || !bitmap.current) return;
    const b = e.currentTarget.getBoundingClientRect();
    const marks = myMarks(),
      last = marks.at(-1);
    const m: Mark = {
      x: Math.min(W - 1, Math.max(0, Math.floor(((e.clientX - b.left) * W) / b.width))),
      y: Math.min(
        canvasHeight - 1,
        Math.max(0, Math.floor(((e.clientY - b.top) * canvasHeight) / b.height)),
      ),
      tool,
      color,
      size,
      t: Math.max(0, now() - room.start),
      begin,
    };
    if (!begin && last?.x === m.x && last.y === m.y) return;
    stamp(bitmap.current, m, last, marks.length);
    add(m);
    if (begin) {
      setUndoable(true);
      setRedoable(false);
    }
    paint();
  }
  function edit(tool: number) {
    if (locked || !seconds || pointer.current !== null) return;
    add({ x: 0, y: 0, size: 2, color: 0, tool, t: Math.max(0, now() - room.start) });
    bitmap.current = redraw(myMarks(), blank(canvasHeight));
    refreshHistory();
    canvas.current?.getContext("2d")?.putImageData(bitmap.current, 0, 0);
    flush();
  }
  const close = () => setPanel(undefined);
  const swatches = guessing ? colors : (art?.colors ?? []);
  const [focus, setFocus] = useState(false);
  return (
    <>
      <Nav title={guessing ? "你画我猜" : "临摹大赛"} room={room} />
      {guessing ? (
        <GuessScores room={room} id={id} />
      ) : (
        <div className="copy-info">
          <button
            className={"sample box" + (picking ? " picking" : "")}
            aria-label={picking ? "从原画取色" : "放大原画"}
            disabled={!art}
            onClick={(e) => {
              if (!picking) return setPanel("zoom");
              if (!art) return;
              const b = e.currentTarget.querySelector("canvas")!.getBoundingClientRect();
              const x = Math.floor(((e.clientX - b.left) * W) / b.width),
                y = Math.floor(((e.clientY - b.top) * H) / b.height);
              if (x < 0 || x >= W || y < 0 || y >= H) return;
              const i = (y * W + x) * 4,
                d = art.image.data;
              pick(palette.length + d[i] * 65536 + d[i + 1] * 256 + d[i + 2]);
            }}
          >
            <b className="tape">{picking ? "点图取色" : "原画"}</b>
            <Art art={art} />
            {!picking && <Icon name="expand" />}
          </button>
          <div className="timer">
            <span>
              <Icon name="flag" />第 {room.round} 轮
            </span>
            <strong className={seconds <= 10 ? "danger" : ""}>
              <Icon name="clock" />
              {seconds}
              <small>s</small>
            </strong>
            <div className="bar">
              <i style={{ width: (seconds / 60) * 100 + "%" }} />
            </div>
            <div className="mini">
              {room.players.slice(0, 4).map((p) => (
                <div key={p.id} className={p.online ? "" : "offline"}>
                  <Face pic={p.avatar} />
                  <i>
                    <Icon name={p.submitted ? "check" : "pen"} />
                  </i>
                </div>
              ))}
              {room.players.length > 4 && <small>+{room.players.length - 4}</small>}
            </div>
          </div>
        </div>
      )}
      <section className={"paper box" + (focus ? " focused" : "")}>
        {guessing ? (
          <TurnHeader
            room={room}
            seconds={seconds}
            secret={secret ?? ""}
            focus={focus}
            toggle={() => setFocus(!focus)}
          />
        ) : (
          <div className="paper-head">
            <b>
              <Icon name="pen" />
              我的画布
            </b>
            <button aria-label="辅助网格" aria-pressed={grid} onClick={() => setGrid(!grid)}>
              <Icon name="grid" />
            </button>
          </div>
        )}
        <div className={"surface" + (grid ? " grid" : "")}>
          <canvas
            width={W}
            height={canvasHeight}
            ref={canvas}
            aria-label="我的画布"
            className={guessing ? "board square-board" : "board"}
            onPointerDown={(e) => {
              if (locked || pointer.current !== null || !seconds) return;
              pointer.current = e.pointerId;
              e.currentTarget.setPointerCapture(e.pointerId);
              record(e, true);
            }}
            onPointerMove={(e) => {
              if (pointer.current === e.pointerId) record(e, false);
            }}
            onLostPointerCapture={() => {
              pointer.current = null;
              flush();
            }}
          />
          {overlay && <Art art={art} />}
        </div>
        {!guessing && <small>{locked ? "已收笔" : art?.name}</small>}
      </section>
      <fieldset className="toolbox box" disabled={locked || !seconds}>
        <div className="tools">
          <button
            aria-label="选择笔型"
            aria-pressed={tool !== 4}
            onClick={() => (tool === 4 ? toolSet(0) : setPanel("pen"))}
          >
            <Icon name="pen" />
          </button>
          <button aria-label="橡皮" aria-pressed={tool === 4} onClick={() => toolSet(4)}>
            <Icon name="rubber" />
          </button>
          <label className="size">
            <i style={{ width: size + 5, height: size + 5 }} />
            <Icon name="down" />
            <select aria-label="笔刷粗细" value={size} onChange={(e) => sizeSet(+e.target.value)}>
              <option value="2">细</option>
              <option value="5">中</option>
              <option value="10">粗</option>
            </select>
          </label>
          <span />
          <button aria-label="撤销一笔" disabled={!undoable} onClick={() => edit(5)}>
            <Icon name="undo" />
          </button>
          <button aria-label="重做一笔" disabled={!redoable} onClick={() => edit(6)}>
            <Icon name="redo" />
          </button>
          <button aria-label="清空画布" disabled={!undoable} onClick={() => edit(7)}>
            <Icon name="clear" />
          </button>
        </div>
        <div className="colors">
          {swatches.map((c) => (
            <button
              key={c}
              aria-label={"颜色 " + hex(c)}
              aria-pressed={c === color}
              className="swatch"
              style={{ background: hex(c) }}
              onClick={() => pick(c)}
            >
              {c === color && <Icon name="check" />}
            </button>
          ))}
          {!guessing && (
            <button
              className="dropper"
              aria-label="原画吸管"
              aria-pressed={picking}
              onClick={() => setPicking(!picking)}
            >
              <svg
                className="icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              >
                <path d="M10 8l6 6m-4-4 6-6q3-2 3 2l-6 6M11 9l-8 8v4l4-1 7-8" />
              </svg>
            </button>
          )}
          <label className="custom" style={swatches.includes(color) ? {} : { background: hex(color) }}>
            <Icon name="plus" />
            <input
              type="color"
              aria-label="画笔颜色"
              value={hex(color)}
              onChange={(e) => pick(palette.length + parseInt(e.target.value.slice(1), 16))}
            />
          </label>
        </div>
      </fieldset>
      <footer>
        {guessing ? (
          <button className="secondary" aria-label="查看猜词" onClick={() => setPanel("chat")}>
            <Icon name="chat" />
            {attempts.length > 0 && <i />}
          </button>
        ) : (
          <button
            className="secondary"
            disabled={!art}
            aria-pressed={overlay}
            onClick={() => setOverlay(!overlay)}
          >
            <Icon name="layers" />
            叠图辅助
          </button>
        )}
        <button
          className="action"
          disabled={!online || !seconds || locked}
          aria-label={guessing ? "完成作画并锁定" : undefined}
          onClick={() => (guessing ? command("seal", room.round) : setPanel("submit"))}
        >
          {guessing
            ? "画好了"
            : room.phase === "scoring"
              ? "评分中…"
              : locked
                ? "已提交，等待结算"
                : "提交作品"}
          <Icon name="plane" />
        </button>
      </footer>
      {panel === "pen" && (
        <Sheet title="选择笔型" close={close}>
          <div className="pen-options">
            {tools.map((t, i) => (
              <button
                key={i}
                aria-pressed={i === tool}
                onClick={() => {
                  toolSet(i);
                  close();
                }}
              >
                {t}
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {panel === "zoom" && (
        <Sheet title={art?.name ?? "原画"} close={close}>
          <Art art={art} />
        </Sheet>
      )}
      {panel === "chat" && (
        <Sheet title="大家在猜" close={close}>
          <Messages room={room} attempts={attempts} />
        </Sheet>
      )}
      {panel === "submit" && !locked && (
        <Sheet title="提交作品？" close={close}>
          <p>提交后画布会锁定，倒计时结束后一起揭晓成绩。</p>
          <button
            className="action"
            onClick={() => {
              command("submit", room.round);
              close();
            }}
          >
            确认提交
          </button>
          <button className="secondary" onClick={close}>
            继续作画
          </button>
        </Sheet>
      )}
    </>
  );
}
