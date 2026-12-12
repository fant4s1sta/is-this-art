import { useState, useEffect } from "react";
import { animals, Face, Icon, Nav, Rules, Sheet } from "./ui";
import { command, enter, type Room } from "./session";

const names = [
  "橘子汽水",
  "蜜桃乌龙",
  "阿呱",
  "布丁",
  "豆包",
  "芝麻汤圆",
  "可可",
  "蛋黄酥",
  "粉团子",
  "小虎牙",
];
const profileKey = "party.profile";
type Profile = { name: string; avatar: number };
function profile(): Profile {
  try {
    const p = JSON.parse(localStorage.getItem(profileKey) || "null");
    if (typeof p?.name === "string" && p.name.trim() && Number.isInteger(p.avatar) && animals[p.avatar])
      return p;
  } catch {}
  const avatar = Math.floor(Math.random() * animals.length);
  return { name: names[avatar], avatar };
}

function ProfileEditor({
  me,
  save,
  close,
}: {
  me: Profile;
  save: (p: Profile) => void;
  close: () => void;
}) {
  const [name, setName] = useState(me.name),
    [avatar, setAvatar] = useState(me.avatar);
  const count = Array.from(name.trim()).length;
  const valid = count > 0 && count <= 12;
  return (
    <Sheet title="我的资料" close={close}>
      <div className="portrait">
        <Face pic={avatar} />
      </div>
      <form
        className="editor"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save({ name: name.trim(), avatar });
        }}
      >
        <div className="field">
          <input
            aria-label="昵称"
            placeholder="输入昵称"
            autoComplete="off"
            enterKeyHint="done"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => e.target.select()}
          />
          <small className={valid ? "" : "danger"}>{count}/12</small>
          <button
            type="button"
            className="dice"
            aria-label="随机昵称"
            onClick={() => {
              const choices = names.filter((n) => n !== name);
              setName(choices[Math.floor(Math.random() * choices.length)]);
            }}
          >
            <Icon name="dice" />
          </button>
        </div>
        <h3>选择头像</h3>
        <div className="avatars">
          {animals.map((animal, i) => (
            <button
              key={i}
              type="button"
              aria-label={animal}
              aria-pressed={i === avatar}
              onClick={() => setAvatar(i)}
            >
              <Face pic={i} />
              {i === avatar && (
                <i>
                  <Icon name="check" />
                </i>
              )}
            </button>
          ))}
        </div>
        <button className="action" disabled={!valid}>
          <Icon name="check" />
          保存资料
        </button>
      </form>
    </Sheet>
  );
}

function GameCard({ guess, selected, pick }: { guess: boolean; selected?: boolean; pick?: () => void }) {
  const title = guess ? "你画我猜" : "临摹大赛";
  const content = (
    <>
      <span className="thumb">
        <img alt="" src={`/party/${guess ? "guess" : "copy"}.webp`} />
      </span>
      <span className="desc">
        <b>{title}</b>
        <small>
          <Icon name="clock" />
          60 秒 · {guess ? "2–8 人" : "1–16 人"}
        </small>
      </span>
      {pick && <span className="tick">{selected && <Icon name="check" />}</span>}
    </>
  );
  const style = "game-card " + (guess ? "violet" : "mint");
  return pick ? (
    <button className={style} aria-label={title} aria-pressed={selected} onClick={pick}>
      {content}
    </button>
  ) : (
    <div className={style}>{content}</div>
  );
}

function Join({
  initial,
  me,
  busy,
  edit,
  close,
}: {
  initial: string;
  me: Profile;
  busy: boolean;
  edit: () => void;
  close: () => void;
}) {
  const [code, setCode] = useState(initial.replace(/[^0-9A-F]/g, "").slice(0, 6));
  const [letters, setLetters] = useState(false);
  let recent = "";
  try {
    recent = localStorage.getItem("party.recent") || "";
  } catch {}
  const valid = /^[0-9A-F]{6}$/.test(code);
  const keys = letters
    ? ["A", "B", "C", "D", "E", "F", "清空", "数字", "退格"]
    : ["1", "2", "3", "4", "5", "6", "7", "8", "9", "清空", "0", "退格"];
  return (
    <Sheet title="加入房间" close={close}>
      <form
        className="join"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) enter(me.name, code, "copy", me.avatar);
        }}
      >
        <button type="button" className="identity" aria-label="编辑昵称和头像" onClick={edit}>
          <Face pic={me.avatar} />
          {me.name}
          <Icon name="pen" />
        </button>
        <label className="digits">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className={i === code.length ? "active" : ""}>
              {code[i]}
            </span>
          ))}
          <input
            aria-label="房间号"
            inputMode="none"
            autoComplete="off"
            value={code}
            onChange={(e) =>
              setCode(
                e.target.value
                  .toUpperCase()
                  .replace(/[^0-9A-F]/g, "")
                  .slice(0, 6),
              )
            }
          />
        </label>
        <div className="recent">
          <button type="button" onClick={() => setLetters(!letters)}>
            {letters ? "数字键盘" : "字母键盘"}
          </button>
          {recent && (
            <button type="button" onClick={() => setCode(recent)}>
              最近房间 · {recent} <Icon name="next" />
            </button>
          )}
        </div>
        <div className="keypad">
          {keys.map((k) => (
            <button
              key={k}
              aria-label={k}
              type="button"
              onClick={() => {
                if (k === "数字") setLetters(false);
                else
                  setCode(k === "清空" ? "" : k === "退格" ? code.slice(0, -1) : (code + k).slice(0, 6));
              }}
            >
              {k === "退格" ? <Icon name="del" /> : k}
            </button>
          ))}
        </div>
        <button disabled={busy || !valid} className="action">
          <Icon name="door" />
          {busy ? "连接中…" : "确认加入"}
        </button>
      </form>
    </Sheet>
  );
}

