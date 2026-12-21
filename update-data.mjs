// Copie des lieux de la métropole de Bordeaux depuis OpenStreetMap vers des
// fichiers JSON (données publiques, aucune donnée personnelle).
// Une seule requête par zone (9 au total) pour ménager les serveurs publics.
import fs from "node:fs";
import { spawn } from "node:child_process";
import readline from "node:readline";
const OUT = process.env.OUT || "data";
const PAUSE = Number(process.env.PAUSE_MS ?? 10000);
const BO = Number(process.env.BACKOFF_MS ?? 20000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EP = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const S0 = 44.72, W0 = -0.80, N0 = 44.99, E0 = -0.40, ROWS = 3, COLS = 3;
const today = new Date().toISOString().slice(0, 10);
const T0 = Date.now(), LIMIT = 100 * 60 * 1000;

const mfail = new Map();
async function post(q, label, ok = (j) => (j.elements || []).length > 0, tries = 4) {
  let heavy = false;
  for (let t = 0; t < tries; t++) {
    heavy = false;
    for (const u of EP) {
      if (Date.now() - T0 > LIMIT) throw new Error("délai dépassé");
      if ((mfail.get(u) || 0) >= 5 && EP.some((x) => (mfail.get(x) || 0) < 5)) continue;
      try {
        const r = await fetch(u, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "data=" + encodeURIComponent(q),
          signal: AbortSignal.timeout(300000),
        });
        if (r.ok) {
          const j = await r.json();
          if (j.remark && /error|timed out|out of memory/i.test(j.remark)) { heavy = true; throw new Error(j.remark.slice(0, 80)); }
          if (!ok(j)) { heavy = true; throw new Error("réponse vide ou incomplète"); }
          mfail.set(u, 0);
          return j;
        }
        mfail.set(u, (mfail.get(u) || 0) + 1);
        console.log("  " + label + " : réponse", r.status, "de", u.split("/")[2]);
        const ra = Number(r.headers.get("retry-after"));
        if (ra > 0) await sleep(Math.min(ra, 120) * 1000);
      } catch (e) {
        mfail.set(u, (mfail.get(u) || 0) + 1);
        if (e.name === "TimeoutError") heavy = true;
        console.log("  " + label + " : échec", u.split("/")[2], e.message);
      }
    }
    console.log("  " + label + " : nouvel essai dans", Math.round((BO * (t + 1)) / 1000), "s");
    await sleep(BO * (t + 1));
  }
  throw new Error("Overpass indisponible" + (heavy ? " (réponse trop lourde ou vide)" : ""));
}

