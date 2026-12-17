// Where the driver's wire-camera screen sits, in CSS pixels from the bottom-left of the game view.
// The 3D view draws the picture and the HUD draws the frame, so both read it from here.
export function wireCamRect(width: number, height: number, touch: boolean): { x: number; y: number; w: number; h: number } {
  const w = Math.round(Math.min(300, width * 0.28));
  const h = Math.round(w * 0.6);
  const y = Math.min(touch ? 132 : 16, Math.max(0, height - h));
  return { x: Math.round((width - w) / 2), y, w, h };
}

export const isTouch = () => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
