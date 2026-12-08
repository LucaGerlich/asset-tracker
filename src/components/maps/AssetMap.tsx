"use client";

import { useEffect, useRef, useMemo } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useTheme } from "next-themes";
import { MapPin } from "lucide-react";

interface LocationMarker {
  id: string;
  name: string | null;
  latitude: number;
  longitude: number;
  assetCount: number;
}

interface AssetMapProps {
  locations: LocationMarker[];
  totalAssets?: number;
  totalLocations?: number;
}

const TILE_STYLES = {
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
} as const;

export default function AssetMap({
  locations: rawLocations,
  totalAssets,
  totalLocations,
}: AssetMapProps) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const { resolvedTheme } = useTheme();

  const locations = useMemo(
    () =>
      rawLocations.filter(
        (l) =>
          typeof l.latitude === "number" &&
          typeof l.longitude === "number" &&
          !isNaN(l.latitude) &&
          !isNaN(l.longitude),
      ),
    [rawLocations],
  );

  useEffect(() => {
    if (!mapContainer.current || locations.length === 0) return;

    const isDark = resolvedTheme === "dark";
    const style = isDark ? TILE_STYLES.dark : TILE_STYLES.light;

    map.current = new maplibregl.Map({
      container: mapContainer.current,
      style,
      center: [
        locations.reduce((s, l) => s + l.longitude, 0) / locations.length,
        locations.reduce((s, l) => s + l.latitude, 0) / locations.length,
      ],
      zoom: locations.length === 1 ? 13 : 4,
    });

    map.current.addControl(
      new maplibregl.NavigationControl({ showCompass: true }),
      "bottom-right",
    );

    const bounds = new maplibregl.LngLatBounds();

    for (const loc of locations) {
      const size = loc.assetCount >= 10 ? 40 : loc.assetCount >= 3 ? 32 : 24;

      const el = document.createElement("div");
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      el.style.borderRadius = "50%";
      el.style.background = "#10b981";
      el.style.border = isDark
        ? "2px solid rgba(0,0,0,0.4)"
        : "2px solid rgba(255,255,255,0.8)";
      el.style.boxShadow = isDark
        ? "0 0 12px rgba(16,185,129,0.6)"
        : "0 0 12px rgba(16,185,129,0.4)";
      el.style.display = "flex";
      el.style.alignItems = "center";
      el.style.justifyContent = "center";
      el.style.color = "white";
      el.style.fontWeight = "bold";
      el.style.fontSize = size >= 40 ? "13px" : size >= 32 ? "11px" : "9px";
      el.style.cursor = "pointer";
      el.textContent = String(loc.assetCount);

      const popupBg = isDark ? "#1c1c1c" : "#fff";
      const popupText = isDark ? "#e5e5e5" : "#111";
      const popupSub = isDark ? "#a3a3a3" : "#666";

      // Built from DOM nodes: the location name is user input and must never
      // be parsed as HTML (maplibre's setHTML sanitizer has known bypasses).
      const content = document.createElement("div");
      content.style.cssText = `font-family:system-ui,sans-serif;padding:4px 2px;background:${popupBg};color:${popupText};border-radius:6px;`;
      const title = document.createElement("strong");
      title.style.fontSize = "14px";
      title.textContent = loc.name ?? "Unknown";
      const count = document.createElement("span");
      count.style.cssText = `display:block;color:${popupSub};font-size:12px;`;
      count.textContent = `${loc.assetCount} asset${loc.assetCount !== 1 ? "s" : ""} at this location`;
      content.append(title, count);

      const popup = new maplibregl.Popup({ offset: 25 }).setDOMContent(content);

      new maplibregl.Marker({ element: el })
        .setLngLat([loc.longitude, loc.latitude])
        .setPopup(popup)
        .addTo(map.current);

      bounds.extend([loc.longitude, loc.latitude]);
    }

    if (locations.length > 1) {
      map.current.fitBounds(bounds, { padding: 60, maxZoom: 14 });
    }

    return () => {
      map.current?.remove();
    };
  }, [locations, resolvedTheme]);

  if (locations.length === 0) {
    return (
      <div className="text-muted-foreground flex h-[420px] items-center justify-center rounded-lg border border-dashed text-sm">
        <div className="text-center">
          <MapPin className="text-muted-foreground/40 mx-auto mb-2 h-8 w-8" />
          <p>No locations with coordinates.</p>
          <p className="text-xs">Edit a location to geocode its address.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-[420px] w-full overflow-hidden rounded-lg border">
      <div ref={mapContainer} className="h-full w-full" />

      {/* Stats overlay */}
      {totalAssets !== undefined && (
        <div className="pointer-events-none absolute top-3 left-3 z-10">
          <div className="bg-background/90 pointer-events-auto rounded-lg border px-4 py-3 shadow-sm backdrop-blur-sm">
            <p className="text-muted-foreground text-[10px] font-medium tracking-wider uppercase">
              Total Assets
            </p>
            <p className="text-2xl font-semibold tabular-nums">{totalAssets}</p>
            <p className="mt-0.5 text-[11px] font-medium text-emerald-600">
              {totalLocations ?? locations.length} location
              {(totalLocations ?? locations.length) !== 1 ? "s" : ""}
            </p>
          </div>
        </div>
      )}

      {/* Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10">
        <div className="bg-background/90 pointer-events-auto flex items-center gap-3 rounded-md border px-3 py-1.5 text-[11px] shadow-sm backdrop-blur-sm">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            High
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Medium
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            Low
          </span>
        </div>
      </div>
    </div>
  );
}
