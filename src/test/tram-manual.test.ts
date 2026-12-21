import { describe, it, expect } from "vitest";
import { createRail, driveTrain, railPoint, railHeight, RAIL_SURFACE, stepRail, TRAM_FINES, selectTrainGear, trainDoors, trainStop } from "@/game/sim/rail";
import { lightAhead, RED, signalOffset, SIGNAL_WINDOWS, VEHICLE_HALF } from "@/game/sim/signals";

const power = { throttle: 1, brake: 0, steer: 0, handbrake: false };
function player() {
  const r = createRail(); driveTrain(r, 0);
  const t = r.trains[r.player!]!, l = r.lines[0]!;
  r.trains = [t]; r.player = 0;
  return { r, t, l };
}
describe("manual tram and safety fines", () => {
  it.each([2, 20])("recovers a missed stop once after reversing and serving it, with earnings %s", (earnings) => {
    const { r, t, l } = player();
    const st = l.stations[t.next]!;
    const next = (t.next + 1) % l.stations.length;
    t.s = st.s + 5.8; t.v = 10; t.earnings = earnings;
    stepRail(r, power, 0.1, 0);
    t.v = 0;
    expect(selectTrainGear(r, -1)).toBe(true);
    expect(trainStop(l, t)).toBe(st);
    // The tram actually travels backwards into the six-metre service window.
    for (let i = 0; i < 15; i++) stepRail(r, power, 0.1, 0);
    expect(t.s).toBeLessThan(st.s + 6);
    t.v = 0; st.waiting = 0;
    expect(trainDoors(r)).toBe(true);
    expect(t.missed).toBe(1); // Opening alone does not refund the fine.
    expect(trainDoors(r)).toBe(false);
    stepRail(r, { ...power, throttle: 0 }, 5.1, 0);
    expect(trainDoors(r)).toBe(true);
    expect(t.missed).toBe(0); expect(t.fines).toBe(0);
    expect(t.earnings).toBe(earnings); expect(t.served).toBe(1);
    expect(t.next).toBe(next); expect(t.missedStops).toEqual([]);
    expect(trainDoors(r)).toBe(false); expect(t.earnings).toBe(earnings);
  });
  it("keeps a missed final stop recoverable and preserves unrelated fines", () => {
    const { r, t, l } = player();
    t.goal = 1; t.fines = 10; t.earnings = 30;
    const st = l.stations[t.next]!;
    t.s = st.s + 5.8; t.v = 10;
    stepRail(r, power, 0.1, 0);
    expect(t.complete).toBe(false);
    t.v = 0; selectTrainGear(r, -1); t.s = st.s; st.waiting = 0;
    expect(trainDoors(r)).toBe(true);
    stepRail(r, { ...power, throttle: 0 }, 5.1, 0);
    trainDoors(r);
    expect(t.complete).toBe(true); expect(t.fines).toBe(10); expect(t.earnings).toBe(30);
  });
  it("charges $5 once for missing a stop, moves guidance forward and never makes earnings negative", () => {
    const { r,t,l } = player();
    const st = l.stations[t.next]!;
    t.s = st.s + 5.8; t.v = 10; t.earnings = 2;
    const next = t.next;
    stepRail(r,power,0.1,0);
    expect(t.s).toBeGreaterThan(st.s+6);
    expect(t.missed).toBe(1); expect(t.fines).toBe(5); expect(t.earnings).toBe(0);
    expect(t.next).toBe((next+1)%l.stations.length); expect(t.served).toBe(0);
    stepRail(r,power,0.1,0); expect(t.fines).toBe(5);
  });
  it("charges $10 once per collision without automatically braking the player's tram", () => {
    const {r,t,l}=player();
    t.s=l.stations.find(st=>railHeight(l,st.s)===RAIL_SURFACE)!.s;
    t.v=5;t.earnings=20;
    const p=railPoint(l,t.s), hazards=[{x:p.x,z:p.z,r:2}];
    stepRail(r,power,0.1,0,undefined,hazards);
    expect(t.v).toBeGreaterThan(5);expect(t.fines).toBe(10);expect(t.earnings).toBe(10);
    stepRail(r,power,0.1,0,undefined,hazards);expect(t.fines).toBe(10);
  });
  it("charges $5 when the front crosses a red light, not repeatedly inside the crossing", () => {
    const {r,t,l}=player();
    let found=false;
    for(let s=0;s<l.length&&!found;s+=0.2){
      const front=railPoint(l,s+38.17/2);
      if(front.y!==RAIL_SURFACE)continue;
      const fx=Math.sin(front.heading),fz=Math.cos(front.heading);
      const light=lightAhead(front.x,front.z,fx,fz,0,false);
      if(!light?.crossing||light.dist<0.1||light.dist>0.4)continue;
      const clock=SIGNAL_WINDOWS.yellow[1]+0.1+(Math.abs(fz)>Math.abs(fx)?0:VEHICLE_HALF)-signalOffset(light.crossing.x,light.crossing.z);
      if(lightAhead(front.x,front.z,fx,fz,clock,false)?.state!==RED)continue;
      t.s=s;t.v=8;t.earnings=20;t.next=l.stations.findIndex(st=>st.s>s+100);
      stepRail(r,power,0.1,clock);expect(t.fines).toBe(TRAM_FINES.red);expect(t.earnings).toBe(15);
      stepRail(r,power,0.1,clock);expect(t.fines).toBe(5);found=true;
    }
    expect(found).toBe(true);
  });
  it("adds spaced northwest K platforms without moving the transit-center calls", () => {
    const k=createRail().lines[1]!;
    for(const name of ["Broadway & Houston St","Lexington Av & Houston St","Market St & 5th Av"]) {
      const st=k.stations.find(st=>st.name===name)!;
      expect(st).toBeDefined();
      const p=railPoint(k,st.s);
      expect(p.x).toBeLessThan(-3800);expect(p.z).toBeLessThan(-400);
    }
  });
});