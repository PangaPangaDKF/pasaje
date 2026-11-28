/* Pasaje · burbuja de ayuda (vanilla JS, sin dependencias).
 * <script src=".../soporte-widget.js" data-api="http://localhost:8793"></script>
 * Optional: data-owner="<dirección pública>" or window.PasajeSoporte.setOwner(addr) once the wallet connects.
 * The widget never asks for keys; it only sends {text, owner, session} to POST {api}/chat.
 */
(function () {
  "use strict";
  if (window.PasajeSoporte) return;
  var script = document.currentScript || document.querySelector("script[data-api][src*='soporte-widget']");
  var API = ((script && script.getAttribute("data-api")) || "http://localhost:8793").replace(/\/+$/, "");
  var owner = (script && script.getAttribute("data-owner")) || null;
  var session = (function () {
    try {
      var k = "pasaje-soporte-session", v = localStorage.getItem(k);
      if (!v) { v = "s" + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem(k, v); }
      return v;
    } catch (e) { return "s" + Math.random().toString(36).slice(2) + Date.now().toString(36); }
  })();
  var pollTimer = null;

  var css = "" +
    ".psj-b{position:fixed;right:16px;bottom:16px;z-index:2147483000;font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}" +
    ".psj-fab{width:60px;height:60px;border-radius:50%;border:0;background:#0b7a4b;color:#fff;font-size:28px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25)}" +
    ".psj-fab:focus-visible,.psj-send:focus-visible,.psj-x:focus-visible,.psj-chip:focus-visible{outline:3px solid #ffbf47;outline-offset:2px}" +
    ".psj-panel{position:fixed;right:16px;bottom:88px;width:min(360px,calc(100vw - 32px));height:min(520px,calc(100vh - 120px));display:none;flex-direction:column;background:#fff;color:#1a1a1a;border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,.3);overflow:hidden}" +
    ".psj-panel[data-open='1']{display:flex}" +
    ".psj-head{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:#0b7a4b;color:#fff;font-weight:600}" +
    ".psj-x{background:transparent;border:0;color:#fff;font-size:24px;line-height:1;cursor:pointer;min-width:44px;min-height:44px}" +
    ".psj-log{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#f4f6f5}" +
    ".psj-m{max-width:85%;padding:8px 12px;border-radius:14px;white-space:pre-wrap;word-wrap:break-word}" +
    ".psj-bot{align-self:flex-start;background:#fff;border:1px solid #dde3e0}" +
    ".psj-team{align-self:flex-start;background:#fff4d6;border:1px solid #f0d58a}" +
    ".psj-me{align-self:flex-end;background:#0b7a4b;color:#fff}" +
    ".psj-chips{display:flex;flex-wrap:wrap;gap:6px;padding:8px 12px;background:#f4f6f5}" +
    ".psj-chip{border:1px solid #0b7a4b;background:#fff;color:#0b7a4b;border-radius:999px;padding:6px 10px;font-size:14px;cursor:pointer;min-height:36px}" +
    ".psj-form{display:flex;gap:8px;padding:10px;border-top:1px solid #dde3e0}" +
    ".psj-in{flex:1;font-size:16px;padding:10px;border:1px solid #b8c4bf;border-radius:10px;min-height:44px}" +
    ".psj-send{border:0;border-radius:10px;background:#0b7a4b;color:#fff;padding:0 14px;font-size:16px;cursor:pointer;min-height:44px}" +
    ".psj-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}" +
    "@media (prefers-color-scheme:dark){.psj-panel{background:#151a18;color:#eee}.psj-log,.psj-chips{background:#0f1311}.psj-bot{background:#1d2421;border-color:#2c3632;color:#eee}.psj-team{background:#3a3220;border-color:#6b5a2a;color:#eee}.psj-in{background:#1d2421;color:#eee;border-color:#3a4641}.psj-chip{background:#151a18}}";

  function el(tag, cls, attrs) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  function mount() {
    var style = el("style"); style.textContent = css; document.head.appendChild(style);
    var root = el("div", "psj-b");
    var fab = el("button", "psj-fab", { type: "button", "aria-label": "Abrir ayuda de Pasaje", "aria-expanded": "false", "aria-controls": "psj-panel" });
    // chat icon as inline SVG built with DOM calls (an emoji renders as a box on phones/browsers without emoji fonts)
    function chatIcon() {
      var NS = "http://www.w3.org/2000/svg";
      var svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", "28"); svg.setAttribute("height", "28");
      svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor"); svg.setAttribute("stroke-width", "2.2");
      svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round"); svg.setAttribute("aria-hidden", "true");
      var path = document.createElementNS(NS, "path");
      path.setAttribute("d", "M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12z");
      svg.appendChild(path);
      return svg;
    }
    function setFab(open) {
      fab.textContent = "";
      if (open) { fab.textContent = "×"; return; }
      if (typeof document.createElementNS === "function") fab.appendChild(chatIcon()); else fab.textContent = "?"; // no SVG support: plain glyph
    }
    setFab(false);
    var panel = el("section", "psj-panel", { id: "psj-panel", role: "dialog", "aria-label": "Ayuda de Pasaje", "aria-modal": "false" });
    var head = el("div", "psj-head");
    var title = el("span"); title.textContent = "Ayuda Pasaje";
    var x = el("button", "psj-x", { type: "button", "aria-label": "Cerrar ayuda" }); x.textContent = "×";
    head.appendChild(title); head.appendChild(x);
    var log = el("div", "psj-log", { role: "log", "aria-live": "polite", "aria-relevant": "additions" });
    var chips = el("div", "psj-chips");
    ["¿Cuántos pasajes me quedan?", "Comprar plan", "Pagar sin internet", "Hablar con una persona"].forEach(function (t) {
      var c = el("button", "psj-chip", { type: "button" }); c.textContent = t;
      c.addEventListener("click", function () { ask(t); });
      chips.appendChild(c);
    });
    var form = el("form", "psj-form");
    var label = el("label", "psj-sr", { for: "psj-in" }); label.textContent = "Escribe tu pregunta";
    var input = el("input", "psj-in", { id: "psj-in", type: "text", autocomplete: "off", maxlength: "500", placeholder: "Escribe tu pregunta…", enterkeyhint: "send" });
    var sendBtn = el("button", "psj-send", { type: "submit" }); sendBtn.textContent = "Enviar";
    form.appendChild(label); form.appendChild(input); form.appendChild(sendBtn);
    panel.appendChild(head); panel.appendChild(log); panel.appendChild(chips); panel.appendChild(form);
    root.appendChild(panel); root.appendChild(fab);
    document.body.appendChild(root);

    var greeted = false;
    function setOpen(open) {
      panel.setAttribute("data-open", open ? "1" : "0");
      fab.setAttribute("aria-expanded", open ? "true" : "false");
      setFab(open);
      if (open) {
        if (!greeted) { greeted = true; add("bot", "¡Epa! 👋 Soy el asistente de Pasaje. Pregúntame lo que quieras. Nunca te voy a pedir tu clave, tu frase secreta ni tu PIN."); }
        setTimeout(function () { input.focus(); }, 0);
      } else fab.focus();
    }
    fab.addEventListener("click", function () { setOpen(panel.getAttribute("data-open") !== "1"); });
    x.addEventListener("click", function () { setOpen(false); });
    panel.addEventListener("keydown", function (e) { if (e.key === "Escape") setOpen(false); });

    function add(who, text) {
      var m = el("div", "psj-m " + (who === "me" ? "psj-me" : who === "team" ? "psj-team" : "psj-bot"));
      var sr = el("span", "psj-sr"); sr.textContent = who === "me" ? "Tú: " : who === "team" ? "Equipo: " : "Asistente: ";
      m.appendChild(sr);
      m.appendChild(document.createTextNode(text)); // textContent only: never HTML from the server
      log.appendChild(m);
      log.scrollTop = log.scrollHeight;
    }

    function poll() {
      fetch(API + "/chat/inbox?session=" + encodeURIComponent(session))
        .then(function (r) { return r.json(); })
        .then(function (d) {
          (d.messages || []).forEach(function (m) { add("team", m.text); });
          if (!d.human) stopPoll();
        })
        .catch(function () { /* keep trying */ });
    }
    function startPoll() { if (!pollTimer) pollTimer = setInterval(poll, 5000); }
    function stopPoll() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

    var busy = false;
    function ask(text) {
      text = String(text || "").trim();
      if (!text || busy) return;
      busy = true; sendBtn.disabled = true;
      add("me", text);
      fetch(API + "/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: text, owner: owner, session: session }) })
        .then(function (r) { return r.json(); })
        .then(function (d) { add("bot", d.reply || "Se me trabó algo 😕 Intenta otra vez."); if (d.handoff || d.human) startPoll(); })
        .catch(function () { add("bot", "No tengo conexión con el asistente ahorita. Intenta en un momento."); })
        .then(function () { busy = false; sendBtn.disabled = false; input.focus(); });
    }
    form.addEventListener("submit", function (e) { e.preventDefault(); var t = input.value; input.value = ""; ask(t); });

    window.PasajeSoporte = {
      open: function () { setOpen(true); },
      close: function () { setOpen(false); },
      ask: function (t) { setOpen(true); ask(t); },
      setOwner: function (addr) { owner = addr || null; },
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();
