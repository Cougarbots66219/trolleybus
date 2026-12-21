// One-off preparation of the CAF Urbos tram (see src/assets/models/CREDITS.md): bakes the converted
// FBX into five jointed bodies with separate right-hand door leaves. Run with bun from a folder that
// has @gltf-transform/core installed, then compress with `gltf-transform optimize` and host the result.
import { NodeIO, Document } from "@gltf-transform/core";
import fs from "fs";
const io = new NodeIO();
const src = await io.read("/tmp/urbos/urbos.glb");
const K = 2.65 / 9.32;
const J = [-42.05, -24.1, -6.3, 11.55, 29.3, 47.25];
const SHIFT = J[4] - J[2];
// kept sections as model-x ranges (after shifting the rear part forward-to-back)
const sectionOf = (x) => (x < J[0] ? 0 : x < J[1] ? 1 : x < J[2] ? 2 : x < J[4] ? -1 : x < J[5] ? 3 : 4);
const shiftOf = (sec) => (sec >= 3 ? -SHIFT : 0);
const ends = [-82.28, J[0], J[1], J[2], J[5] - SHIFT, 87.55 - SHIFT];
const total = ends[5] - ends[0], mid = (ends[5] + ends[0]) / 2;
const sections = [0, 1, 2, 3, 4].map((i) => ({ centre: (ends[i] + ends[i + 1]) / 2, length: ends[i + 1] - ends[i] }));
const out = new Document();
const buf = out.createBuffer();
const tex = out.createTexture("urbos").setImage(fs.readFileSync("/tmp/urbos/textures/caf_urbos_100_exterior_baseColor.png")).setMimeType("image/png");
const body = out.createMaterial("body").setBaseColorTexture(tex).setMetallicFactor(0.15).setRoughnessFactor(0.5).setDoubleSided(true);
const glass = out.createMaterial("glass").setBaseColorFactor([0.07, 0.09, 0.11, 1]).setMetallicFactor(0.7).setRoughnessFactor(0.12).setDoubleSided(true);
// gather
const parts = []; // {sec, kind, door?, pos, nor, uv, idx, cx, cz, miny}
let warn = 0;
for (const node of src.getRoot().listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  const W = node.getWorldMatrix();
  let names = [], n = node;
  while (n) { names.push(n.getName()); n = n.getParentNode?.() ?? null; }
  const path = names.join("/");
  for (const prim of mesh.listPrimitives()) {
    const m = prim.getMaterial(), mname = m?.getName() ?? "";
    if (/interior/i.test(mname) || /interior/i.test(names[0]) || /interior/i.test(names[1] ?? "")) continue;
    const P = prim.getAttribute("POSITION"), N = prim.getAttribute("NORMAL"), U = prim.getAttribute("TEXCOORD_0"), I = prim.getIndices();
    const count = P.getCount();
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2);
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, miny = 1e9;
    const det = W[0] * (W[5] * W[10] - W[6] * W[9]) - W[4] * (W[1] * W[10] - W[2] * W[9]) + W[8] * (W[1] * W[6] - W[2] * W[5]);
    for (let i = 0; i < count; i++) {
      const [x, y, z] = P.getElement(i, []);
      const wx = W[0] * x + W[4] * y + W[8] * z + W[12], wy = W[1] * x + W[5] * y + W[9] * z + W[13], wz = W[2] * x + W[6] * y + W[10] * z + W[14];
      pos.set([wx, wy, wz], i * 3);
      minx = Math.min(minx, wx); maxx = Math.max(maxx, wx); minz = Math.min(minz, wz); maxz = Math.max(maxz, wz); miny = Math.min(miny, wy);
      if (N) {
        const [a, b, c] = N.getElement(i, []);
        let nx = W[0] * a + W[4] * b + W[8] * c, ny = W[1] * a + W[5] * b + W[9] * c, nz = W[2] * a + W[6] * b + W[10] * c;
        const l = Math.hypot(nx, ny, nz) || 1, s = det < 0 ? -1 : 1;
        nor.set([(s * nx) / l, (s * ny) / l, (s * nz) / l], i * 3);
      }
      if (U) uv.set(U.getElement(i, []), i * 2);
    }
    const idx = I ? Array.from(I.getArray()) : Array.from({ length: count }, (_, i) => i);
    if (det < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    const cx = (minx + maxx) / 2, sec = sectionOf(cx);
    if (sec < 0) continue;
    for (const j of J) if (minx < j - 3 && maxx > j + 3) { warn++; console.log("spans", path, minx.toFixed(1), maxx.toFixed(1)); }
    const isGlass = m?.getAlphaMode() === "BLEND" || /window/i.test(mname);
    const isDoor = maxx - minx < 5 && names.some((s) => /(^|_)(door|window)_(left|right)/.test(s));
    parts.push({ sec, kind: isGlass ? "glass" : "body", isDoor: isDoor && (minz + maxz) / 2 > 0, pos, nor, uv, idx, cx, cz: (minz + maxz) / 2, miny, minx, maxx, path });
  }
}
console.log("parts", parts.length, "warn", warn);
// door leaves: cluster per section & side
const doorParts = parts.filter((p) => p.isDoor);
console.log("door parts", doorParts.length, "min y", Math.min(...doorParts.map((p) => p.miny)) * K);
const leaves = [];
for (const p of doorParts) {
  const side = p.cz > 0 ? 1 : -1; // +1 = right of travel
  let leaf = leaves.find((l) => l.sec === p.sec && l.side === side && Math.abs(l.cx - p.cx) < 1.3);
  if (!leaf) leaves.push((leaf = { sec: p.sec, side, cx: p.cx, parts: [] }));
  leaf.parts.push(p);
}
for (const l of leaves) {
  const mates = leaves.filter((o) => o !== l && o.sec === l.sec && o.side === l.side && Math.abs(o.cx - l.cx) < 5);
  const mate = mates.sort((a, b) => Math.abs(a.cx - l.cx) - Math.abs(b.cx - l.cx))[0];
  l.slide = mate ? Math.sign(l.cx - mate.cx) : 1;
}
console.log("leaves", leaves.map((l) => `${l.sec}${l.side > 0 ? "R" : "L"}@${l.cx.toFixed(1)}:${l.slide}`).join(" "));
const scene = out.createScene("tram");
const makeMesh = (name, list, sec, origin) => {
  const mesh = out.createMesh(name);
  for (const kind of ["body", "glass"]) {
    const ps = list.filter((p) => p.kind === kind);
    if (!ps.length) continue;
    const n = ps.reduce((a, p) => a + p.pos.length / 3, 0);
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), idx = [];
    let o = 0;
    for (const p of ps) {
      for (let i = 0; i < p.pos.length / 3; i++) {
        const x = p.pos[i * 3] + shiftOf(sec) - origin[0], y = p.pos[i * 3 + 1], z = p.pos[i * 3 + 2] - origin[2];
        // game space: +z ahead (model +x), +x left (model -z)
        pos.set([-z * K, y * K, x * K], (o + i) * 3);
        nor.set([-p.nor[i * 3 + 2], p.nor[i * 3 + 1], p.nor[i * 3]], (o + i) * 3);
        uv.set([p.uv[i * 2], p.uv[i * 2 + 1]], (o + i) * 2);
      }
      for (const i of p.idx) idx.push(i + o);
      o += p.pos.length / 3;
    }
    const prim = out.createPrimitive().setMaterial(kind === "body" ? body : glass)
      .setAttribute("POSITION", out.createAccessor().setType("VEC3").setArray(pos).setBuffer(buf))
      .setAttribute("NORMAL", out.createAccessor().setType("VEC3").setArray(nor).setBuffer(buf))
      .setIndices(out.createAccessor().setType("SCALAR").setArray(new Uint32Array(idx)).setBuffer(buf));
    if (kind === "body") prim.setAttribute("TEXCOORD_0", out.createAccessor().setType("VEC2").setArray(uv).setBuffer(buf));
    mesh.addPrimitive(prim);
  }
  return mesh;
};
let tris = 0;
sections.forEach((s, i) => {
  const node = out.createNode(`section_${i}`);
  scene.addChild(node);
  const fixed = parts.filter((p) => p.sec === i && !p.isDoor);
  tris += parts.filter((p) => p.sec === i).reduce((a, p) => a + p.idx.length / 3, 0);
  node.addChild(out.createNode(`shell_${i}`).setMesh(makeMesh(`shell_${i}`, fixed, i, [s.centre, 0, 0])));
  leaves.filter((l) => l.sec === i).forEach((l, k) => {
    const cx = l.cx + shiftOf(i);
    const cz = l.parts.reduce((a, p) => a + p.cz, 0) / l.parts.length;
    const leaf = out.createNode(`door_${l.side > 0 ? "R" : "L"}_${l.slide > 0 ? "fwd" : "back"}_${i}_${k}`)
      .setMesh(makeMesh(`door_${i}_${k}`, l.parts, i, [cx, 0, cz]))
      .setTranslation([-cz * K, 0, (cx - s.centre) * K]);
    node.addChild(leaf);
  });
});
console.log("tris", tris, "length m", total * K);
console.log("SECTIONS", JSON.stringify(sections.map((s) => [+((s.centre - mid) * K).toFixed(3), +(s.length * K).toFixed(3)])));
const ys = parts.map((p) => Math.max(...Array.from({ length: p.pos.length / 3 }, (_, i) => p.pos[i * 3 + 1])));
console.log("top m", Math.max(...ys) * K, "bottom m", Math.min(...parts.map((p) => p.miny)) * K);
await io.write("/tmp/urbos/tram-raw.glb", out);
