// Nuvio / Stremio-compatible addon: "New Release" + filter negara (country)
// Butuh Node.js 18+ dan TMDB API key (gratis di themoviedb.org)
// Jalankan: TMDB_API_KEY=xxxx node server.js

const http = require("http");

const TMDB_KEY = process.env.TMDB_API_KEY;
const PORT = process.env.PORT || 7000;
const PAGE_SIZE = 20;

// Nama tampil di filter -> kode negara ISO 3166-1
const COUNTRIES = {
  "Indonesia": "ID",
  "Amerika Serikat": "US",
  "Korea Selatan": "KR",
  "Jepang": "JP",
  "China": "CN",
  "Hong Kong": "HK",
  "Taiwan": "TW",
  "India": "IN",
  "Thailand": "TH",
  "Filipina": "PH",
  "Malaysia": "MY",
  "Vietnam": "VN",
  "Inggris": "GB",
  "Prancis": "FR",
  "Jerman": "DE",
  "Spanyol": "ES",
  "Italia": "IT",
  "Turki": "TR",
  "Meksiko": "MX",
  "Brasil": "BR",
  "Australia": "AU",
  "Kanada": "CA",
};
const COUNTRY_NAMES = Object.keys(COUNTRIES);

const manifest = {
  id: "community.nuvio.newrelease",
  version: "1.0.0",
  name: "New Release",
  description: "Rilisan terbaru film & serial dengan filter negara asal.",
  resources: ["catalog"],
  types: ["movie", "series"],
  idPrefixes: ["tt"],
  catalogs: [
    {
      type: "movie",
      id: "new-release-movie",
      name: "New Release",
      extra: [
        { name: "genre", options: COUNTRY_NAMES, isRequired: false },
        { name: "skip", isRequired: false },
      ],
    },
    {
      type: "series",
      id: "new-release-series",
      name: "New Release",
      extra: [
        { name: "genre", options: COUNTRY_NAMES, isRequired: false },
        { name: "skip", isRequired: false },
      ],
    },
  ],
};

// ---------- cache sederhana ----------
const cache = new Map();
function getCache(key) {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.val;
  cache.delete(key);
  return null;
}
function setCache(key, val, ttlMs) {
  cache.set(key, { val, exp: Date.now() + ttlMs });
}

// ---------- TMDB ----------
async function tmdb(path, params = {}) {
  const url = new URL("https://api.themoviedb.org/3" + path);
  url.searchParams.set("api_key", TMDB_KEY);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`TMDB ${res.status}`);
  return res.json();
}

async function getImdbId(type, tmdbId) {
  const key = `imdb:${type}:${tmdbId}`;
  const cached = getCache(key);
  if (cached !== null) return cached;
  try {
    const data = await tmdb(`/${type === "movie" ? "movie" : "tv"}/${tmdbId}/external_ids`);
    const id = data.imdb_id || "";
    setCache(key, id, 7 * 24 * 3600 * 1000);
    return id;
  } catch {
    return "";
  }
}

async function buildCatalog(type, countryName, skip) {
  const code = COUNTRIES[countryName];
  const page = Math.floor(skip / PAGE_SIZE) + 1;
  const key = `cat:${type}:${code || "all"}:${page}`;
  const cached = getCache(key);
  if (cached) return cached;

  const today = new Date().toISOString().slice(0, 10);
  const isMovie = type === "movie";
  const params = {
    page,
    include_adult: "false",
    language: "en-US",
    sort_by: isMovie ? "primary_release_date.desc" : "first_air_date.desc",
  };
  if (isMovie) params["primary_release_date.lte"] = today;
  else params["first_air_date.lte"] = today;
  if (code) params.with_origin_country = code;

  const data = await tmdb(isMovie ? "/discover/movie" : "/discover/tv", params);
  const items = (data.results || []).filter((r) => r.poster_path);

  const metas = (
    await Promise.all(
      items.map(async (r) => {
        const imdb = await getImdbId(type, r.id);
        if (!imdb) return null;
        const date = isMovie ? r.release_date : r.first_air_date;
        return {
          id: imdb,
          type,
          name: isMovie ? r.title : r.name,
          poster: "https://image.tmdb.org/t/p/w500" + r.poster_path,
          background: r.backdrop_path
            ? "https://image.tmdb.org/t/p/w1280" + r.backdrop_path
            : undefined,
          description: r.overview || "",
          releaseInfo: date ? date.slice(0, 4) : "",
          released: date ? new Date(date).toISOString() : undefined,
        };
      })
    )
  ).filter(Boolean);

  setCache(key, metas, 30 * 60 * 1000);
  return metas;
}

// ---------- HTTP server ----------
function send(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
  });
  res.end(JSON.stringify(body));
}

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204, {});
    const path = decodeURIComponent(req.url.split("?")[0]);

    if (path === "/" || path === "/manifest.json") return send(res, 200, manifest);

    // /catalog/{type}/{id}.json  atau  /catalog/{type}/{id}/{extra}.json
    const m = path.match(/^\/catalog\/(movie|series)\/([^/]+?)(?:\/([^/]+?))?\.json$/);
    if (m) {
      const [, type, , extraStr] = m;
      const extra = {};
      if (extraStr) {
        for (const part of extraStr.split("&")) {
          const [k, ...v] = part.split("=");
          extra[k] = v.join("=");
        }
      }
      try {
        const metas = await buildCatalog(type, extra.genre, parseInt(extra.skip || "0", 10));
        return send(res, 200, { metas });
      } catch (e) {
        console.error(e.message);
        return send(res, 200, { metas: [] });
      }
    }

    send(res, 404, { error: "Not found" });
  })
  .listen(PORT, () => {
    if (!TMDB_KEY) console.warn("⚠️  TMDB_API_KEY belum di-set!");
    console.log(`Addon jalan di http://localhost:${PORT}/manifest.json`);
  });
