"use client";
// The rider home: the owner's 5 big buttons (lib/home.ts), nothing else. Relative import on purpose: the test renders
// this file with react-dom/server (tests/home.test.ts).
import { HOME_ACTIONS, type HomeAction } from "../lib/home.ts";

export function HomeMenu({ onPick }: { onPick: (id: HomeAction) => void }) {
  return (
    <nav className="menu" aria-label="Qué quieres hacer">
      {HOME_ACTIONS.map((a, i) => (
        <button key={a.id} type="button" className={`menu__btn${i === 0 ? " menu__btn--main" : ""}`} data-action={a.id} onClick={() => onPick(a.id)}>
          <span className="menu__label">{a.label}</span>
          <span className="menu__hint">{a.hint}</span>
        </button>
      ))}
    </nav>
  );
}