const SL = { ph: "Pharmacie", md: "Médecin", de: "Dentiste", ho: "Hôpital ou clinique", au: "Autre soin" };
const SC = { ph: "Pharmacies", md: "Médecins", de: "Dentistes", ho: "Hôpitaux et cliniques", au: "Autres soins" };
function saType(t) {
  const a = t.amenity, h = t.healthcare;
  if (a === "pharmacy") return "ph";
  if (a === "doctors" || h === "doctor") return "md";
  if (a === "dentist" || h === "dentist") return "de";
  if (a === "hospital" || a === "clinic" || h === "hospital" || h === "clinic") return "ho";
  return "au";
}
const F = "Épicerie fine & caves", G = "Garages & auto", M = "Mode", B = "Coiffure & beauté", H = "Maison & bricolage", T = "High-tech", L = "Loisirs", V = "Services";
// tag OSM : [type affiché, sous-catégorie]
const SHOP = {
  bakery: ["Boulangerie", "Boulangeries"], pastry: ["Pâtisserie", "Boulangeries"], butcher: ["Boucherie", "Boucheries"], seafood: ["Poissonnerie", "Poissonneries"],
  greengrocer: ["Primeur", "Primeurs"], supermarket: ["Supermarché", "Supermarchés"], convenience: ["Supérette", "Supermarchés"],
  cheese: ["Fromagerie", F], wine: ["Cave à vin", F], alcohol: ["Caviste", F], beverages: ["Boissons", F], deli: ["Traiteur", F], chocolate: ["Chocolaterie", F], confectionery: ["Confiserie", F], tea: ["Boutique de thé", F], coffee: ["Boutique de café", F],
  car_repair: ["Garage", G], car: ["Concession automobile", G], tyres: ["Pneus", G], car_parts: ["Pièces auto", G], motorcycle: ["Moto", G],
  clothes: ["Vêtements", M], shoes: ["Chaussures", M], bag: ["Maroquinerie", M], jewelry: ["Bijouterie", M], boutique: ["Boutique", M], fashion_accessories: ["Accessoires", M],
  hairdresser: ["Coiffeur", B], barber: ["Barbier", B], beauty: ["Institut de beauté", B], cosmetics: ["Cosmétiques", B], perfumery: ["Parfumerie", B],
  doityourself: ["Bricolage", H], hardware: ["Quincaillerie", H], furniture: ["Meubles", H], houseware: ["Arts de la table", H], garden_centre: ["Jardinerie", H], interior_decoration: ["Décoration", H], kitchen: ["Cuisines", H], bed: ["Literie", H],
  electronics: ["Électronique", T], computer: ["Informatique", T], mobile_phone: ["Téléphonie", T], hifi: ["Hi-fi", T], video_games: ["Jeux vidéo", T],
  florist: ["Fleuriste", "Fleuristes"],
  books: ["Librairie", L], stationery: ["Papeterie", L], toys: ["Jouets", L], games: ["Jeux", L], sports: ["Sport", L], bicycle: ["Vélos", L], music: ["Musique", L], musical_instrument: ["Instruments", L], art: ["Art", L], gift: ["Cadeaux", L],
  dry_cleaning: ["Pressing", V], laundry: ["Laverie", V], optician: ["Opticien", V], pet: ["Animalerie", V], tobacco: ["Tabac", V], locksmith: ["Serrurier", V], travel_agency: ["Agence de voyage", V],
};
const inn = (v, list) => list.includes(v);

