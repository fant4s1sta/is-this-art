import { useEffect, useState } from "react";
import { command, now, type Room, type Player } from "./session";
import type { Mark } from "./paint";
import { Art, Thumb, useReference } from "./canvas";
import { Face, Icon, Nav, Sheet } from "./ui";

type Films = Record<string, Mark[]>;
const empty: Mark[] = [];
const points = (p: Player) => (p.score / 10).toFixed(1);

export function Ranking({ room, id, films }: { room: Room; id: string; films?: Films }) {
  const order = [...room.players].sort((a, b) => b.score - a.score);
  const position = (p: Player) => 1 + order.findIndex((q) => q.score === p.score);
  const total = (p: Player) => (films ? points(p) : p.score);
  const self = order.find((p) => p.id === id)!;
  return (
    <>
      <Nav
        title={films ? "本轮排名" : "最终排名"}
        label="最终排名"
        back={() => command("leave")}
        backLabel="回到首页"
      />
      <section className="podium">
        {order.slice(0, 3).map((p, i) => (
          <div key={p.id} className={"step step" + i}>
            {position(p) === 1 && <Icon name="crown" />}
            <Face pic={p.avatar} />
            <b>{p.id === id ? "我" : p.name}</b>
            <div>{position(p)}</div>
          </div>
        ))}
      </section>
      <section className="box standings" data-dense={order.length > 8}>
        <div id="personal">
          <span>
            {films ? "第 " + room.round + " 轮" : "两轮完成"} · 我的排名 {position(self)}
          </span>
          <b>{total(self)} 分</b>
        </div>
        <div id="ranklist">
          {order.map((p) => (
            <div className={"rank-row " + (p.id === id ? "me" : "")} key={p.id}>
              <span className="place">{position(p)}</span>
              <Face pic={p.avatar} />
              <b>{p.name}</b>
              {films && <Thumb marks={films[p.id] ?? empty} time={60000} />}
              <strong>{total(p)}</strong>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

export function Results({ room, id, films }: { room: Room; id: string; films: Films }) {
  const art = useReference(room.art);
  const elapsed = () => Math.max(0, now() - room.start - 60000);
  const [time, setTime] = useState(elapsed);
  const [gallery, setGallery] = useState(false);
  const [selected, setSelected] = useState<Player>();
  const [favorites, setFavorites] = useState<string[]>([]);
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
  const remaining = room.players.filter((p) => !p.departed);
  const count = remaining.filter((p) => p.ready).length;
  const ready = room.players.find((p) => p.id === id)?.ready;
  const original = (
    <div className="sample box">
      <b className="tape">原画</b>
      <Art art={art} />
    </div>
  );
  if (!rank)
    return (
      <>
        <Nav title="作品回放" room={room} />
        {original}
        <figure className="film box">
          <Thumb marks={films[artist.id] ?? empty} time={Math.min(60000, within * 12)} />
          <figcaption>
            <Face pic={artist.avatar} />
            {artist.name} 的作品
          </figcaption>
        </figure>
        <section className="jury box">
          <b>
            {slot + 1} / {room.players.length}
          </b>
          {reveal ? (
            <strong>
              <Icon name="cup" />
              {points(artist)} 分
            </strong>
          ) : (
            <span>正在回放…</span>
          )}
          <div className="bar">
            <i style={{ width: Math.min(100, within / 50) + "%" }} />
          </div>
        </section>
      </>
    );
  if (gallery)
    return (
      <>
        <Nav title="作品对比" back={() => setGallery(false)} />
        {original}
        <div
          className="gallery"
          data-compact={room.players.length > 4}
          data-dense={room.players.length > 9}
        >
          {room.players.map((p) => (
            <figure key={p.id} className="box">
              <button
                aria-label={"放大作品 " + p.name}
                className="enlarge"
                onClick={() => setSelected(p)}
              >
                <Thumb marks={films[p.id] ?? empty} time={60000} />
              </button>
              <figcaption>
                <Face pic={p.avatar} />
                <b>{p.name}</b>
                <button
                  aria-label={"本局收藏 " + p.name}
                  aria-pressed={favorites.includes(p.id)}
                  onClick={() =>
                    setFavorites(
                      favorites.includes(p.id)
                        ? favorites.filter((f) => f !== p.id)
                        : [...favorites, p.id],
                    )
                  }
                >
                  <Icon name="heart" />
                </button>
              </figcaption>
            </figure>
          ))}
        </div>
        {selected && (
          <Sheet title={selected.name + " 的作品"} close={() => setSelected(undefined)}>
            <Art art={art} />
            <Thumb marks={films[selected.id] ?? empty} time={60000} />
            <h2>{points(selected)} 分</h2>
            <button className="action" onClick={() => setSelected(undefined)}>
              返回对比
            </button>
          </Sheet>
        )}
        <button className="action" onClick={() => setGallery(false)}>
          <Icon name="cup" />
          查看排名
        </button>
      </>
    );
  return (
    <>
      <Ranking room={room} id={id} films={films} />
      <footer>
        <button className="secondary" onClick={() => setGallery(true)}>
          看作品
        </button>
        <button className="action" disabled={ready} onClick={() => command("ready", room.round)}>
          {ready ? "已准备，等待其他玩家" : "再画一局"}（{count}/{remaining.length}）
        </button>
      </footer>
    </>
  );
}