export function Entry({ code, busy }: { code?: string; busy: boolean }) {
  const [me, setMe] = useState(profile);
  useEffect(() => {
    try {
      localStorage.setItem(profileKey, JSON.stringify(me));
    } catch {}
  }, [me]);
  const [guess, setGuess] = useState(true);
  const [joining, setJoining] = useState(Boolean(code));
  const [editing, setEditing] = useState(false);
  const [help, setHelp] = useState(false);
  return (
    <>
      <nav>
        <button className="identity" aria-label="编辑昵称和头像" onClick={() => setEditing(true)}>
          <Face pic={me.avatar} />
          {me.name}
          <Icon name="pen" />
        </button>
        <button className="circle" aria-label="怎么玩" onClick={() => setHelp(true)}>
          <Icon name="help" />
        </button>
      </nav>
      <h1 className="hero">
        <img src="/party/hero.svg" alt="涂鸦派对" />
      </h1>
      <h2 className="divider">选择游戏</h2>
      <div className="choices">
        {[true, false].map((g) => (
          <GameCard key={String(g)} guess={g} selected={g === guess} pick={() => setGuess(g)} />
        ))}
      </div>
      <div className="actions">
        <button
          className="action"
          disabled={busy}
          onClick={() => enter(me.name, undefined, guess ? "guess" : "copy", me.avatar)}
        >
          <Icon name="add" />
          {busy ? "连接中…" : "创建房间"}
        </button>
        <button className="secondary" disabled={busy} onClick={() => setJoining(true)}>
          <Icon name="door" />
          加入房间
        </button>
      </div>
      {help && <Rules close={() => setHelp(false)} />}
      {joining && (
        <Join
          initial={code || ""}
          me={me}
          busy={busy}
          edit={() => setEditing(true)}
          close={() => setJoining(false)}
        />
      )}
      {editing && (
        <ProfileEditor
          me={me}
          close={() => setEditing(false)}
          save={(p) => {
            setMe(p);
            setEditing(false);
          }}
        />
      )}
    </>
  );
}

export function Lobby({ room, id, online }: { room: Room; id: string; online: boolean }) {
  const [hint, setHint] = useState(""),
    [confirm, setConfirm] = useState(false);
  const host = room.players[0].id === id,
    guess = room.mode === "guess";
  const count = room.players.length,
    limit = guess ? 8 : 16;
  async function invite() {
    try {
      await navigator.clipboard.writeText(location.href);
      setHint("邀请链接已复制，发给好友一起玩吧");
    } catch {
      setHint("请把房间号 " + room.code + " 发给好友");
    }
  }
  return (
    <>
      <Nav
        title="派对房间"
        backLabel={host ? "离开并解散房间" : "离开房间"}
        back={() => (host ? setConfirm(true) : command("leave"))}
      />
      <GameCard guess={guess} />
      <section className="ticket box">
        房间号
        <button aria-label="复制邀请链接" onClick={invite}>
          <strong>{room.code}</strong>
          <Icon name="copy" />
        </button>
        <small role="status">{hint || "复制邀请链接，或分享房间号给好友"}</small>
      </section>
      <section className="slots box">
        <h3>
          房间成员　
          <span>
            {count} / {limit} 人
          </span>
          <small>联网对战</small>
        </h3>
        <ol className="roster" data-size={count < 4 ? "small" : count < 9 ? "medium" : "large"}>
          {room.players.map((p, i) => (
            <li key={p.id} className={p.online ? "" : "offline"}>
              <div>
                <Face pic={p.avatar} />
                {i === 0 && <small>房主</small>}
              </div>
              <span>{p.name}</span>
              {p.id === id ? "（我）" : !p.online ? "（离线）" : ""}
            </li>
          ))}
          {count < limit && (
            <li>
              <button className="invite" onClick={invite}>
                <i>
                  <Icon name="plus" />
                </i>
                邀请好友
              </button>
            </li>
          )}
        </ol>
      </section>
      {host ? (
        <button
          className="action"
          disabled={!online || (guess && count < 2)}
          onClick={() => command("start")}
        >
          <Icon name="next" />
          {guess && count < 2 ? "等待好友加入" : "开始游戏"}
        </button>
      ) : (
        <div className="secondary">等待房主开始作画…</div>
      )}
      {confirm && (
        <Sheet title="解散房间？" close={() => setConfirm(false)}>
          <p>所有画友都会回到首页。</p>
          <button className="action" onClick={() => command("leave")}>
            确认解散
          </button>
          <button className="secondary" onClick={() => setConfirm(false)}>
            留在房间
          </button>
        </Sheet>
      )}
    </>
  );
}
