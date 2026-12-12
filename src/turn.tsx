import type { Room, Attempt } from "./session";
import { Face, Icon } from "./ui";

export function GuessScores({ room, id }: { room: Room; id: string }) {
  return (
    <ol aria-label="玩家积分" className="guess-scores" data-compact={room.players.length > 5}>
      {room.players.map((p) => {
        const drawing = p.id === room.drawer,
          won = room.winners?.includes(p.id);
        return (
          <li key={p.id} className={p.online ? "" : "offline"} title={p.name}>
            <div className={drawing ? "drawing" : ""}>
              <Face pic={p.avatar} />
              {(drawing || won) && (
                <i aria-label={drawing ? "画家" : "猜中"}>
                  <Icon name={drawing ? "pen" : "check"} />
                </i>
              )}
            </div>
            <span>
              <b>{id === p.id ? "我" : Array.from(p.name).slice(0, 3).join("")}</b>
              <strong>
                <Icon name="star" />
                {p.score}
              </strong>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function TurnHeader({
  room,
  seconds,
  secret,
  focus,
  toggle,
}: {
  room: Room;
  seconds: number;
  secret?: string;
  focus: boolean;
  toggle: () => void;
}) {
  return (
    <div className="turn-header">
      <strong className={seconds <= 10 ? "danger" : ""}>
        <Icon name="clock" />
        {seconds}s
      </strong>
      <span>
        {secret !== undefined ? "题目" : "提示"} <mark>{secret ?? room.answerLength + " 个字"}</mark>
      </span>
      <button aria-label={focus ? "退出专注模式" : "专注模式"} onClick={toggle}>
        第 {room.round}/{room.players.length * 2} 题<Icon name={focus ? "shrink" : "expand"} />
      </button>
    </div>
  );
}

export function Messages({ room, attempts }: { room: Room; attempts: Attempt[] }) {
  const drawer = room.players.find((p) => p.id === room.drawer);
  return (
    <div className="messages" aria-live="polite">
      {attempts.length === 0 && (
        <div>
          <Face pic={drawer?.avatar} />
          <span>
            {drawer?.name} {room.phase === "guess" ? "画好了，快抢答！" : "正在作画…"}
          </span>
        </div>
      )}
      {attempts.map((a, i) => {
        const p = room.players.find((p) => p.id === a.id);
        return (
          <div key={i}>
            <Face pic={p?.avatar} />
            <span>
              <small>{p?.name}</small>
              {a.text}
            </span>
          </div>
        );
      })}
    </div>
  );
}
