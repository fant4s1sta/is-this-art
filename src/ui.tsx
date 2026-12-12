import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Room } from "./session";

export const animals = ["橘猫", "小兔", "青蛙", "企鹅", "小狗", "熊猫", "小熊", "小鸡", "小猪", "小虎"];
export function Face({ pic = 0 }: { pic?: number }) {
  return (
    <img
      className="player-avatar"
      src={`/party/animal-${pic}.svg`}
      alt={animals[pic]}
      draggable={false}
    />
  );
}

export function Icon({ name }: { name: string }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <use href={`/party/icons.svg#${name}`} />
    </svg>
  );
}

export function Logo({ text }: { text: string }) {
  const letters = (colored: boolean) =>
    Array.from(text, (l, i) => {
      const x = 47 + i * 42;
      const paint = i % 2 ? "#fff" : "#ffde43";
      return (
        <text
          key={i}
          x={x}
          y={[54, 51, 55, 52][i]}
          transform={`rotate(${[-8, 5, -4, 9][i]} ${x} 34)`}
          fill={colored ? paint : undefined}
          stroke={colored ? paint : undefined}
        >
          {l}
        </text>
      );
    });
  return (
    <svg
      className="logo"
      viewBox="0 0 220 68"
      aria-hidden="true"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g
        textAnchor="middle"
        fontSize="43"
        fontWeight="800"
        stroke="currentColor"
        strokeWidth="9"
        fill="currentColor"
      >
        <g transform="translate(0 3)">{letters(false)}</g>
        {letters(false)}
        <g strokeWidth=".5">{letters(true)}</g>
      </g>
      <g stroke="currentColor" strokeWidth="2.5">
        <path fill="#ffdf48" d="M16 3Q16 13 26 15Q16 17 15 27Q13 17 4 16Q14 13 16 3Z" />
        <path d="M10 35l8 3M20 47l-7 2" strokeWidth="3.6" />
        <path fill="white" d="M209 32q0 8 8 10-8 1-9 10-2-8-9-10 8-2 10-10Z" />
        <path d="M194 14l3-8m5 15 8-6" strokeWidth="4" />
      </g>
    </svg>
  );
}

export function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    const sheet = panel.current!;
    sheet.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      className="veil"
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <section
        ref={panel}
        className="sheet box"
        role="dialog"
        aria-label={title}
        aria-modal="true"
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") close();
          if (event.key !== "Tab") return;
          const nodes = panel.current!.querySelectorAll<HTMLElement>(
            "button:enabled,input:enabled,select:enabled",
          );
          const first = nodes[0],
            last = nodes[nodes.length - 1];
          if (event.shiftKey && (event.target === first || event.target === panel.current)) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && event.target === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <button className="close" aria-label="关闭" onClick={close}>
          <Icon name="close" />
        </button>
        <h2>{title}</h2>
        {children}
      </section>
    </div>
  );
}

export function Rules({ close }: { close: () => void }) {
  return (
    <Sheet title="怎么玩" close={close}>
      <h3>你画我猜 · 2–8 人</h3>
      <p>
        每人轮流当两次画家。四张词卡选一张，每次可刷新三组。作画 60 秒，交画后还有最多 30
        秒抢答。猜错的答案会出现在房间里。
      </p>
      <p>
        前两名猜中分别得 5 分、3 分，之后每人得 1 分。每有一人猜中，画家得 1 分。全员猜中立即进入下一题。
      </p>
      <h3>临摹大赛 · 1–16 人</h3>
      <p>
        60
        秒内临摹同一幅原画，可放大、取色和叠图。时间到自动交卷，按位置和颜色的相似度评分。看完回放，全员准备后继续下一局。
      </p>
      <button className="action" onClick={close}>
        知道了
      </button>
    </Sheet>
  );
}

export function Nav({
  title,
  back,
  label = title,
  room,
  backLabel = "返回",
}: {
  title: string;
  back?: () => void;
  label?: string;
  room?: Room;
  backLabel?: string;
}) {
  const [panel, setPanel] = useState<"rules" | "room">();
  const close = () => setPanel(undefined);
  return (
    <>
      <nav>
        <button className="circle" aria-label={backLabel} onClick={back ?? (() => setPanel("room"))}>
          <Icon name="back" />
        </button>
        <h1 aria-label={label}>
          <Logo text={title} />
        </h1>
        <button className="circle" aria-label="怎么玩" onClick={() => setPanel("rules")}>
          <Icon name="help" />
        </button>
      </nav>
      {panel === "rules" && <Rules close={close} />}
      {panel === "room" && room && (
        <Sheet title="派对房间" close={close}>
          <h3>房间号　{room.code}</h3>
          <p>比赛中可刷新重连，结算后可以离开房间。</p>
          <div className="members">
            {room.players.map((p) => (
              <div key={p.id}>
                <Face pic={p.avatar} />
                {p.name}
                {!p.online && " · 离线"}
              </div>
            ))}
          </div>
          <button className="action" onClick={close}>
            继续游戏
          </button>
        </Sheet>
      )}
    </>
  );
}
