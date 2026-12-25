import { useEffect, useRef } from "react";

import { railPoint, trainStop } from "../sim/rail";
import { ORIGIN_AHEAD } from "../sim/bus";
import { AVENUES, BOUNDS, STREETS } from "../sim/world";
import { getGame } from "../store";

const W = 240;
const SCALE = W / (BOUNDS.maxX - BOUNDS.minX);
const H = Math.round((BOUNDS.maxZ - BOUNDS.minZ) * SCALE);

/** North-up map of the whole city: roads, the wire network, stops, the way to the next stop and the bus. */
export function Minimap({ tram = false }: { tram?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = W * dpr;
    cv.height = H * dpr;
    const X = (x: number) => (x - BOUNDS.minX) * SCALE;
    const Z = (z: number) => (z - BOUNDS.minZ) * SCALE;
    const css = getComputedStyle(document.documentElement);
    const col = (n: string) => css.getPropertyValue(n).trim();
    const draw = () => {
      const g = getGame();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = col("--map-block");
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = col("--map-road");
      for (const a of AVENUES) ctx.fillRect(X(a.c - a.w / 2), 0, a.w * SCALE, H);
      for (const s of STREETS) ctx.fillRect(0, Z(s.c - s.w / 2), W, s.w * SCALE);
      const stroke = (ids: number[], color: string, width: number) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        for (const id of ids) {
          const e = g.net.edges[id];
          if (!e) continue;
          e.pts.forEach((p, i) =>
            i === 0 ? ctx.moveTo(X(p.x), Z(p.z)) : ctx.lineTo(X(p.x), Z(p.z)),
          );
        }
        ctx.stroke();
      };
      stroke(
        g.net.edges.map((e) => e.id),
        col("--muted-foreground"),
        0.6,
      );
      // the line being driven stands out from the rest of the wires
      if (!tram) stroke(g.lines[g.line]?.path ?? [], col("--line"), 1.6);
      if (!tram && g.nav.path) stroke(g.nav.path.edges, col("--primary"), 2.2);
      for (const st of tram ? [] : g.stops) {
        const active = st.id === g.activeStop;
        ctx.fillStyle = active ? col("--primary") : col("--muted-foreground");
        ctx.beginPath();
        ctx.arc(X(st.x), Z(st.z), active ? 4.5 : st.terminal ? 3 : 1.8, 0, Math.PI * 2);
        ctx.fill();
        if (active) {
          ctx.strokeStyle = col("--foreground");
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }
      for (const terminal of g.terminals) {
        const hub = terminal.site;
        const hx = X((hub.minX + hub.maxX) / 2),
          hz = Z((hub.minZ + hub.maxZ) / 2);
        ctx.fillStyle = col("--primary");
        ctx.fillRect(hx - 3, hz - 3, 6, 6);
        ctx.font = "bold 8px sans-serif";
        ctx.fillText("TC", hx + 5, hz + 3);
      }
      for (const l of g.rail.lines) {
        const train = g.rail.trains[g.rail.player ?? -1];
        const selected = tram && g.rail.lines[train?.line ?? -1] === l;
        ctx.strokeStyle = l.id === "J" ? "#70adca" : "#b18dd0";
        ctx.lineWidth = selected ? 3 : 1.5;
        ctx.beginPath();
        for (let s = 0; s <= l.length; s += 10) {
          const p = railPoint(l, s);
          if (s === 0) ctx.moveTo(X(p.x), Z(p.z));
          else ctx.lineTo(X(p.x), Z(p.z));
        }
        ctx.closePath();
        ctx.stroke();
        if (tram) {
          // The dashed overlay follows the same track heights as the tunnel scene.
          ctx.strokeStyle = col("--primary");
          ctx.lineWidth = selected ? 3 : 2;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          let under = false;
          for (let s = 0; s <= l.length; s += 10) {
            const p = railPoint(l, s);
            if (p.y < -0.2) {
              if (under) ctx.lineTo(X(p.x), Z(p.z));
              else ctx.moveTo(X(p.x), Z(p.z));
            }
            under = p.y < -0.2;
          }
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.strokeStyle = col("--success");
          ctx.lineWidth = selected ? 4 : 2;
          ctx.beginPath();
          let above = false;
          for (let s = 0; s <= l.length; s += 10) {
            const p = railPoint(l, s);
            if (p.y > 0.42) {
              if (above) ctx.lineTo(X(p.x), Z(p.z));
              else ctx.moveTo(X(p.x), Z(p.z));
            }
            above = p.y > 0.42;
          }
          ctx.stroke();
          for (let k = 0; k < l.stations.length; k++) {
            const station = l.stations[k];
            if (!station) continue;
            const p = railPoint(l, station.s);
            const active = selected && train && station === trainStop(l, train);
            ctx.fillStyle = active ? col("--primary") : col("--foreground");
            ctx.beginPath();
            ctx.arc(X(p.x), Z(p.z), active ? 4 : 2, 0, Math.PI * 2);
            ctx.fill();
            if (station.name === "San Francisco Central") {
              ctx.font = "bold 9px sans-serif";
              ctx.fillText("SF", X(p.x) + 4, Z(p.z) - 4);
            }
          }
        }
      }
      if (g.depotStop) {
        ctx.fillStyle = col("--primary");
        ctx.font = "bold 9px sans-serif";
        ctx.fillText("DEPOT", X(g.depotStop.x) + 4, Z(g.depotStop.z));
      }
      const b = g.bus;
      const train = g.rail.trains[g.rail.player ?? -1];
      const line = train && g.rail.lines[train.line];
      const p = tram && train && line ? railPoint(line, train.s) : b;
      const fx = Math.sin(p.heading);
      const fz = Math.cos(p.heading);
      ctx.save();
      ctx.translate(
        X(p.x + fx * (tram ? 0 : ORIGIN_AHEAD)),
        Z(p.z + fz * (tram ? 0 : ORIGIN_AHEAD)),
      );
      ctx.rotate(Math.atan2(fz, fx) + Math.PI / 2);
      ctx.fillStyle = col("--foreground");
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(4.5, 5);
      ctx.lineTo(-4.5, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    draw();
    const id = window.setInterval(draw, 150);
    return () => window.clearInterval(id);
  }, [tram]);
  return (
    <canvas
      ref={ref}
      style={{ width: W, height: H }}
      className="block rounded-md"
      aria-label={tram ? "Tram city map" : "City map"}
    />
  );
}
