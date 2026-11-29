import { unitFromSlug } from "@/lib/unit";

export const metadata = { title: "Pasaje · Demo" };

// Guided screen for the video: rider and driver side by side (two real pages in phone-sized frames).
export default async function DemoPage({ searchParams }: { searchParams: Promise<{ unidad?: string }> }) {
  const sp = await searchParams;
  const slug = sp.unidad && unitFromSlug(sp.unidad) ? sp.unidad : "14";
  return (
    <main className="demo">
      <header className="demo__head">
        <h1>Pasaje · demo en vivo</h1>
        <ol className="demo__steps">
          <li><b>1</b> Compra el plan: 5 USDC = 25 pasajes</li>
          <li><b>2</b> Paga 1 pasaje a la unidad (ya pagado en USDC, sin costo extra)</li>
          <li><b>3</b> El chofer lo ve en segundos, sin revisar Pago Móvil</li>
          <li><b>4</b> Sin internet: firma en el teléfono y envía 1 SMS o muestra el QR</li>
        </ol>
      </header>
      <div className="demo__panels">
        <figure className="demo__phone">
          <figcaption>Pasajero</figcaption>
          <iframe title="Pasajero" src="/" allow="camera; clipboard-write" />
        </figure>
        <figure className="demo__phone">
          <figcaption>Chofer · Unidad {slug}</figcaption>
          <iframe title="Chofer" src={`/chofer/${encodeURIComponent(slug)}`} allow="autoplay" />
        </figure>
      </div>
      <p className="demo__foot">Abre <code>/</code> en el teléfono del pasajero y <code>/chofer/{slug}</code> en el del chofer para la versión real.</p>
    </main>
  );
}
