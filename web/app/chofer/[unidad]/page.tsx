import { notFound } from "next/navigation";
import { DriverPanel } from "@/components/DriverPanel";
import { unitFromSlug } from "@/lib/unit";

export const metadata = { title: "Pasaje · Chofer" };

export default async function ChoferPage({ params }: { params: Promise<{ unidad: string }> }) {
  const { unidad } = await params;
  const name = unitFromSlug(unidad);
  if (!name) notFound();
  return <DriverPanel unitName={name} />;
}
