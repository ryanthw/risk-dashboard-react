/**
 * The live layer's runtime, loaded only after the owner gate passes (gate.tsx).
 * Renders nothing: it keeps the marks current and publishes the layer the page reads.
 */
import { useEffect } from "react";
import type { Position } from "@/engine/portfolio";
import { applyLive, type LivePosition } from "./applyLive";
import { useLiveStore, type LiveLayer } from "./gate";
import type { LiveMarks } from "./marks";
import { useLiveMarks } from "./useLiveMarks";

export function makeLayer(marks: LiveMarks): LiveLayer {
  const memo = new WeakMap<Position[], LivePosition[]>();
  return {
    marks,
    apply(positions) {
      let out = memo.get(positions);
      if (!out) {
        out = applyLive(positions, marks);
        memo.set(positions, out);
      }
      return out;
    },
  };
}

export default function LiveRuntime() {
  const marks = useLiveMarks();
  const setLayer = useLiveStore((s) => s.setLayer);
  useEffect(() => setLayer(makeLayer(marks)), [marks, setLayer]);
  useEffect(() => () => setLayer(null), [setLayer]);
  return null;
}