// parts : filtres Overpass ; match : même règle côté JavaScript ; ty : type affiché ; k : icône ; s : sous-catégorie
const CATS = {
  shop: { parts: ['["shop"~"^(' + Object.keys(SHOP).join("|") + ')$"]'],
    match: (t) => Object.prototype.hasOwnProperty.call(SHOP, t.shop), ty: (t) => SHOP[t.shop][0], k: (t) => t.shop, s: (t) => SHOP[t.shop][1] },
  resto: { parts: ['["amenity"~"^(restaurant|fast_food)$"]'], match: (t) => inn(t.amenity, ["restaurant", "fast_food"]),
    ty: (t) => (t.amenity === "fast_food" ? "Fast-food" : "Restaurant"), k: (t) => (t.amenity === "fast_food" ? "fastfood" : "resto"), s: (t) => (t.amenity === "fast_food" ? "Fast-foods" : "Restaurants") },
  bars: { parts: ['["amenity"~"^(bar|pub)$"]'], match: (t) => inn(t.amenity, ["bar", "pub"]), ty: () => "Bar", k: (t) => t.amenity },
  club: { parts: ['["amenity"="nightclub"]'], match: (t) => t.amenity === "nightclub", ty: () => "Boîte de nuit", k: () => "club" },
  culture: { parts: ['["amenity"~"^(cinema|theatre|arts_centre)$"]', '["tourism"~"^(museum|gallery)$"]'],
    match: (t) => inn(t.amenity, ["cinema", "theatre", "arts_centre"]) || inn(t.tourism, ["museum", "gallery"]),
    ty: (t) => ({ cinema: "Cinéma", theatre: "Théâtre", arts_centre: "Centre d’art" }[t.amenity]) || (t.tourism === "museum" ? "Musée" : t.tourism === "gallery" ? "Galerie" : "Lieu culturel"), k: (t) => t.amenity || t.tourism },
  family: { parts: ['["leisure"="playground"]["name"]', '["tourism"~"^(zoo|aquarium|theme_park)$"]', '["leisure"="water_park"]'],
    match: (t) => (t.leisure === "playground" && !!t.name) || inn(t.tourism, ["zoo", "aquarium", "theme_park"]) || t.leisure === "water_park",
    ty: (t) => t.leisure === "playground" ? "Aire de jeux" : t.tourism === "zoo" ? "Zoo" : t.tourism === "aquarium" ? "Aquarium" : t.tourism === "theme_park" ? "Parc d’attractions" : "Parc aquatique",
    k: (t) => t.leisure === "playground" ? "playground" : (t.tourism || t.leisure) },
  friends: { parts: ['["leisure"~"^(bowling_alley|escape_game|miniature_golf|amusement_arcade|trampoline_park)$"]'],
    match: (t) => inn(t.leisure, ["bowling_alley", "escape_game", "miniature_golf", "amusement_arcade", "trampoline_park"]),
    ty: (t) => ({ bowling_alley: "Bowling", escape_game: "Escape game", miniature_golf: "Mini-golf", amusement_arcade: "Salle de jeux", trampoline_park: "Parc de trampolines" }[t.leisure]) || "Loisir", k: (t) => t.leisure },
  walks: { parts: ['["leisure"~"^(park|nature_reserve|garden)$"]["name"]', '["natural"="wood"]["name"]', '["leisure"="dog_park"]'],
    match: (t) => (inn(t.leisure, ["park", "nature_reserve", "garden"]) && !!t.name) || (t.natural === "wood" && !!t.name) || t.leisure === "dog_park",
    ty: (t) => t.leisure === "dog_park" ? "Parc canin" : t.natural === "wood" ? "Forêt ou bois" : t.leisure === "nature_reserve" ? "Réserve naturelle" : t.leisure === "garden" ? "Jardin" : "Parc", k: (t) => t.natural === "wood" ? "wood" : t.leisure },
  health: { parts: ['["amenity"~"^(doctors|dentist|pharmacy|hospital|clinic)$"]', '["healthcare"~"^(doctor|dentist|physiotherapist|laboratory|optometrist|psychotherapist|midwife|podiatrist|speech_therapist|blood_donation|hospital|clinic)$"]'],
    match: (t) => inn(t.amenity, ["doctors", "dentist", "pharmacy", "hospital", "clinic"]) || inn(t.healthcare, ["doctor", "dentist", "physiotherapist", "laboratory", "optometrist", "psychotherapist", "midwife", "podiatrist", "speech_therapist", "blood_donation", "hospital", "clinic"]),
    ty: (t) => SL[saType(t)], k: (t) => saType(t), s: (t) => SC[saType(t)] },
  park: { parts: ['["amenity"="parking"]["parking"~"^(multi-storey|underground)$"]', '["amenity"="parking"]["park_ride"]'],
    match: (t) => t.amenity === "parking" && (inn(t.parking, ["multi-storey", "underground"]) || t.park_ride !== undefined), ty: () => "Parking", k: () => "park" },
  taxi: { parts: ['["amenity"="taxi"]'], match: (t) => t.amenity === "taxi", ty: () => "Station de taxis", k: () => "taxi" },
  fuel: { parts: ['["amenity"="fuel"]'], match: (t) => t.amenity === "fuel", ty: () => "Station-service", k: () => "fuel" },
  toilets: { parts: ['["amenity"="toilets"]'], match: (t) => t.amenity === "toilets" && !inn(t.access, ["private", "no"]), ty: () => "Toilettes publiques", k: () => "toilets" },
  ev: { parts: ['["amenity"="charging_station"]'], match: (t) => t.amenity === "charging_station", ty: () => "Borne de recharge", k: () => "ev" },
  train: { parts: ['["railway"~"^(station|halt)$"]["name"]["station"!="subway"]'], match: (t) => inn(t.railway, ["station", "halt"]) && !!t.name && t.station !== "subway", ty: () => "Gare ou halte", k: () => "train" },
  ferry: { parts: ['["amenity"="ferry_terminal"]'], match: (t) => t.amenity === "ferry_terminal", ty: () => "Embarcadère", k: () => "ferry" },
};
const SOCK = { type2: "Type 2", type2_combo: "CCS", chademo: "CHAdeMO", type1: "Type 1", schuko: "Prise domestique", typee: "Prise domestique" };
function sockets(t) {
  return Object.keys(SOCK).map((k) => { const v = t["socket:" + k]; return v && v !== "0" ? SOCK[k] + (/^\d+$/.test(v) && v !== "1" ? " ×" + v : "") : ""; }).filter(Boolean).join(", ");
}

