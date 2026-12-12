import { useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { useGame } from "./session";
import { Entry, Lobby } from "./lobby";
import { Board } from "./board";
import { GuessGame } from "./guess";
import { Results } from "./results";
import "./style.css";
function App() {
  const screen = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const main = screen.current!;
    const viewport = main.parentElement!;
    const visual = window.visualViewport;
    // Overlay the keyboard even in WebViews that shrink the layout viewport.
    // A width change (rotation or split view) starts a new layout.
    let frame = 0,
      settleTimer = 0,
      layoutWidth = 0,
      layoutHeight = 0;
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
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          syncViewport();
        });
    }
    syncViewport();
    // Measure the safe area and the untransformed page independently. Extra
    // height becomes layout space on tall phones. Short screens fit by height.
    const designWidth = 402;
    main.style.setProperty("--design-width", designWidth + "px");
    function fit() {
      const style = getComputedStyle(viewport);
      const width =
        parseFloat(style.width) - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const height =
        parseFloat(style.height) - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      if (width <= 0 || height <= 0) return;
      main.style.setProperty("--design-height", (height * designWidth) / width + "px");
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
    <main
      ref={screen}
      className={
        !r
          ? "home"
          : r.phase === "lobby"
            ? "lobby"
            : r.phase + (r.mode === "guess" ? " violet-game" : " mint-game")
      }
    >
      {g.error && g.error !== "还没猜中，再试一次" && (
        <p className="notice" role="status">
          {g.error}
        </p>
      )}
      {!r ? (
        <Entry code={g.urlCode} busy={g.busy} />
      ) : r.phase === "lobby" ? (
        <Lobby room={r} id={id} online={g.online} />
      ) : r.mode === "guess" ? (
        <GuessGame
          key={r.round}
          attempts={g.attempts}
          reveal={g.reveal}
          error={g.error}
          room={r}
          id={id}
          online={g.online}
          live={g.live}
          secret={g.secret}
          hand={g.hand}
        />
      ) : r.phase === "results" ? (
        <Results room={r} id={id} films={g.films} />
      ) : (
        <Board id={id} key={r.round} room={r} online={g.online} />
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
