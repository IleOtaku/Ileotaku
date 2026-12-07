import type { Metadata } from "next";
import PackBuilder from "@/components/packs/PackBuilder";

export const metadata: Metadata = {
  title: "Make a flair pack",
  robots: { index: false },
};

export default function CreatePackPage() {
  return <PackBuilder />;
}
