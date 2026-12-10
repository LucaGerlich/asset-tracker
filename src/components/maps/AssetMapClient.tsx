"use client";

import { Skeleton } from "@/components/ui/skeleton";
import dynamic from "next/dynamic";

const AssetMap = dynamic(() => import("./AssetMap"), {
  ssr: false,
  loading: () => <Skeleton className="h-[300px] w-full rounded-lg" />,
});

interface AssetMapClientProps {
  locations: Array<{
    id: string;
    name: string | null;
    latitude: number;
    longitude: number;
    assetCount: number;
  }>;
  totalAssets?: number;
  totalLocations?: number;
}

export default function AssetMapClient(props: AssetMapClientProps) {
  return <AssetMap {...props} />;
}
