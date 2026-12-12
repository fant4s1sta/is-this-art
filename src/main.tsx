import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as PenEvent } from "react";
import { createRoot } from "react-dom/client";
import { W, H, palette, blank, stamp, redraw } from "./paint";
import type { Mark } from "./paint";
import { useGame, enter, command, add, flush, myMarks, now } from "./session";
import type { Room, CardHand } from "./session";
import { reference, type Reference } from "./score";
import "./style.css";

const tools = ["画笔", "铅笔", "马克笔", "喷枪", "橡皮"];
const icons = ["brush", "pencil", "marker", "spray", "eraser"];
const colorNames = [
  "深绿",
  "砖红",
  "梨黄",
  "草绿",
  "米白",
  "深棕",
  "粉红",
  "纸白",
];
function useReference(id: string) {
  const [art, setArt] = useState<Reference>();
  useEffect(() => {
    let active = true;
    let retry: number;
    function load() {
      reference(id).then(result => {
        if (active) setArt(result);
      }).catch(() => {
        if (active) retry = window.setTimeout(load, 2000);
      });
    }
    if (id) load();
    return () => { active = false; clearTimeout(retry); };
  }, [id]);
  return art?.id === id ? art : undefined;
}

function Art({ art }: { art?: Reference }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (art) canvas.current?.getContext("2d")?.putImageData(art.image, 0, 0);
  }, [art]);
  if (!art) return <span role="status">正在加载原画…</span>;
  return <canvas className="reference" width={W} height={H} ref={canvas} role="img" aria-label={"原作 · " + art.name} />;
}
function Entry({ code, busy }: { code?: string; busy: boolean }) {
  const [name, setName] = useState(""),
    [room, setRoom] = useState(code || "");
  const [selectedMode, setSelectedMode] = useState("copy");
  const [entryMode, setEntryMode] = useState<"create" | "manual" | "invite">(code ? "invite" : "create");
  const joining = entryMode !== "create";
  const roomInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (entryMode === "manual") roomInput.current?.focus({ preventScroll: true });
  }, [entryMode]);
  return (
    <section className="museum">
      <h1>
        <img src="/ui/logo.png" alt="这像画吗" />
      </h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          enter(name.trim(), joining ? room : undefined, selectedMode);
        }}
      >
        <label className="field">
          画家艺名
          <input
            required
            maxLength={12}
            enterKeyHint={joining && room.length < 6 ? "next" : "go"}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && joining && room.length < 6) {
                e.preventDefault();
                roomInput.current?.focus({ preventScroll: true });
              }
            }}
            value={name}
            placeholder="比如：毕加不索"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {!joining && <fieldset className="mode-picker" disabled={busy}>
          <legend>游戏玩法</legend>
          <div className="mode-options">
            {[
              { value: "copy", title: "限时临摹", range: "1–16 人", icon: "brush" },
              { value: "guess", title: "你画我猜", range: "2–8 人", icon: "pencil" },
            ].map(mode => (
              <label key={mode.value} className="mode-option">
                <input type="radio" name="mode" aria-label={mode.title} value={mode.value}
                  checked={selectedMode === mode.value} onChange={() => setSelectedMode(mode.value)} />
                <img src={`/ui/${mode.icon}.png`} alt="" />
                <span><b>{mode.title}</b><small>{mode.range}</small></span>
              </label>
            ))}
          </div>
        </fieldset>}
        {joining && (
          <div className="code">
            <button
              type="button"
              className="collapse"
              onClick={() => setEntryMode("create")}
            >
              收起
            </button>
            <label className="field">
              房间号
              <input
                required
                ref={roomInput}
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                maxLength={6}
                pattern="[A-Z0-9]{6}"
                value={room}
                placeholder="输入 6 位房间号"
                onChange={(e) => setRoom(e.target.value.trim().toUpperCase())}
              />
            </label>
          </div>
        )}
        <button
          className="action"
          disabled={busy || !name.trim() || (joining && room.length !== 6)}
        >
          {busy ? "连接中…" : joining ? "确认加入" : "创建房间"}
        </button>
        {!joining && (
          <button
            className="secondary"
            type="button"
            onMouseDown={e => e.preventDefault()}
            onClick={() => setEntryMode("manual")}
          >
            加入房间
          </button>
        )}
      </form>
    </section>
  );
}
function Top({ title, detail }: { title: string; detail?: string }) {
  return (
    <header>
      <h1>{title}</h1>
      <b>{detail}</b>
    </header>
  );
}
const playerFaces = ["🐼", "🦊", "🐨", "🐯", "🐸", "🐰", "🐶", "🐱"];

