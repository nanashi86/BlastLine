import type { Metadata } from "next";
import { HelpPage } from "@/components/help/help-page";

export const metadata: Metadata = { title: "Help & Support | BlastLine" };

export default function Page() {
  return <HelpPage />;
}
