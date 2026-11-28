import { Suspense } from "react";
import { RiderHome } from "@/components/RiderHome";

export default function Home() {
  return (
    <Suspense>
      <RiderHome />
    </Suspense>
  );
}
