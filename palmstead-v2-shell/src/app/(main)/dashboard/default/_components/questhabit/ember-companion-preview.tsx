"use client";

import { PawPrint, X } from "lucide-react";
import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";

type PreviewState = "loading" | "ready" | "still" | "unavailable";

export function EmberCompanionPreview() {
  const titleId = useId();
  const captionId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<(HTMLElement & { play(): void; pause(): void }) | null>(null);
  const [opened, setOpened] = useState(false);
  const [state, setState] = useState<PreviewState>("loading");
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!opened || !stage.current) return;
    const container = stage.current;
    dialog.current?.querySelector<HTMLButtonElement>(".qh-ember-close")?.focus();
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let disposed = false;
    let generation = 0;
    let timeout: number | undefined;
    const removeViewer = () => {
      window.clearTimeout(timeout);
      viewerRef.current?.remove();
      viewerRef.current = null;
    };

    async function syncMotion({ keepFocus = false } = {}) {
      const current = ++generation;
      if (keepFocus && container.contains(document.activeElement)) {
        dialog.current?.querySelector<HTMLButtonElement>(".qh-ember-close")?.focus();
      }
      removeViewer();
      setPaused(false);
      if (motion.matches) {
        setState("still");
        return;
      }
      setState("loading");
      const unavailable = () => {
        if (disposed || generation !== current) return;
        generation++;
        removeViewer();
        setState("unavailable");
      };
      timeout = window.setTimeout(unavailable, 12_000);
      try {
        const gl = document.createElement("canvas").getContext("webgl2");
        if (!gl) {
          unavailable();
          return;
        }
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        const { ModelViewerElement } = await import("@google/model-viewer");
        if (disposed || generation !== current) return;
        const localAssetOrigin = window.location.origin;
        // Only this uncompressed local model is used here. Never load remote decoders.
        ModelViewerElement.dracoDecoderLocation = "/streak-companion/unsupported-draco/";
        ModelViewerElement.ktx2TranscoderLocation = "/streak-companion/unsupported-ktx/";
        ModelViewerElement.lottieLoaderLocation = "/streak-companion/unsupported-lottie.js";
        ModelViewerElement.mapURLs((resource) => {
          const url = new URL(resource, localAssetOrigin);
          if (url.origin !== localAssetOrigin && url.protocol !== "data:") {
            throw new Error("Ember assets must be served by Palmstead.");
          }
          return resource;
        });
        const viewer = document.createElement("model-viewer");
        viewer.setAttribute("alt", "Ember, a copper fox with a cream chest and dark paws");
        viewer.setAttribute("src", "/streak-companion/ember.glb");
        viewer.setAttribute("animation-name", "AnimalArmature|Idle");
        viewer.setAttribute("autoplay", "");
        viewer.setAttribute("camera-controls", "");
        viewer.setAttribute("disable-zoom", "");
        viewer.setAttribute("interaction-prompt", "none");
        viewer.setAttribute("touch-action", "pan-y");
        viewer.setAttribute("camera-orbit", "35deg 70deg auto");
        viewer.setAttribute("shadow-intensity", "0.75");
        viewer.addEventListener("load", () => {
          if (disposed || generation !== current) return;
          window.clearTimeout(timeout);
          setState("ready");
        }, { once: true });
        viewer.addEventListener("error", unavailable, { once: true });
        viewerRef.current = viewer;
        container.appendChild(viewer);
      } catch {
        unavailable();
      }
    }

    void syncMotion();
    const onMotionChange = () => void syncMotion({ keepFocus: true });
    motion.addEventListener("change", onMotionChange);
    return () => {
      disposed = true;
      motion.removeEventListener("change", onMotionChange);
      removeViewer();
    };
  }, [opened]);

  const open = () => {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    setOpened(true);
  };

  const close = () => {
    setOpened(false);
    setState("loading");
    trigger.current?.focus();
  };

  const toggleMotion = () => {
    const viewer = viewerRef.current;
    if (!viewer || state !== "ready") return;
    if (paused) viewer.play();
    else viewer.pause();
    setPaused(!paused);
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="qh-ember-open"
        aria-haspopup="dialog"
        onClick={open}
      >
        <PawPrint size={16} aria-hidden="true" /> Meet Ember
      </button>
      <dialog
        ref={dialog}
        className="qh-ember-dialog"
        aria-labelledby={titleId}
        aria-describedby={captionId}
        onClose={close}
      >
        {opened && (
          <>
            <header className="qh-ember-header">
              <div>
                <p className="eyebrow">Streak companion preview</p>
                <h3 id={titleId}>Meet Ember</h3>
              </div>
              <button
                type="button"
                className="qh-ember-close"
                aria-label="Close Ember preview"
                onClick={() => dialog.current?.close()}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </header>
            <div className="qh-ember-stage">
              {state !== "ready" && (
                <Image
                  src="/streak-companion/ember.webp"
                  width={768}
                  height={576}
                  unoptimized
                  alt="Ember, a copper fox with a cream chest and dark paws"
                  className="qh-ember-still"
                />
              )}
              <div className="qh-ember-model" data-state={state} aria-hidden={state !== "ready"} ref={stage} />
            </div>
            <p id={captionId} className="muted text-sm">This is a preview. It does not award points or unlock rewards.</p>
            <div className="qh-ember-controls">
              <div role="status" className="muted text-xs">
                {state === "loading" && "Loading the 3D preview…"}
                {state === "still" && "Showing a still image because reduced motion is on."}
                {state === "unavailable" && "3D is unavailable on this device. Showing a still image."}
                {state === "ready" && "Drag or use the arrow keys to turn Ember."}
              </div>
              {state === "ready" && (
                <button type="button" className="qh-inline" onClick={toggleMotion}>
                  {paused ? "Play animation" : "Pause animation"}
                </button>
              )}
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