function cells() {
  const out = [], dl = (N0 - S0) / ROWS, dn = (E0 - W0) / COLS;
  for (let i = 0; i < ROWS; i++) for (let j = 0; j < COLS; j++)
    out.push([S0 + i * dl, W0 + j * dn, S0 + (i + 1) * dl, W0 + (j + 1) * dn].map((v) => v.toFixed(5)).join(","));
  return out;
}

function compact(e, c) {
  const t = e.tags || {}, p = e.center || e;
  if (p.lat == null || p.lon == null) return null;
  const ad = [((t["addr:housenumber"] || "") + " " + (t["addr:street"] || "")).trim(), t["addr:city"] || ""].filter(Boolean).join(", ");
  const o = { i: e.type[0] + e.id, la: +p.lat.toFixed(6), lo: +p.lon.toFixed(6), t: c.ty(t) };
  const v = cityOf(p.lat, p.lon);
  if (v) o.v = v;
  const add = (k, v) => { if (v) o[k] = v; };
  add("n", t.name); add("k", c.k && c.k(t)); add("s", c.s && c.s(t));
  add("c", t.cuisine); add("p", t.capacity); add("f", t.fee); add("o", t.operator);
  add("tel", t.phone || t["contact:phone"]); add("w", t.website || t["contact:website"]);
  add("h", t.opening_hours); add("r", t.park_ride); add("a", ad); add("b", t.brand || t.operator); add("wc", t.wheelchair); if (t.amenity === "charging_station") add("e", sockets(t));
  return o;
}

