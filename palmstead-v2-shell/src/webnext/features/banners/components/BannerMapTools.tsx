"use client";

import { Crosshair, Layers2, LocateFixed, Minus, Plus } from "lucide-react";

import styles from "./BannerMapTools.module.css";

export type MapAppearance = "atlas" | "street";

export function BannerMapTools({
  appearance, setAppearance, ready, onFit, onZoom, onLocate, selectedName,
}: {
  appearance: MapAppearance;
  setAppearance: (next: MapAppearance) => void;
  ready: boolean;
  onFit: () => void;
  onZoom: (direction: -1 | 1) => void;
  onLocate?: () => void;
  selectedName?: string;
}) {
  return (
    <div className={styles.tools} aria-label="Map controls" role="group">
      <button type="button" aria-label="Zoom in" title="Zoom in" disabled={!ready} onClick={() => onZoom(1)}><Plus size={17} aria-hidden="true" /></button>
      <button type="button" aria-label="Zoom out" title="Zoom out" disabled={!ready} onClick={() => onZoom(-1)}><Minus size={17} aria-hidden="true" /></button>
      <button type="button" aria-label="Fit all visible pins" title="Fit all visible pins" disabled={!ready} onClick={onFit}><Crosshair size={17} aria-hidden="true" /></button>
      {onLocate && selectedName && <button type="button" aria-label={`Locate ${selectedName}`} title={`Locate ${selectedName}`} disabled={!ready} onClick={onLocate}><LocateFixed size={17} aria-hidden="true" /></button>}
      <button type="button" className={styles.layer} aria-label={appearance === "atlas" ? "Switch to Street view" : "Switch to Atlas view"}
        onClick={() => setAppearance(appearance === "atlas" ? "street" : "atlas")}>
        <Layers2 size={15} aria-hidden="true" /> {appearance === "atlas" ? "Atlas" : "Street"}
      </button>
    </div>
  );
}
