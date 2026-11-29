import type { Metadata } from "next";
import s from "./landing.module.css";

// Public landing page (hackathon submission + social posts). Static server component: no wallet, no backend calls.
// Every claim here comes from README.md / pitch/FUENTES.md; screenshots are real captures of the judges' flow.

const SITE = "https://pasaje-sigma.vercel.app";
const GITHUB = "https://github.com/PangaPangaDKF/pasaje";
const PROGRAM = "27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn";
const TITLE = "Pasaje · paga el pasaje con un toque";
const DESCRIPTION =
  "Pasaje App elimina el efectivo y el lento Pago Móvil en autobuses: prepaga con Solana y paga por QR, incluso sin internet. Demo en Solana devnet.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/landing" },
  openGraph: {
    type: "website",
    url: "/landing",
    siteName: "Pasaje",
    locale: "es_VE",
    title: TITLE,
    description: DESCRIPTION,
    images: [{ url: "/landing/og.png", width: 1200, height: 630, alt: "Pasaje: el pasajero paga y el chofer ve «Pasaje recibido» al instante" }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: ["/landing/og.png"],
  },
};

const STEPS = [
  {
    img: "/landing/3-comprado.png",
    pos: "50% 100%",
    alt: "Pantalla de Pasaje: ¡Plan comprado! +25 pasajes, con enlace al explorador de Solana devnet",
    title: "Compra tu plan",
    text: "Entras con correo o Google (Pollar) y compras un plan de pasajes en USDC. La app siempre te dice cuántos te quedan.",
  },
  {
    img: "/landing/4-pagado.png",
    pos: "50% 10%",
    alt: "Pantalla de Pasaje: ¡Pasaje pagado! Unidad 14, Petare–Chacao. Te quedan 24 pasajes",
    title: "Escanea y paga",
    text: "Al subir, escaneas el QR impreso de la unidad y tocas pagar. Tus pasajes ya están pagados en USDC: no pagas nada más al subir.",
  },
  {
    img: "/landing/5-chofer.png",
    pos: "50% 0%",
    alt: "Pantalla del chofer, Unidad 14: tarjetas verdes «Pasaje recibido», verificado en Solana devnet",
    title: "El chofer lo ve",
    text: "Su teléfono muestra «Pasaje recibido · Unidad 14» y vibra. Es una transacción confirmada en Solana: nadie revisa nada a mano.",
  },
];

const STACK = [
  { name: "Solana + Anchor", text: "Programa propio en Rust desplegado en devnet. Cada pasaje es una transacción pública." },
  { name: "Pollar", text: "Entrar con correo o Google: se crea la billetera y el plan se acredita en la cadena." },
  { name: "x402", text: "Un agente paga al proveedor de SMS por cada mensaje, en USDC, dentro de un presupuesto." },
  { name: "Firecrawl", text: "Lee en vivo la tasa oficial BCV y el pasaje publicado del mes para calcular la tarifa." },
  { name: "Supabase", text: "Cada pasaje confirmado se guarda en vivo en Postgres, con RLS en todas las tablas." },
  { name: "Solana Mobile", text: "App Expo para Seeker: Mobile Wallet Adapter y detección de dominio .skr." },
];

