import CollectionDetailClient from "@/components/social/CollectionDetailClient";

export default function CollectionPage({ params }: { params: { id: string } }) {
  return <CollectionDetailClient collectionId={params.id} />;
}
