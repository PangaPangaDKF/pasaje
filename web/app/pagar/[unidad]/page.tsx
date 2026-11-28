import { notFound } from "next/navigation";
import { PayFlow } from "@/components/PayFlow";
import { unitFromSlug } from "@/lib/unit";

export default async function PagarPage({ params }: { params: Promise<{ unidad: string }> }) {
  const { unidad } = await params;
  const name = unitFromSlug(unidad);
  if (!name) notFound();
  return <PayFlow unitName={name} />;
}
