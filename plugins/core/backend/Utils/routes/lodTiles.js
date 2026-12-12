/**
 * lodTiles — level-of-detail point tiles (MVT) for layers with a `lodtiles:{name}` url.
 *
 *   GET /api/utils/lodTiles/{name}/{z}/{x}/{y}?starttime&endtime&srid&origin=x,y&res0[&zoom0]
 *
 * `srid`, `origin`, `res0` and `zoom0` describe the map's tile grid and must be
 * the grid the points were indexed on. Each point row carries `minz`, the lowest
 * zoom at which it is drawn, and `qkey`, the Morton index of its zoom-DEPTH tile,
 * so a tile is one contiguous key range per (day, minz).
 */
const TILE_SIZE = 256;
const DEPTH = 16;
const MAX_DAYS = 31;
const DAY_MS = 86400000;

const SETS = {
  is2freeboard: {
    table: "lod_is2freeboard",
    srid: 3413,
    origin: [-4194304, 4194304],
    res0: 16384, // units per pixel at zoom 0
    topZoom: 12, // every point is drawn from this zoom on
    columns: `id,
      round(fb::numeric, 3)::float8 AS freeboard_m,
      round(unc::numeric, 3)::float8 AS uncertainty_m,
      to_char(t AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS time,
      beam,
      round(ST_Y(ll)::numeric, 5)::float8 AS lat,
      round(ST_X(ll)::numeric, 5)::float8 AS lon`,
  },
};

// Interleave x (even bits) and y (odd bits). BigInt, since keys pass 32 bits.
function morton(x, y) {
  let key = 0n;
  for (let i = 0; i <= DEPTH; i++) {
    key |= BigInt((x >> i) & 1) << BigInt(2 * i);
    key |= BigInt((y >> i) & 1) << BigInt(2 * i + 1);
  }
  return key;
}

/** Validates a request. Returns { error } or the query's parameters. */
function parseLodRequest(params, query) {
  const set = Object.prototype.hasOwnProperty.call(SETS, params.name)
    ? SETS[params.name]
    : null;
  if (set == null) return { status: 404, error: "Unknown lodTiles name." };

  const [z, x, y] = [params.z, params.x, params.y].map((v) =>
    /^-?\d{1,7}$/.test(v) ? parseInt(v, 10) : NaN
  );
  const start = Date.parse(query.starttime);
  const end = Date.parse(query.endtime);
  const origin = String(query.origin || "").split(",").map(Number);
  const res0 = Number(query.res0) * 2 ** (parseInt(query.zoom0, 10) || 0);

  if ([z, x, y, start, end].some(Number.isNaN) || z < 0 || z > DEPTH)
    return {
      status: 400,
      error:
        "Expected /lodTiles/<name>/<z>/<x>/<y>?starttime&endtime&srid&origin=x,y&res0[&zoom0]",
    };
  if (
    parseInt(query.srid, 10) !== set.srid ||
    origin[0] !== set.origin[0] ||
    origin[1] !== set.origin[1] ||
    res0 !== set.res0
  )
    return { status: 400, error: "Tile grid does not match this point set." };
  if (end < start || end - start > MAX_DAYS * DAY_MS)
    return { status: 400, error: `Time range must be 0 to ${MAX_DAYS} days.` };

  const n = 2 ** (z + 1); // the grid is 2x2 tiles at zoom 0
  const empty = x < 0 || y < 0 || x >= n || y >= n;
  const shift = DEPTH - z;
  const size = (set.res0 * TILE_SIZE) / 2 ** z;
  const key0 = empty ? 0n : morton(x << shift, y << shift);

  const days = [];
  for (let d = Math.floor(start / DAY_MS); d <= Math.floor(end / DAY_MS); d++)
    days.push(new Date(d * DAY_MS).toISOString().slice(0, 10));

  return {
    set,
    empty,
    replacements: {
      name: params.name,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      days,
      levels: Array.from({ length: Math.min(z, set.topZoom) + 1 }, (_, i) => i),
      key0: key0.toString(),
      key1: (key0 + (1n << BigInt(2 * shift)) - 1n).toString(),
      xmin: set.origin[0] + x * size,
      xmax: set.origin[0] + (x + 1) * size,
      ymin: set.origin[1] - (y + 1) * size,
      ymax: set.origin[1] - y * size,
    },
  };
}

function lodTiles(req, res) {
  // Required here so the pure functions can be tested without a database
  const { sequelize } = require("../../../../../API/connection");
  const logger = require("../../../../../API/logger");
  const parsed = parseLodRequest(req.params, req.query);
  if (parsed.error) {
    res.status(parsed.status).send({ status: "failure", message: parsed.error });
    return;
  }
  if (parsed.empty) {
    res.status(204).end();
    return;
  }
  const { table, srid, columns } = parsed.set;

  sequelize
    .query(
      `SELECT ST_AsMVT(q, :name, 4096, 'geommvt') AS mvt FROM (
        SELECT ${columns},
          ST_AsMVTGeom(geom, ST_MakeEnvelope(:xmin, :ymin, :xmax, :ymax, ${srid}), 4096, 0, false) AS geommvt
        FROM (
          SELECT *, ST_Transform(geom, 4326) AS ll FROM (
            SELECT *, ST_SetSRID(ST_MakePoint(x, y), ${srid}) AS geom
            FROM ${table}
            -- days and levels are listed so that the (day, minz, qkey) index is used
            WHERE day IN (:days) AND minz IN (:levels)
              AND qkey BETWEEN CAST(:key0 AS bigint) AND CAST(:key1 AS bigint)
              AND t BETWEEN CAST(:start AS timestamptz) AND CAST(:end AS timestamptz)
          ) p
        ) pts
      ) q`,
      { replacements: parsed.replacements, type: sequelize.QueryTypes.SELECT }
    )
    .then((rows) => {
      res.setHeader("Content-Type", "application/x-protobuf");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.end(rows[0].mvt);
    })
    .catch((err) => {
      logger("error", "Failed to get lodTiles.", req.originalUrl, req, err);
      res.status(500).send({ status: "failure", message: "Failed to get tile." });
    });
}

module.exports = { lodTiles, parseLodRequest, morton };