function PlayerAvatar({ seat }: { seat: number }) {
  return <span className="player-avatar" aria-hidden="true">{playerFaces[seat % playerFaces.length]}</span>;
}

function GuessScores({ room }: { room: Room }) {
  return <ul className="guess-scores" aria-label="玩家积分">
    {room.players.map((p, seat) => <li key={p.id} className={p.id === room.drawer ? "is-drawer" : undefined}>
      <PlayerAvatar seat={seat} />
      <span className="score-name" title={p.name}>{p.name}</span>
      <strong>{p.score} 分</strong>
      {p.id === room.drawer && <span className="drawer-label">画家</span>}
      {room.winners?.includes(p.id) && <span className="guessed-label">✓ 猜中</span>}
    </li>)}
  </ul>;
}

function Lobby({
  room,
  id,
  online,
}: {
  room: Room;
  id: string;
  online: boolean;
}) {
  const [hint, setHint] = useState(""),
    [confirm, setConfirm] = useState(false);
  const host = room.players[0].id === id;
  const guessMax = 8;
  const playerCount = room.players.length;
  async function invite() {
    try {
      await navigator.clipboard.writeText(location.href);
      setHint("");
    } catch {
      setHint("把房间号 " + room.code + " 发给朋友即可");
    }
  }
  return (
    <>
      <Top title="游戏大厅" detail={`${playerCount} / ${room.mode === "guess" ? guessMax : 16} 人`} />
      <section className="room-code">
        <div>
          房间号<strong>{room.code}</strong>
          <button className="link" onClick={invite}>
            复制邀请链接 ↗
          </button>
        </div>
        <img src="/ui/lobby.webp" alt="" />
      </section>
      {hint && <small role="status">{hint}</small>}
      <p>玩法 · {room.mode === "guess" ? "你画我猜" : "限时临摹"}</p>
      {room.mode === "guess" && <small>每人画两次。猜中依次得 5、3、1 分。每有一人猜中，画家得 1 分。</small>}
      <h2>画友签到</h2>
      <ol className="roster">
        {room.players.map((p, i) => (
          <li key={p.id}>
            <small>{String(i + 1).padStart(2, "0")}</small>
            <b>
              {p.name}
              {i === 0 ? " · 房主" : ""}
              {p.online ? "" : " · 离线"}
            </b>
            {room.mode === "guess" ? <PlayerAvatar seat={i} /> : <img alt="" src={"/ui/" + icons[i % icons.length] + ".png"} />}
          </li>
        ))}
      </ol>
      <footer>
        {host ? (
          <button
            className="action"
            disabled={!online || (room.mode === "guess" && (playerCount < 2 || playerCount > guessMax))}
            onClick={() => command("start")}
          >
            开始作画
          </button>
        ) : (
          <p>等待房主开始作画…</p>
        )}
        <button
          className="secondary"
          disabled={!online}
          onClick={() => (host ? setConfirm(true) : command("leave"))}
        >
          {host ? "离开并解散房间" : "离开房间"}
        </button>
      </footer>
      {confirm && (
        <div className="veil">
          <section role="alertdialog" aria-label="解散房间">
            <h2>解散房间？</h2>
            <p>所有画友都会回到首页。</p>
            <button className="action" onClick={() => command("leave")}>
              确认解散
            </button>
            <button className="secondary" onClick={() => setConfirm(false)}>
              留在房间
            </button>
          </section>
        </div>
      )}
    </>
  );
}
function Board({ room, online, secret }: { room: Room; online: boolean; secret?: string }) {
  const guessing = room.mode === "guess";
  const [tool, toolSet] = useState(0),
    [color, colorSet] = useState(guessing ? palette.length : 2),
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
        if (bitmap.current)
          canvas.current?.getContext("2d")?.putImageData(bitmap.current, 0, 0);
      });
  };
  useEffect(() => {
    bitmap.current = redraw(myMarks(), blank(canvasHeight));
    paint();
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [online, room.round, canvasHeight]);
  useEffect(() => {
    const tick = () =>
      setSeconds(Math.max(0, Math.ceil((room.start + 60000 - now()) / 1000)));
    tick();
    const h = setInterval(tick, 100);
    return () => clearInterval(h);
  }, [room.start]);
  function record(e: PenEvent<HTMLCanvasElement>, begin: boolean) {
    if (now() >= room.start + 60000 || !bitmap.current) return;
    const b = e.currentTarget.getBoundingClientRect();
    const marks = myMarks(),
      last = marks.at(-1);
    const m: Mark = {
      x: Math.min(
        W - 1,
        Math.max(0, Math.floor(((e.clientX - b.left) * W) / b.width)),
      ),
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
    paint();
  }
  function undo() {
    if (!seconds || pointer.current !== null) return;
    add({ x: 0, y: 0, size: 2, color: 0, tool: 5, t: now() - room.start });
    bitmap.current = redraw(myMarks(), blank(canvasHeight));
    paint();
    flush();
  }
  return (
    <>
      <Top
        title={guessing ? "轮到你画" : "限时作画"}
        detail={
          seconds === 60 ? "01:00" : "00:" + String(seconds).padStart(2, "0")
        }
      />
      {guessing && <GuessScores room={room} />}
      {guessing ? <p>本回合答案 · {secret}</p> : <button
        className="sample-art"
        aria-label="从原画取色"
        disabled={!picking || !art}
        onClick={(e) => {
          if (!art) return;
          const box = e.currentTarget.getBoundingClientRect();
          const x = Math.min(
            W - 1,
            Math.max(0, Math.floor(((e.clientX - box.left) * W) / box.width)),
          );
          const y = Math.min(
            H - 1,
            Math.max(0, Math.floor(((e.clientY - box.top) * H) / box.height)),
          );
          const target = art.image.data;
          const i = (y * W + x) * 4;
          colorSet(
            palette.length +
              target[i] * 65536 +
              target[i + 1] * 256 +
              target[i + 2],
          );
          setPicking(false);
        }}
      >
        <Art art={art} />
      </button>}
      <canvas
        className={guessing ? "board square-board" : "board"}
        width={W}
        height={canvasHeight}
        ref={canvas}
        aria-label="我的画布"
        onPointerDown={(e) => {
          if (pointer.current !== null || !seconds) return;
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
      <section className="toolbox">
        <div className="brushes">
          {tools.map((label, i) => (
            <button
              key={label}
              aria-pressed={tool === i}
              onClick={() => toolSet(i)}
            >
              <img src={"/ui/" + icons[i] + ".png"} alt="" />
              {label}
            </button>
          ))}
        </div>
        {!guessing && <div className="tools">
          <span>本题色</span>
          {art?.colors.map((i) => (
            <button
              key={i}
              aria-label={
                colorNames[i] ??
                "颜色 #" + (i - palette.length).toString(16).padStart(6, "0")
              }
              aria-pressed={color === i}
              className={"swatch " + (color === i ? "sel" : "")}
              style={{
                background:
                  palette[i] ??
                  "#" + (i - palette.length).toString(16).padStart(6, "0"),
              }}
              onClick={() => colorSet(i)}
            />
          ))}
        </div>}
        <div className="controls">
          {guessing ? <label>
            画笔颜色
            <input type="color"
              value={"#" + (color - palette.length).toString(16).padStart(6, "0")}
              onChange={e => colorSet(palette.length + Number.parseInt(e.target.value.slice(1), 16))}
            />
          </label> : <button
            aria-pressed={picking}
            style={
              color >= palette.length
                ? {
                    borderColor:
                      "#" +
                      (color - palette.length).toString(16).padStart(6, "0"),
                  }
                : undefined
            }
            onClick={() => setPicking(!picking)}
          >
            原画吸管
          </button>}
          <label>
            笔刷粗细{" "}
            <select value={size} onChange={(e) => sizeSet(+e.target.value)}>
              <option value="2">细</option>
              <option value="5">中</option>
              <option value="10">粗</option>
            </select>
          </label>
          <button onClick={undo}>↶ 撤销一笔</button>
        </div>
      </section>
      {guessing && <button className="action" disabled={!online || !seconds} onClick={() => command("seal",room.round)}>完成作画并锁定</button>}
    </>
  );
}
function Thumb({ marks, time, height = H }: { marks: Mark[]; time: number; height?: number }) {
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
    while (c.count < marks.length && marks[c.count].t <= time) {
      const m = marks[c.count];
      if (m.tool === 5) c.image = redraw(marks.slice(0, c.count + 1), blank(height));
      else stamp(c.image, m, marks[c.count - 1], c.count);
      c.count++;
    }
    el.current?.getContext("2d")?.putImageData(c.image, 0, 0);
  }, [marks, marks.length, time, height]);
  return <canvas ref={el} width={W} height={height} />;
}
const empty: Mark[] = [];
function Results({
  room,
  id,
  films,
}: {
  room: Room;
  id: string;
  films: Record<string, Mark[]>;
}) {
  const art = useReference(room.art);
  const elapsed = () => Math.max(0, now() - room.start - 60000);
  const [time, setTime] = useState(elapsed);
  const slot = Math.floor(time / 7000),
    rank = slot >= room.players.length;
  useEffect(() => {
    if (rank) return;
    const h = window.setInterval(() => setTime(elapsed()), 40);
    return () => clearInterval(h);
  }, [rank, room.start]);
  const artist = room.players[slot],
    within = time % 7000,
    reveal = within >= 5000;
  const order = [...room.players].sort((a, b) => b.score - a.score);
  const points = (p: (typeof order)[number]) => (p.score / 10).toFixed(1);
  const position = (p: (typeof order)[number]) =>
    1 + order.findIndex((q) => q.score === p.score);
  const remaining = room.players.filter(p => !p.departed);
  const readyCount = remaining.filter(p => p.ready).length;
  const self = order.find((p) => p.id === id)!;
  return (
    <>
      <Top
        title={rank ? "最终排名" : reveal ? "成绩揭晓" : artist.name + " 上场"}
        detail={
          rank
            ? "第 " + room.round + " 轮"
            : "第 " + (slot + 1) + " 位 / " + room.players.length
        }
      />
      {rank ? (
        <>
          <figure className="winner">
            <Thumb marks={films[order[0].id] ?? empty} time={60000} />
            <figcaption>第一名 · {order[0].name}</figcaption>
          </figure>
          <div id="personal">
            <span>我的成绩 · 第 {position(self)} 名</span>
            <b>{points(self)} 分</b>
          </div>
          <div className="rank-title">
            <b>全员成绩</b>
            <small>满分 100 分</small>
          </div>
          <div id="ranklist">
            {order.map((p) => (
              <div
                className={"rank-row " + (p.id === id ? "me" : "")}
                key={p.id}
              >
                <span className="place">{position(p)}</span>
                <Thumb marks={films[p.id] ?? empty} time={60000} />
                <div>
                  <b>{p.name}</b>
                </div>
                <strong>{points(p)}</strong>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <small>原画</small>
          <Art art={art} />
          <figure className="film">
            <figcaption>{artist.name} 的作品</figcaption>
            <Thumb
              marks={films[artist.id] ?? empty}
              time={Math.min(60000, within * 12)}
            />
          </figure>
          <section
            key={artist.id}
            className={"jury " + (reveal ? "reveal" : "")}
          >
            <div className="judge" role="img" aria-label="打分奇歪头看画">
              <img src="/ui/judge.png" alt="" />
              <img src="/ui/tilt.png" alt="" />
              <img src="/ui/blink.png" alt="" />
            </div>
            <div className="placard">
              {reveal ? (
                <>
                  <small>打分奇亮牌</small>
                  <strong>{points(artist)} 分</strong>
                </>
              ) : (
                <>
                  <small>打分奇看画中</small>
                  <b>
                    {
                      [
                        "且慢，我再瞄一眼。",
                        "这笔，有点眼熟。",
                        "别急，胡子还没捋完。",
                      ][slot % 3]
                    }
                  </b>
                </>
              )}
            </div>
            <div className="desk">评委 · 打分奇</div>
          </section>
          <p>
            {room.players[slot + 1]
              ? "下一位　" + room.players[slot + 1].name
              : "下一幕　最终排名"}
          </p>
        </>
      )}
      {rank && (
        <footer className="result-actions">
          <button className="action" disabled={self.ready} onClick={() => command("ready", room.round)}>
            {self.ready ? "已准备，等待其他玩家" : "再画一局"}（{readyCount}/{remaining.length}）
          </button>
          <button className="secondary" onClick={() => command("leave")}>
            回到首页
          </button>
        </footer>
      )}
    </>
  );
}
function canGuess(room: Room, id: string) {
  return room.mode === "guess" && (room.phase === "draw" || room.phase === "guess")
    && room.drawer !== id && !room.winners?.includes(id);
}

function GuessFields({ length, enabled, error, submit }: {
  length: number; enabled: boolean; error: string; submit: (answer: string) => void;
}) {
  const hint = `猜猜画的是什么 · ${length} 个字`;
  const [cells, setCells] = useState<string[]>(() => Array(length).fill(""));
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const composing = useRef(false);
  const complete = cells.every(cell => Array.from(cell).length === 1 && cell.trim());

  function fill(start: number, text: string) {
    const letters = Array.from(text.trim()).slice(0, length - start);
    setCells(previous => {
      const next = previous.slice();
      next.splice(start, Math.max(1, letters.length), ...(letters.length ? letters : [""]));
      return next;
    });
    if (letters.length) {
      const field = inputs.current[Math.min(start + letters.length, length - 1)];
      field?.focus({ preventScroll: true });
      field?.select();
    }
  }

  return <form className="guess-form" onSubmit={event => {
    event.preventDefault();
    if (!enabled || !complete || composing.current) return;
    submit(cells.join(""));
    setCells(Array(length).fill(""));
    // Keep an open keyboard up for a retry without reopening a dismissed one.
    if (event.currentTarget.querySelector("input:focus")) {
      inputs.current[0]?.focus({ preventScroll: true });
    }
  }}>
    <fieldset className="guess-fields" aria-label={hint}>
      <legend>{error ? <span role="status">{error}</span> : hint}</legend>
      <div className="guess-letters">{cells.map((cell, i) => <input key={i}
        aria-label={`第 ${i + 1} 个字`} ref={el => { inputs.current[i] = el; }}
        value={cell} autoComplete="off" autoCorrect="off" spellCheck={false}
        enterKeyHint="send" onFocus={e => e.target.select()}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={e => { composing.current = false; fill(i, e.currentTarget.value); }}
        onChange={e => {
          const text = e.target.value;
          if (composing.current) {
            setCells(previous => previous.map((v, j) => j === i ? text : v));
          } else {
            fill(i, text);
          }
        }}
        onPaste={e => { e.preventDefault(); fill(i, e.clipboardData.getData("text")); }}
        onKeyDown={e => {
          if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (e.key === "Backspace" && !cell && i > 0) {
            e.preventDefault();
            fill(i - 1, "");
            inputs.current[i - 1]?.focus({ preventScroll: true });
          }
        }}
      />)}</div>
    </fieldset>
    <button className="action" disabled={!enabled || !complete}
      onMouseDown={e => e.preventDefault()}>提交猜测</button>
  </form>;
}

function GuessGame({ room, id, online, live, secret, hand, error }: {
  error: string;
  room: Room; id: string; online: boolean; live: Mark[]; secret: string; hand?: CardHand;
}) {
  const [clock, setClock] = useState(now);
  useEffect(() => {
    if (!room.deadline) return;
    const timer = window.setInterval(() => setClock(now()), 200);
    return () => clearInterval(timer);
  }, [room.deadline]);
  const drawer = room.players.find(p => p.id === room.drawer);
  const drawing = room.drawer === id;
  const prompt = room.phase === "prompt";
  const place = (room.winners ?? []).indexOf(id);
  const seconds = Math.max(0, Math.ceil(((room.deadline ?? 0) - clock) / 1000));
  if (room.phase === "over") {
    const ranking = [...room.players].sort((a,b) => b.score-a.score);
    return <>
      <Top title="最终排名" detail="两轮完成" />
      <ol className="roster">{ranking.map(p => <li key={p.id}><PlayerAvatar seat={room.players.indexOf(p)} /><b>第 {1+ranking.findIndex(q => q.score === p.score)} 名　{p.name}</b><strong>{p.score} 分</strong></li>)}</ol>
      <button className="secondary" disabled={!online} onClick={() => command("leave")}>离开房间</button>
    </>;
  }
  if (room.phase === "draw" && drawing) return <Board room={room} online={online} secret={secret} />;
  return <>
    <Top title={prompt ? "画家选词" : room.phase === "draw" ? "看画猜题" : "最后抢答"} detail={`第 ${Math.ceil(room.round / room.players.length)} / 2 轮`} />
    <GuessScores room={room} />
    <p>{drawer?.name} 作画　{prompt ? (drawing ? "选一张词卡，开始作画" : "等待画家选词") : `剩余 ${seconds} 秒`}</p>
    {!prompt && <div className="guess-canvas"><Thumb marks={live} time={60000} height={W} /></div>}
    {prompt && drawing && hand && <>
      <div className="word-cards" role="group" aria-label="本回合词卡">
        {hand.words.map(word => <button key={word} disabled={!online} onClick={() => command("answer", room.round, word)}>{word}</button>)}
      </div>
      <button className="secondary" disabled={!online || !hand.refreshesLeft}
        onClick={() => command("refreshCards", room.round, hand.words[0])}>
        刷新词卡（剩余 {hand.refreshesLeft} 次）
      </button>
    </>}
    {canGuess(room, id) && room.answerLength && <GuessFields error={error} length={room.answerLength} enabled={online && seconds > 0}
      submit={answer => command("guess", room.round, answer)} />}
    {place >= 0 && <p role="status">你第 {place+1} 个猜中，获得 {place === 0 ? 5 : place === 1 ? 3 : 1} 分。</p>}
    {drawing && !prompt && <p>画布已锁定，等待猜题结束。</p>}
  </>;
}
function App() {
  const screen = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const main = screen.current!;
    const viewport = main.parentElement!;
    const visual = window.visualViewport;
    // Overlay the keyboard even in WebViews that shrink the layout viewport.
    // A width change (rotation or split view) starts a new layout.
    let frame = 0, settleTimer = 0, layoutWidth = 0, layoutHeight = 0;
    function syncViewport() {
      if (visual && visual.scale !== 1) return;
      clearTimeout(settleTimer);
      const { clientWidth, clientHeight } = document.documentElement;
      const active = document.activeElement;
      const typing = active instanceof HTMLInputElement && active.type === "text";
      // Blur can precede the closing animation. Wait for the original height,
      // or accept a genuinely resized window once viewport events settle.
      const closing = viewport.style.padding && (visual?.height ?? clientHeight) < layoutHeight - 1;
      if (clientWidth !== layoutWidth || (!typing && !closing)) {
        layoutWidth = clientWidth;
        layoutHeight = clientHeight;
        viewport.style.height = clientHeight + "px";
        viewport.style.maxWidth = clientWidth > clientHeight ? "460px" : "none";
        viewport.style.removeProperty("padding");
      } else if (!typing) {
        settleTimer = window.setTimeout(() => {
          viewport.style.removeProperty("padding");
          syncViewport();
        }, 350);
      }
      // The keyboard can also replace the home indicator's safe area.
      if (typing && !viewport.style.padding) viewport.style.padding = getComputedStyle(viewport).padding;
      // Compensate for the browser panning to reveal the focused field.
      viewport.style.top = Math.max(0, visual?.offsetTop ?? 0) + "px";
    }
    function scheduleSync() {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        syncViewport();
      });
    }
    syncViewport();
    // Measure the safe area and the untransformed page independently. Extra
    // height becomes layout space on tall phones. Short screens fit by height.
    const designWidth = 390;
    main.style.setProperty("--design-width", designWidth + "px");
    function fit() {
      const style = getComputedStyle(viewport);
      const width = parseFloat(style.width) - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const height = parseFloat(style.height) - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      if (width <= 0 || height <= 0) return;
      main.style.setProperty("--design-height", height * designWidth / width + "px");
      // Computed sizes retain subpixels and exclude the previous transform.
      const page = getComputedStyle(main);
      const scale = Math.min(width / parseFloat(page.width), height / parseFloat(page.height));
      main.style.setProperty("--screen-scale", String(scale));
    }
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(viewport);
    observer.observe(main, { box: "border-box" });
    main.addEventListener("focusin", syncViewport);
    main.addEventListener("focusout", scheduleSync);
    visual?.addEventListener("resize", scheduleSync);
    visual?.addEventListener("scroll", scheduleSync);
    window.addEventListener("resize", scheduleSync);
    window.addEventListener("pageshow", scheduleSync);
    return () => {
      observer.disconnect();
      clearTimeout(settleTimer);
      cancelAnimationFrame(frame);
      main.removeEventListener("focusin", syncViewport);
      main.removeEventListener("focusout", scheduleSync);
      visual?.removeEventListener("resize", scheduleSync);
      visual?.removeEventListener("scroll", scheduleSync);
      window.removeEventListener("resize", scheduleSync);
      window.removeEventListener("pageshow", scheduleSync);
    };
  }, []);
  const g = useGame(),
    r = g.room,
    id = g.ticket?.id ?? "";
  return (
    <main ref={screen} className={!r ? "home" : r.phase}>
      {g.error && !(r && canGuess(r, id)) && (
        <p className="notice" role="status">
          {g.error}
        </p>
      )}
      {!r ? (
        <Entry code={g.urlCode} busy={g.busy} />
      ) : r.phase === "lobby" ? (
        <Lobby room={r} id={id} online={g.online} />
      ) : r.mode === "guess" ? (
        <GuessGame key={r.round} error={g.error} room={r} id={id} online={g.online} live={g.live} secret={g.secret} hand={g.hand} />
      ) : r.phase === "results" ? (
        <Results room={r} id={id} films={g.films} />
      ) : (
        <Board key={r.round} room={r} online={g.online} />
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