export default function LandingPage() {
  return (
    <div className={s.wrap}>
      <header className={s.top}>
        <a className={s.brand} href="/landing" aria-label="Pasaje, inicio">
          <img src="/icon.svg" alt="" width={32} height={32} />
          Pasaje
        </a>
        <span className={s.badge}>Solana devnet · demo</span>
      </header>

      <main>
        <section className={s.hero} aria-labelledby="hero-title">
          <div className={s.heroText}>
            <p className={s.problem}>
              Hoy el chofer revisa el Pago Móvil a mano mientras maneja, y existen las capturas falsas.
            </p>
            <h1 id="hero-title" className={s.h1}>
              Paga el pasaje con <span className={s.grad}>un toque</span>.
            </h1>
            <p className={s.lead}>
              Pasaje App elimina el efectivo y el lento Pago Móvil en autobuses: prepaga con Solana y paga por QR, incluso sin internet.
            </p>
            <p className={s.en} lang="en">
              Pasaje App removes cash and slow mobile transfers from buses: prepay on Solana and pay by QR, even offline. Devnet demo.
            </p>
            <div className={s.ctas}>
              <a className={`${s.btn} ${s.btnPrimary}`} href="/jueces">
                Probar la demo
              </a>
              <a className={`${s.btn} ${s.btnGhost}`} href={GITHUB} rel="noopener">
                Ver el código
              </a>
            </div>
          </div>
          <div className={s.heroPhones} aria-label="Capturas reales de la demo">
            <figure className={`${s.phone} ${s.phoneBack}`}>
              <img
                src="/landing/4-pagado.png"
                alt="Pasajero: ¡Pasaje pagado! Unidad 14. Te quedan 24 pasajes"
                width={412}
                height={915}
              />
            </figure>
            <figure className={`${s.phone} ${s.phoneFront}`}>
              <img
                src="/landing/5-chofer.png"
                alt="Chofer de la Unidad 14: «Pasaje recibido», verificado en Solana devnet"
                width={412}
                height={915}
              />
            </figure>
          </div>
        </section>

        <section className={s.section} aria-labelledby="como">
          <h2 id="como" className={s.h2}>
            Cómo funciona
          </h2>
          <ol className={s.steps}>
            {STEPS.map((st, i) => (
              <li key={st.title} className={s.step}>
                <div className={s.stepShot}>
                  <img src={st.img} alt={st.alt} width={412} height={915} loading="lazy" style={{ objectPosition: st.pos }} />
                </div>
                <div className={s.stepBody}>
                  <span className={s.stepNum} aria-hidden="true">
                    {i + 1}
                  </span>
                  <h3 className={s.h3}>{st.title}</h3>
                  <p className={s.p}>{st.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className={s.section} aria-labelledby="offline">
          <div className={s.panel}>
            <h2 id="offline" className={s.h2}>
              Sin internet: un SMS firmado
            </h2>
            <p className={s.p}>
              ¿Te quedaste sin datos? Pagas con un SMS desde la app normal de mensajes. El mensaje lleva una firma que el
              programa de Solana verifica antes de cobrar, con un tope que el pasajero aprobó antes con internet (4
              pasajes al día por defecto; el programa nunca deja pasar de 20).
            </p>
            <p className={s.note}>En la demo, el operador de SMS es un simulador.</p>
          </div>
        </section>

        <section className={s.section} aria-labelledby="precio">
          <div className={s.panel}>
            <h2 id="precio" className={s.h2}>
              Precio justo, en dólares y bolívares
            </h2>
            <ul className={s.list}>
              <li>
                El pasaje urbano está anclado a <strong>US$&nbsp;0,25</strong> (Bs.&nbsp;230 desde el 1-nov-2026) y
                cambia cada mes.
              </li>
              <li>Pasaje convierte con la tasa oficial BCV leída en vivo.</li>
              <li>
                Rutas suburbanas por tramos de 10&nbsp;km, de US$&nbsp;0,35 a US$&nbsp;1,25 (tabla oficial del
                1-sep-2026). Recargos de domingo y feriado, y descuento estudiantil.
              </li>
              <li>Si una ruta no tiene tabla oficial verificada, la API lo dice en vez de inventar un precio.</li>
            </ul>
            <p className={s.p}>
              <a className={s.link} href="/psj/api/tarifas">
                Ver la API de tarifas en vivo (/psj/api/tarifas)
              </a>
            </p>
          </div>
        </section>

        <section className={s.section} aria-labelledby="stack">
          <h2 id="stack" className={s.h2}>
            Construido con
          </h2>
          <ul className={s.stack}>
            {STACK.map((t) => (
              <li key={t.name} className={s.tile}>
                <h3 className={s.h3}>{t.name}</h3>
                <p className={s.p}>{t.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className={s.section} aria-labelledby="video">
          <h2 id="video" className={s.h2}>
            Mírala funcionando (1 minuto)
          </h2>
          <p className={s.p}>
            Primero la parada de todos los días; después, la app real paso a paso: pagas con el QR y al chofer le llega el
            aviso. Las escenas de la parada son una dramatización; las pantallas de la app son reales.
          </p>
          <video
            src="/video/pasaje.mp4"
            poster="/video/poster.jpg"
            controls
            playsInline
            preload="none"
            style={{ display: "block", width: "100%", maxWidth: 360, margin: "24px auto 0", borderRadius: 24 }}
          />
        </section>

        <section className={s.section} aria-labelledby="probar">
          <h2 id="probar" className={s.h2}>
            Cómo probarla tú (4 pasos, sin dinero real)
          </h2>
          <ol className={s.p} style={{ lineHeight: 1.7, paddingLeft: 22 }}>
            <li><b>Entra con correo o Google</b> (Pollar) en la guía de jueces.</li>
            <li><b>Un botón</b> crea tu billetera, te da el kit de prueba (5 USDC de devnet, sin valor real) y compra el plan de 25 pasajes.</li>
            <li><b>Paga el pasaje de la Unidad 14</b> con un toque.</li>
            <li><b>Abre la pantalla del chofer</b> (<a href="/chofer/14">/chofer/14</a>) en otra pestaña o teléfono y mira llegar «Pasaje recibido».</li>
          </ol>
          <div className={s.ctas}>
            <a className={`${s.btn} ${s.btnPrimary}`} href="/jueces">
              Empezar la guía de jueces
            </a>
          </div>
        </section>

        <section className={`${s.section} ${s.final}`} aria-labelledby="final">
          <h2 id="final" className={s.h2}>
            El pasajero paga con un toque. El chofer cobra seguro.
          </h2>
          <div className={s.ctas}>
            <a className={`${s.btn} ${s.btnPrimary}`} href="/jueces">
              Probar la demo
            </a>
            <a className={`${s.btn} ${s.btnGhost}`} href={GITHUB} rel="noopener">
              Ver el código
            </a>
          </div>
        </section>
      </main>

      <footer className={s.foot}>
        <p>
          <strong>Demo en Solana devnet:</strong> no se mueve dinero real. Los USDC son de prueba.
        </p>
        <p>
          Hecho para el Dev3pack Solana Hackathon (27–29 nov 2026) ·{" "}
          <a className={s.link} href={GITHUB} rel="noopener">
            GitHub
          </a>{" "}
          ·{" "}
          <a className={s.link} href={`https://explorer.solana.com/address/${PROGRAM}?cluster=devnet`} rel="noopener">
            Programa en el explorador
          </a>
        </p>
      </footer>
    </div>
  );
}
