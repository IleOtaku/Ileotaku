import type { Metadata } from "next";
import MembersHub from "@/components/members/MembersHub";

export const metadata: Metadata = {
  title: "Members",
  robots: { index: false },
};

export default function MembersPage() {
  return <MembersHub />;
}
