import { useEffect, useState } from "react";
import type { Mark } from "./paint";
export type Player = {
  id: string;
  name: string;
  avatar?: number;
  submitted?: boolean;
  online: boolean;
  departed?: boolean;
  ready?: boolean;
  score: number;
};
export type Room = {
  mode?: string;
  drawer?: string;
  answerLength?: number;
  deadline?: number;
  winners?: string[];
  code: string;
  round: number;
  phase: string;
  start: number;
  players: Player[];
  art: string;
};
type Batch = { seq: number; marks: Mark[] };
type Ticket = {
  code: string;
  token: string;
  id: string;
  round: number;
  pending: Batch[];
};
const key = "is-this-art.room.v1";
function load(): Ticket | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}
let ticket = load(),
  ws: WebSocket | null = null,
  timer = 0,
  retry = 0,
  flushTimer = 0;
let urlCode = new URLSearchParams(location.search).get("room")?.toUpperCase();
if (urlCode && ticket?.code !== urlCode) ticket = null;
let room: Room | null = null,
  online = false,
  error = "",
  busy = false,
  offset = 0;
let films: Record<string, Mark[]> = {},
  mine: Mark[] = [],
  unsent: Mark[] = [],
  ack = 0,
  sent = 0;
let live: Mark[] = [],
  secret = "";
export type CardHand = { round: number; words: string[]; refreshesLeft: number };
export type Reveal = { round: number; drawer: string; winners: string[]; answer: string; marks: Mark[] };
export type Attempt = { id: string; text: string };
let attempts: Attempt[] = [],
  reveal: Reveal | undefined;
let hand: CardHand | undefined;
const listeners = new Set<() => void>();
function notify() {
  for (const listener of listeners) listener();
}
function save() {
  try {
    if (ticket) sessionStorage.setItem(key, JSON.stringify(ticket));
    else sessionStorage.removeItem(key);
  } catch {
    error = "浏览器空间不足，刷新前请等待同步";
    notify();
  }
}
function send(msg: unknown) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function pump() {
  if (!ticket || !online || room?.phase !== "draw" || ws?.readyState !== WebSocket.OPEN) return;
  for (const batch of ticket.pending) {
    if (batch.seq <= sent) continue;
    if (ws.bufferedAmount > 65536) {
      window.setTimeout(pump, 80);
      return;
    }
    send({ type: "ink", round: ticket.round, ...batch });
    sent = batch.seq;
  }
}
export function flush() {
  clearTimeout(flushTimer);
  flushTimer = 0;
  if (!ticket || !unsent.length) return;
  const seq = ticket.pending.at(-1)?.seq ?? ack;
  ticket.pending.push({ seq: seq + 1, marks: unsent });
  unsent = [];
  save();
  pump();
}
export function add(m: Mark) {
  mine.push(m);
  unsent.push(m);
  if (unsent.length >= 96) flush();
  else if (!flushTimer) flushTimer = window.setTimeout(flush, 60);
}
export function enter(name: string, code?: string, mode = "copy", avatar = 0) {
  if (busy || online) return;
  clearTimeout(timer);
  busy = true;
  error = "";
  notify();
  const socket = new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws",
  );
  ws = socket;
  socket.onopen = () =>
    send(
      ticket
        ? { type: "join", room: ticket.code, token: ticket.token }
        : code
          ? { type: "join", room: code, name, avatar }
          : { type: "create", mode, name, avatar },
    );
  socket.onmessage = (e) => {
    const m = JSON.parse(e.data);
    switch (m.type) {
      case "welcome": {
        hand = undefined;
        try {
          localStorage.setItem("party.recent", m.code);
        } catch {}
        const prior = ticket;
        ticket = {
          code: m.code,
          token: m.token,
          id: m.id,
          round: m.round,
          pending: prior && prior.round === m.round ? prior.pending.filter((b) => b.seq > m.seq) : [],
        };
        mine = [...(m.marks ?? []), ...ticket.pending.flatMap((b) => b.marks), ...unsent];
        ack = sent = m.seq;
        online = true;
        busy = false;
        retry = 0;
        error = "";
        save();
        history.replaceState(null, "", "?room=" + m.code);
        break;
      }
      case "state": {
        if (room?.round !== m.room.round) {
          attempts = [];
          if (reveal && reveal.round !== m.room.round - 1) reveal = undefined;
        }
        room = m.room as Room;
        if (room.phase === "prompt") {
          live = [];
          secret = "";
        }
        if (room.mode === "guess") error = "";
        offset = m.now - Date.now();
        if (ticket && ticket.round !== room.round) {
          ticket.round = room.round;
          ticket.pending = [];
          ack = sent = 0;
          mine = [];
          unsent = [];
          films = {};
          error = "";
          save();
        }
        if (room.phase === "draw") pump();
        else if (room.phase === "results" && ticket) {
          ticket.pending = [];
          unsent = [];
          save();
        }
        break;
      }
      case "ack":
        if (ticket && ticket.round === m.round) {
          ack = m.seq;
          ticket.pending = ticket.pending.filter((b) => b.seq > ack);
          save();
          pump();
        }
        return;
      case "attempt":
        if (room?.round === m.round) attempts = [...attempts.slice(-2), { id: m.id, text: m.text }];
        break;
      case "reveal":
        reveal = { ...m, winners: m.winners ?? [], marks: m.marks ?? [] };
        break;
      case "canvas":
        live = m.marks ?? [];
        break;
      case "strokes":
        live.push(...m.marks);
        break;
      case "cards":
        hand = { round: m.round, words: m.words, refreshesLeft: m.refreshesLeft };
        break;
      case "secret":
        secret = m.text;
        break;
      case "films":
        films = Object.fromEntries(Object.entries(m.lines).map(([k, v]) => [k, v ?? []])) as Record<
          string,
          Mark[]
        >;
        break;
      case "left":
        urlCode = undefined;
        reveal = undefined;
        attempts = [];
        live = [];
        secret = "";
        films = {};
        error = m.message || "";
        ticket = null;
        save();
        room = null;
        online = false;
        busy = false;
        history.replaceState(null, "", location.pathname);
        socket.close();
        break;
      case "error":
        error = m.message;
        if (!online) {
          ticket = null;
          save();
          room = null;
          busy = false;
          socket.close();
        }
        break;
    }
    notify();
  };
  socket.onclose = () => {
    if (ws !== socket) return;
    flush();
    online = false;
    busy = false;
    if (ticket) {
      error = "连接中断，正在重连…";
      timer = window.setTimeout(() => enter("", ticket?.code), Math.min(5000, 450 * 2 ** retry++));
    }
    notify();
  };
  socket.onerror = () => {
    error = "暂时无法连接房间服务";
    notify();
  };
}
export function now() {
  return Date.now() + offset;
}
export function command(type: string, round?: number, text?: string) {
  if (type === "seal" || type === "submit") flush();
  send({ type, round, text, seq: ticket?.pending.at(-1)?.seq ?? ack });
}
export const myMarks = () => mine;
export function useGame() {
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh((v) => v + 1);
    listeners.add(update);
    if (ticket && !online && !busy) enter("");
    window.addEventListener("pagehide", flush);
    return () => {
      listeners.delete(update);
      window.removeEventListener("pagehide", flush);
    };
  }, []);
  return {
    ticket,
    room,
    online,
    error,
    busy,
    films,
    urlCode,
    attempts,
    reveal,
    live,
    secret,
    hand:
      room && room.phase === "prompt" && ticket?.id === room.drawer && hand?.round === room.round
        ? hand
        : undefined,
  };
}
