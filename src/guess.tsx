import { useEffect, useRef, useState } from "react";
import { command, now, type Room, type Attempt, type Reveal, type CardHand } from "./session";
import { W, type Mark } from "./paint";
import { Board } from "./board";
import { Thumb } from "./canvas";
import { Face, Icon, Logo, Nav, Sheet } from "./ui";
import { GuessScores, TurnHeader, Messages } from "./turn";
import { Ranking } from "./results";

function award(place: number) {
  return place === 0 ? 5 : place === 1 ? 3 : 1;
}

function Review({ room, reveal, close }: { room: Room; reveal: Reveal; close: () => void }) {
  const picture = useRef<HTMLDivElement>(null);
  function save() {
    const a = document.createElement("a");
    a.href = picture.current!.querySelector("canvas")!.toDataURL();
    a.download = "涂鸦派对-" + reveal.answer + ".png";
    a.click();
  }
  return (
    <Sheet
      title={"第 " + reveal.round + " 题 · " + (reveal.winners.length ? "猜对啦！" : "答案揭晓")}
      close={close}
    >
      <div className="review" ref={picture}>
        <Thumb marks={reveal.marks} height={W} time={60000} />
      </div>
      <h3>
        正确答案　<mark>{reveal.answer}</mark>
      </h3>
      <div className="members">
        {[reveal.drawer, ...reveal.winners].map((pid, i) => {
          const p = room.players.find((p) => p.id === pid);
          return (
            <div key={pid}>
              <Face pic={p?.avatar} />
              <span>{p?.name}</span>
              <small>
                {i ? "猜中" : "画家"} +{i ? award(i - 1) : reveal.winners.length}
              </small>
            </div>
          );
        })}
      </div>
      <footer>
        <button className="secondary" aria-label="保存作品" onClick={save}>
          <Icon name="save" />
        </button>
        <button className="action" onClick={close}>
          返回比赛
          <Icon name="next" />
        </button>
      </footer>
    </Sheet>
  );
}

function GuessForm({ room, enabled, error }: { room: Room; enabled: boolean; error: string }) {
  const [text, setText] = useState("");
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const valid = enabled && Array.from(text.trim()).length === room.answerLength;
  return (
    <form
      className="guess-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || composing.current) return;
        command("guess", room.round, text.trim());
        setText("");
        input.current?.focus({ preventScroll: true });
      }}
    >
      <label className="box">
        <input
          ref={input}
          autoComplete="off"
          aria-label="猜猜画的是什么"
          placeholder="猜猜画的是什么…"
          enterKeyHint="send"
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={() => (composing.current = false)}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {text ? (
          <small>
            {Array.from(text.trim()).length}/{room.answerLength}
          </small>
        ) : (
          <Icon name="smile" />
        )}
      </label>
      <button
        className="action"
        aria-label="提交猜测"
        disabled={!valid}
        onMouseDown={(e) => e.preventDefault()}
      >
        <Icon name="plane" />
      </button>
      {!text && error === "还没猜中，再试一次" && <small role="status">{error}</small>}
    </form>
  );
}

export function GuessGame({
  room,
  id,
  online,
  live,
  secret,
  hand,
  error,
  attempts,
  reveal,
}: {
  room: Room;
  id: string;
  online: boolean;
  live: Mark[];
  secret: string;
  hand?: CardHand;
  error: string;
  attempts: Attempt[];
  reveal?: Reveal;
}) {
  const [clock, setClock] = useState(now);
  const [review, setReview] = useState(false),
    [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!room.deadline) return;
    setClock(now());
    const timer = window.setInterval(() => setClock(now()), 200);
    return () => clearInterval(timer);
  }, [room.deadline]);
  const drawer = room.players.find((p) => p.id === room.drawer);
  const drawing = room.drawer === id;
  const place = (room.winners ?? []).indexOf(id);
  const seconds = Math.max(0, Math.ceil(((room.deadline ?? 0) - clock) / 1000));
  const previous = reveal && (
    <button className="secondary" onClick={() => setReview(true)}>
      <Icon name="grid" />
      查看上题
    </button>
  );
  const panel = review && reveal && (
    <Review room={room} reveal={reveal} close={() => setReview(false)} />
  );
  if (room.phase === "over")
    return (
      <>
        <Ranking room={room} id={id} />
        <footer>
          {previous}
          <button className="action" disabled={!online} onClick={() => command("leave")}>
            <Icon name="home" />
            回到首页
          </button>
        </footer>
        {panel}
      </>
    );
  if (room.phase === "draw" && drawing)
    return <Board room={room} id={id} online={online} secret={secret} attempts={attempts} />;
  const top = (
    <>
      <Nav title="你画我猜" room={room} />
      <GuessScores room={room} id={id} />
    </>
  );
  if (room.phase === "prompt")
    return (
      <>
        {top}
        <section className="prompt-card box">
          <b className="tape">
            第 {room.round} / {room.players.length * 2} 题
          </b>
          {drawing ? (
            <>
              <h2>轮到你画啦！</h2>
              <p>选一张词卡，开始作画</p>
              {hand && (
                <div className="word-cards" role="group" aria-label="本回合词卡">
                  {hand.words.map((word) => (
                    <button
                      key={word}
                      disabled={!online}
                      onClick={() => command("answer", room.round, word)}
                    >
                      {word}
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <img className="mascot" src="/party/guess.webp" alt="" />
              <h2>等待画家选词…</h2>
              <p>{drawer?.name} 作画</p>
            </>
          )}
        </section>
        <footer>
          {previous}
          {drawing && hand && (
            <button
              className="action refresh"
              disabled={!online || !hand.refreshesLeft}
              onClick={() => command("refreshCards", room.round, hand.words[0])}
            >
              <Icon name="switch" />
              刷新词卡（剩余 {hand.refreshesLeft} 次）
            </button>
          )}
        </footer>
        {panel}
      </>
    );
  return (
    <>
      {top}
      <section className={"paper guess-canvas box" + (focus ? " focused" : "")}>
        <TurnHeader
          room={room}
          seconds={seconds}
          secret={drawing ? secret : undefined}
          focus={focus}
          toggle={() => setFocus(!focus)}
        />
        <Thumb marks={live} time={60000} height={W} />
      </section>
      {place >= 0 ? (
        <section className="success box" role="status">
          <Logo text="猜对啦！" />
          <p>
            你第 {place + 1} 个猜中，获得 {award(place)} 分。
          </p>
        </section>
      ) : (
        <Messages room={room} attempts={attempts} />
      )}
      {room.phase === "guess" && <small className="last">最后抢答</small>}
      {drawing ? (
        <div className="secondary">画布已锁定，等待猜题结束。</div>
      ) : (
        place < 0 && <GuessForm room={room} enabled={online && seconds > 0} error={error} />
      )}
    </>
  );
}