fs.mkdirSync(OUT, { recursive: true });
const problems = [];
let written = 0;
function problem(msg) { problems.push(msg); console.log("::warning::" + msg); }
// ---- Lignes TBM (GTFS officiel) : tram, bus de nuit, bateau, scolaire ----
const GTFS_URL = "https://bdx.mecatran.com/utw/ws/gtfsfeed/static/bordeaux?apiKey=opendata-bordeaux-metropole-flux-gtfs-rt";
function csvLine(l) {
  const o = []; let c = "", q = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i];
    if (q) { if (ch === '"') { if (l[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { o.push(c); c = ""; }
    else c += ch;
  }
  o.push(c);
  return o;
}
async function eachRow(zip, name, fn) {
  const p = spawn("unzip", ["-p", zip, name]);
  p.on("error", () => {});
  const rl = readline.createInterface({ input: p.stdout, crlfDelay: Infinity });
  let h = null;
  for await (const line of rl) {
    if (!line) continue;
    if (!h) { h = csvLine(line.replace(/^\uFEFF/, "")).map((x) => x.trim()); continue; }
    const v = csvLine(line), o = {};
    for (let i = 0; i < h.length; i++) o[h[i]] = v[i];
    fn(o);
  }
}
function routeKind(r) {
  const sn = (r.route_short_name || "").trim(), all = sn + " " + (r.route_long_name || "") + " " + (r.route_desc || ""), ty = Number(r.route_type);
  if (ty === 0) return "tram";
  if (ty === 4) return "boat";
  if (ty === 712 || /scol/i.test(all) || /^sc?\s?\d+$/i.test(sn)) return "school";
  if (/nuit|night|noctambus/i.test(all) || /^n\s?\d+$/i.test(sn)) return "night";
  if (/^bat\s?\d*$/i.test(sn) || /bateau|fluvial|batcub/i.test(all)) return "boat";
  return "bus";
}
async function gtfsFile() {
  if (process.env.GTFS_FILE) return process.env.GTFS_FILE;
  const r = await fetch(GTFS_URL, { signal: AbortSignal.timeout(600000) });
  if (!r.ok) throw new Error("GTFS HTTP " + r.status);
  const f = "/tmp/tbm-gtfs.zip";
  fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  return f;
}
async function buildLines(zip) {
  const SEP = "\u0001", special = new Set(["tram", "night", "boat", "school"]), routes = new Map();
  await eachRow(zip, "routes.txt", (o) => routes.set(o.route_id, { id: o.route_id, s: (o.route_short_name || "").trim(), l: (o.route_long_name || "").trim(), t: Number(o.route_type), c: (o.route_color || "").trim(), k: routeKind(o) }));
  const tripRoute = new Map(), shapeCount = new Map();
  await eachRow(zip, "trips.txt", (o) => {
    const r = routes.get(o.route_id);
    if (!r || !special.has(r.k)) return;
    tripRoute.set(o.trip_id, o.route_id);
    if (o.shape_id) { const key = [o.route_id, o.direction_id || "0", o.shape_id].join(SEP); shapeCount.set(key, (shapeCount.get(key) || 0) + 1); }
  });
  const best = new Map();
  for (const [key, n] of shapeCount) {
    const [rid, dir, sid] = key.split(SEP), k = rid + SEP + dir;
    if (!best.has(k) || best.get(k).n < n) best.set(k, { rid, sid, n });
  }
  const wanted = new Map();
  for (const b of best.values()) wanted.set(b.sid, b.rid);
  const pts = new Map();
  await eachRow(zip, "shapes.txt", (o) => {
    if (!wanted.has(o.shape_id)) return;
    let a = pts.get(o.shape_id); if (!a) { a = []; pts.set(o.shape_id, a); }
    a.push([Number(o.shape_pt_sequence), Number(o.shape_pt_lat), Number(o.shape_pt_lon)]);
  });
  const simplify = (a) => { a.sort((x, y) => x[0] - y[0]); const out = []; let last = null; for (const p of a) { if (!last || Math.hypot((p[1] - last[0]) * 111000, (p[2] - last[1]) * 79000) > 8) { out.push([+p[1].toFixed(5), +p[2].toFixed(5)]); last = [p[1], p[2]]; } } return out; };
  const rstops = new Map();
  await eachRow(zip, "stop_times.txt", (o) => {
    const rid = tripRoute.get(o.trip_id); if (!rid) return;
    let s = rstops.get(rid); if (!s) { s = new Set(); rstops.set(rid, s); }
    s.add(o.stop_id);
  });
  const coords = new Map();
  await eachRow(zip, "stops.txt", (o) => coords.set(o.stop_id, [Number(o.stop_lat), Number(o.stop_lon), (o.stop_name || "").trim()]));
  const stops = [], sidx = new Map(), out = [];
  for (const r of routes.values()) {
    if (!special.has(r.k)) continue;
    const sh = []; for (const b of best.values()) if (b.rid === r.id && pts.has(b.sid)) sh.push(simplify(pts.get(b.sid)));
    const st = [];
    for (const id of rstops.get(r.id) || []) {
      const c = coords.get(id); if (!c || Number.isNaN(c[0])) continue;
      if (!sidx.has(id)) { sidx.set(id, stops.length); stops.push([+c[0].toFixed(5), +c[1].toFixed(5), c[2]]); }
      st.push(sidx.get(id));
    }
    out.push({ id: r.id, s: r.s, l: r.l, t: r.t, c: r.c, k: r.k, sh, st });
  }
  const others = [...new Set([...routes.values()].filter((r) => r.k === "bus").map((r) => r.s || r.l))].sort((a, b) => a.localeCompare(b, "fr", { numeric: true }));
  return { u: today, routes: out, stops, others };
}
console.log("Lignes TBM (GTFS)");
try {
  const lines = await buildLines(await gtfsFile());
  fs.writeFileSync(OUT + "/lines.json", JSON.stringify(lines));
  console.log("  ", lines.routes.length, "lignes (tram, nuit, bateau, scolaire),", lines.stops.length, "arrêts");
} catch (e) {
  console.log("  ÉCHEC lignes", e.message);
  problem("Lignes TBM non copiées : " + e.message);
}
// Trois groupes de catégories par zone : des requêtes plus légères, donc moins de refus des serveurs publics.
const GROUPS = [
  ["shop", "resto", "bars", "club", "culture"],
  ["family", "friends", "walks", "health"],
  ["park", "taxi", "fuel", "toilets", "ev", "train", "ferry"],
];
const store = Object.fromEntries(Object.keys(CATS).map((k) => [k, new Map()]));
const bad = Object.fromEntries(Object.keys(CATS).map((k) => [k, 0]));
// ---- Communes : chaque lieu reçoit le nom de sa commune (limites administratives OpenStreetMap) ----
let COMMUNES = [];
function ringsOf(rel) {
  const key = (p) => p[0].toFixed(6) + "," + p[1].toFixed(6);
  const pool = (rel.members || []).filter((m) => m.type === "way" && m.role !== "inner" && m.geometry && m.geometry.length > 1).map((m) => m.geometry.map((g) => [g.lat, g.lon]));
  const rings = [];
  while (pool.length) {
    let cur = pool.pop().slice(), grew = true;
    while (grew && key(cur[0]) !== key(cur[cur.length - 1])) {
      grew = false;
      for (let i = 0; i < pool.length; i++) {
        const w = pool[i], a = key(w[0]), b = key(w[w.length - 1]), c0 = key(cur[0]), c1 = key(cur[cur.length - 1]);
        if (a === c1) cur = cur.concat(w.slice(1));
        else if (b === c1) cur = cur.concat(w.slice().reverse().slice(1));
        else if (b === c0) cur = w.slice(0, -1).concat(cur);
        else if (a === c0) cur = w.slice().reverse().slice(0, -1).concat(cur);
        else continue;
        pool.splice(i, 1); grew = true; break;
      }
    }
    rings.push(cur);
  }
  return rings;
}
function inRing(la, lo, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i], [yj, xj] = ring[j];
    if (yi > la !== yj > la && lo < ((xj - xi) * (la - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function cityOf(la, lo) {
  for (const c of COMMUNES) {
    if (la < c.b[0] || la > c.b[2] || lo < c.b[1] || lo > c.b[3]) continue;
    if (c.rings.some((r) => inRing(la, lo, r))) return c.n;
  }
  return "";
}
console.log("Communes");
try {
  const j = await post('[out:json][timeout:200];rel["boundary"="administrative"]["admin_level"="8"](44.65,-0.90,45.05,-0.30);out geom;', "communes");
  COMMUNES = (j.elements || []).filter((e) => e.tags && e.tags.name && e.members).map((e) => {
    const rings = ringsOf(e), pts = rings.flat();
    return { n: e.tags.name, rings, b: [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))] };
  }).filter((c) => c.rings.length);
  console.log("  ", COMMUNES.length, "communes");
} catch (e) {
  console.log("  ÉCHEC communes", e.message, "(les lieux seront copiés sans ville)");
  problem("Communes non récupérées : les lieux seront sans ville (" + e.message + ")");
}
const zones = cells();
const ORDER = [4, 1, 3, 5, 7, 0, 2, 6, 8]; // le centre d'abord
async function runJob(box, g, label, strict) {
  const parts = GROUPS[g].flatMap((k) => CATS[k].parts);
  const q = "[out:json][timeout:300];(" + parts.map((x) => "nw" + x + "(" + box + ");").join("") + ");out center tags;";
  const j = await post(q, label, strict ? undefined : () => true);
  for (const e of j.elements || []) {
    const t = e.tags || {};
    for (const k of GROUPS[g]) {
      const c = CATS[k];
      if (!c.match(t)) continue;
      const o = compact(e, c);
      if (o && !store[k].has(o.i)) store[k].set(o.i, o);
    }
  }
  console.log("   ok :", (j.elements || []).length, "éléments");
}
// Retourne le nombre de morceaux de zone manquants. Une zone trop lourde est découpée en 4 (une seule fois).
async function runBox(box, g, depth, label) {
  try {
    console.log(label);
    await runJob(box, g, label, depth === 0);
    return 0;
  } catch (e) {
    if (depth >= 1 || !/trop lourde/.test(e.message)) { console.log("  ÉCHEC", label, e.message); return 1; }
    console.log("  découpage en 4 :", label);
    const [s0, w0, n0, e0] = box.split(",").map(Number), ms = (s0 + n0) / 2, mw = (w0 + e0) / 2;
    const subs = [[s0, w0, ms, mw], [s0, mw, ms, e0], [ms, w0, n0, mw], [ms, mw, n0, e0]];
    let f = 0;
    for (let i = 0; i < 4; i++) f += await runBox(subs[i].map((v) => v.toFixed(5)).join(","), g, depth + 1, label + "." + (i + 1));
    return f;
  }
}
let todo = [];
for (const z of ORDER) for (let g = 0; g < GROUPS.length; g++) todo.push([z, g]);
for (let pass = 0; pass < 2 && todo.length; pass++) {
  if (pass) {
    console.log(todo.length + " zone(s) à refaire dans quelques minutes");
    await sleep(PAUSE * 18);
  }
  const next = [];
  for (const [z, g] of todo) {
    const f = await runBox(zones[z], g, 0, "zone " + (z + 1) + "/" + zones.length + ", groupe " + (g + 1) + "/" + GROUPS.length);
    if (f) next.push([z, g]);
    await sleep(PAUSE);
  }
  todo = next;
}
for (const [z, g] of todo) for (const k of GROUPS[g]) bad[k]++;
for (const [k, m] of Object.entries(store)) {
  const file = OUT + "/" + k + ".json", items = [...m.values()];
  let prevN = 0;
  try { prevN = JSON.parse(fs.readFileSync(file, "utf8")).items.length; } catch { prevN = 0; }
  if (bad[k] === 0 && items.length > 0) {
    fs.writeFileSync(file, JSON.stringify({ u: today, n: items.length, items }));
    written++;
    console.log(k, ":", items.length, "lieux");
  } else if (prevN === 0 && items.length > 0) {
    fs.writeFileSync(file, JSON.stringify({ u: today, n: items.length, partial: true, items }));
    written++;
    console.log(k, ":", items.length, "lieux (copie PARTIELLE : " + bad[k] + " zone(s) manquante(s))");
    problem(k + " : copie partielle (" + bad[k] + " zone(s) manquante(s))");
  } else {
    console.log(k, ": copie précédente conservée (" + bad[k] + " zone(s) en échec, " + items.length + " lieux reçus)");
    problem(k + " : copie précédente conservée (" + bad[k] + " zone(s) en échec)");
  }
}
if (todo.length) problem(todo.length + " zone(s) n'ont pas pu être récupérées auprès des serveurs OpenStreetMap");

console.log("\n=== RÉSUMÉ ===");
console.log(written + " catégorie(s) enregistrée(s).");
console.log(problems.length ? problems.length + " point(s) d'attention :" : "Tout est copié, rien à signaler.");
problems.forEach((x) => console.log(" - " + x));
if (!written) process.exitCode = 1; // rouge seulement si rien n'a pu être enregistré
