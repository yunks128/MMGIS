/**
 * Animated streamlines for a u/v field stored on a *projected* grid.
 *
 * leaflet-velocity expects GRIB-style JSON on a regular lat/lon grid with
 * eastward/northward components. Polar products are usually delivered on the
 * native polar grid instead (e.g. NSIDC EPSG:3413, 25 km or 12.5 km), with u/v
 * along the grid's own x/y axes. This layer draws that format directly:
 *
 *   {
 *     "format": "frozon-uvgrid-1",
 *     "crs": "EPSG:3413",
 *     "x0": <x of first column centre>, "y0": <y of first row centre>,
 *     "dx": <m>, "dy": <m>, "nx": <cols>, "ny": <rows>,
 *     "components": "grid",          // u along +x, v along +y of the grid CRS
 *     "scale": 0.01, "nodata": -32768,
 *     "u": <base64 little-endian int16, row-major from the top row>,
 *     "v": <same>
 *   }
 *
 * Rendering: whenever the view settles, a coarse screen-space velocity field is
 * baked once (one inverse + two forward projections per node), so each frame
 * is only bilinear lookups. Direction is exact in any map CRS, because the grid
 * vector is pushed through the projections rather than assumed screen-aligned.
 *
 * Options mirror the Velocity layer's `variables.streamlines`:
 *   colorScale (array of css colours), minVelocity, maxVelocity,
 *   pixelSpeed (screen px per frame per m/s), particleAge (frames),
 *   particleMultiplier (particles per screen px), lineWidth, fade (0-1 trail
 *   persistence per frame), frameRate.
 */
import L from 'leaflet'
import proj4 from 'proj4'

export const PROJECTED_UV_FORMAT = 'frozon-uvgrid-1'

const KNOWN_PROJ = {
    'EPSG:3413':
        '+proj=stere +lat_0=90 +lat_ts=70 +lon_0=-45 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
    'EPSG:3031':
        '+proj=stere +lat_0=-90 +lat_ts=-71 +lon_0=0 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
}

const CELL = 12 // screen-field resolution, px

function decodeComponent(value, n) {
    if (Array.isArray(value)) return Int16Array.from(value)
    const bin = atob(value)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    if (bytes.length !== n * 2)
        throw new Error(
            `uv grid component has ${bytes.length} bytes, expected ${n * 2}`
        )
    // Copy into an aligned buffer and read little-endian regardless of host.
    const out = new Int16Array(n)
    const dv = new DataView(bytes.buffer)
    for (let i = 0; i < n; i++) out[i] = dv.getInt16(i * 2, true)
    return out
}

/** Decoded grid with bilinear sampling in grid (projected) coordinates. */
class UVGrid {
    constructor(json) {
        const n = json.nx * json.ny
        this.nx = json.nx
        this.ny = json.ny
        this.x0 = json.x0
        this.y0 = json.y0
        this.dx = json.dx
        this.dy = json.dy
        const scale = json.scale ?? 1
        const nodata = json.nodata ?? -32768
        const u = decodeComponent(json.u, n)
        const v = decodeComponent(json.v, n)
        this.u = new Float32Array(n)
        this.v = new Float32Array(n)
        for (let i = 0; i < n; i++) {
            if (u[i] === nodata || v[i] === nodata) {
                this.u[i] = NaN
                this.v[i] = NaN
            } else {
                this.u[i] = u[i] * scale
                this.v[i] = v[i] * scale
            }
        }
    }

    /** @returns {[number, number] | null} grid-axis [u, v], or null off-grid / no data. */
    sample(x, y) {
        const fx = (x - this.x0) / this.dx
        const fy = (this.y0 - y) / this.dy
        const i = Math.floor(fx)
        const j = Math.floor(fy)
        if (i < 0 || j < 0 || i >= this.nx - 1 || j >= this.ny - 1) return null
        const tx = fx - i
        const ty = fy - j
        const k00 = j * this.nx + i
        const k10 = k00 + 1
        const k01 = k00 + this.nx
        const k11 = k01 + 1
        const u = this.u
        const v = this.v
        // Any no-data corner: treat as no data rather than smear across a coast.
        if (
            Number.isNaN(u[k00]) ||
            Number.isNaN(u[k10]) ||
            Number.isNaN(u[k01]) ||
            Number.isNaN(u[k11])
        )
            return null
        const w00 = (1 - tx) * (1 - ty)
        const w10 = tx * (1 - ty)
        const w01 = (1 - tx) * ty
        const w11 = tx * ty
        return [
            u[k00] * w00 + u[k10] * w10 + u[k01] * w01 + u[k11] * w11,
            v[k00] * w00 + v[k10] * w10 + v[k01] * w01 + v[k11] * w11,
        ]
    }
}

export const ProjectedVelocityLayer = L.Layer.extend({
    options: {
        colorScale: null,
        minVelocity: 0,
        maxVelocity: 15,
        pixelSpeed: 0.12,
        particleAge: 90,
        particleMultiplier: 1 / 300,
        lineWidth: 1,
        fade: 0.94,
        frameRate: 30,
        opacity: 1,
        projString: null, // optional proj4 definition for data.crs
    },

    initialize(options) {
        L.setOptions(this, options)
        this._particles = []
        this._field = null
        this._raf = null
        this._opacity = this.options.opacity
        this.setData(this.options.data)
    },

    setData(json) {
        this._grid = null
        this._proj = null
        if (json && json.format === PROJECTED_UV_FORMAT) {
            if (json.components && json.components !== 'grid')
                console.warn(
                    `ProjectedVelocityLayer: components "${json.components}" not supported; treating as grid-axis`
                )
            const def = this.options.projString || KNOWN_PROJ[json.crs]
            if (!def) {
                console.error(
                    `ProjectedVelocityLayer: no projection definition for ${json.crs}`
                )
            } else {
                this._grid = new UVGrid(json)
                this._proj = proj4('EPSG:4326', def)
            }
        }
        if (this._map) this._reset()
        return this
    },

    onAdd(map) {
        this._map = map
        const c = (this._canvas = L.DomUtil.create(
            'canvas',
            'leaflet-layer projected-velocity-layer'
        ))
        c.style.position = 'absolute'
        c.style.pointerEvents = 'none'
        c.style.opacity = String(this._opacity)
        this.getPane().appendChild(c)
        this._ctx = c.getContext('2d')
        map.on('moveend zoomend resize viewreset', this._reset, this)
        map.on('movestart zoomstart', this._clear, this)
        this._reset()
        this._start()
        return this
    },

    onRemove(map) {
        this._stop()
        map.off('moveend zoomend resize viewreset', this._reset, this)
        map.off('movestart zoomstart', this._clear, this)
        if (this._canvas) this._canvas.remove()
        this._canvas = null
        return this
    },

    setOpacity(o) {
        this._opacity = o
        if (this._canvas) this._canvas.style.opacity = String(o)
        return this
    },

    setZIndex(z) {
        if (this._canvas) this._canvas.style.zIndex = String(z)
        return this
    },

    // ── internals ─────────────────────────────────────────────

    _clear() {
        if (this._ctx)
            this._ctx.clearRect(0, 0, this._canvas.width, this._canvas.height)
    },

    _reset() {
        const map = this._map
        if (!map || !this._canvas) return
        const size = map.getSize()
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        this._w = size.x
        this._h = size.y
        const c = this._canvas
        c.width = Math.round(size.x * dpr)
        c.height = Math.round(size.y * dpr)
        c.style.width = size.x + 'px'
        c.style.height = size.y + 'px'
        L.DomUtil.setPosition(c, map.containerPointToLayerPoint([0, 0]))
        this._ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        this._ctx.clearRect(0, 0, size.x, size.y)
        this._buildField()
        this._seed()
    },

    _buildField() {
        const map = this._map
        const grid = this._grid
        if (!map || !grid || !this._proj) {
            this._field = null
            return
        }
        const proj = this._proj
        const cols = Math.ceil(this._w / CELL) + 1
        const rows = Math.ceil(this._h / CELL) + 1
        const vx = new Float32Array(cols * rows)
        const vy = new Float32Array(cols * rows)
        const sp = new Float32Array(cols * rows)
        const pixelSpeed = this.options.pixelSpeed
        // Step along the vector, in grid metres, to read its screen direction.
        const step = Math.min(grid.dx, grid.dy) * 0.25

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const k = r * cols + c
                sp[k] = NaN
                let ll
                try {
                    ll = map.containerPointToLatLng([c * CELL, r * CELL])
                } catch (e) {
                    continue
                }
                if (!isFinite(ll.lat) || !isFinite(ll.lng)) continue
                const xy = proj.forward([ll.lng, ll.lat])
                if (!isFinite(xy[0]) || !isFinite(xy[1])) continue
                const uv = grid.sample(xy[0], xy[1])
                if (!uv) continue
                const speed = Math.hypot(uv[0], uv[1])
                sp[k] = speed
                if (speed === 0) {
                    vx[k] = 0
                    vy[k] = 0
                    continue
                }
                const ux = uv[0] / speed
                const uy = uv[1] / speed
                const ahead = proj.inverse([
                    xy[0] + ux * step,
                    xy[1] + uy * step,
                ])
                const p0 = map.latLngToContainerPoint(ll)
                const p1 = map.latLngToContainerPoint([ahead[1], ahead[0]])
                let sx = p1.x - p0.x
                let sy = p1.y - p0.y
                const len = Math.hypot(sx, sy)
                if (!(len > 0)) {
                    vx[k] = 0
                    vy[k] = 0
                    continue
                }
                // Screen px per frame: speed (m/s) x pixelSpeed.
                vx[k] = (sx / len) * speed * pixelSpeed
                vy[k] = (sy / len) * speed * pixelSpeed
            }
        }
        this._field = { cols, rows, vx, vy, sp }
    },

    _lookup(x, y, out) {
        const f = this._field
        if (!f) return false
        const fx = x / CELL
        const fy = y / CELL
        const c = fx | 0
        const r = fy | 0
        if (c < 0 || r < 0 || c >= f.cols - 1 || r >= f.rows - 1) return false
        const k00 = r * f.cols + c
        const k10 = k00 + 1
        const k01 = k00 + f.cols
        const k11 = k01 + 1
        if (
            Number.isNaN(f.sp[k00]) ||
            Number.isNaN(f.sp[k10]) ||
            Number.isNaN(f.sp[k01]) ||
            Number.isNaN(f.sp[k11])
        )
            return false
        const tx = fx - c
        const ty = fy - r
        const w00 = (1 - tx) * (1 - ty)
        const w10 = tx * (1 - ty)
        const w01 = (1 - tx) * ty
        const w11 = tx * ty
        out.vx =
            f.vx[k00] * w00 + f.vx[k10] * w10 + f.vx[k01] * w01 + f.vx[k11] * w11
        out.vy =
            f.vy[k00] * w00 + f.vy[k10] * w10 + f.vy[k01] * w01 + f.vy[k11] * w11
        out.sp =
            f.sp[k00] * w00 + f.sp[k10] * w10 + f.sp[k01] * w01 + f.sp[k11] * w11
        return true
    },

    _seed() {
        const n = Math.max(
            200,
            Math.min(
                12000,
                Math.round(this._w * this._h * this.options.particleMultiplier)
            )
        )
        const parts = (this._particles = new Array(n))
        for (let i = 0; i < n; i++) {
            parts[i] = { x: 0, y: 0, age: 0 }
            this._respawn(parts[i])
        }
    },

    _respawn(p) {
        p.x = Math.random() * this._w
        p.y = Math.random() * this._h
        p.age = (Math.random() * this.options.particleAge) | 0
    },

    _colors() {
        const cs = this.options.colorScale
        return Array.isArray(cs) && cs.length > 0 ? cs : ['rgb(255,255,255)']
    },

    _start() {
        if (this._raf) return
        const probe = { vx: 0, vy: 0, sp: 0 }
        const minFrame = 1000 / (this.options.frameRate || 30)
        let last = 0
        const tick = (now) => {
            this._raf = requestAnimationFrame(tick)
            if (now - last < minFrame) return
            last = now
            if (!this._field || !this._particles.length || !this._ctx) return
            const ctx = this._ctx
            const w = this._w
            const h = this._h
            const colors = this._colors()
            const nB = colors.length
            const vmin = this.options.minVelocity
            const vmax = this.options.maxVelocity
            const maxAge = this.options.particleAge

            // Fade the previous frame to leave trails.
            ctx.globalCompositeOperation = 'destination-in'
            ctx.fillStyle = `rgba(0,0,0,${this.options.fade})`
            ctx.fillRect(0, 0, w, h)
            ctx.globalCompositeOperation = 'source-over'
            ctx.lineWidth = this.options.lineWidth
            ctx.lineCap = 'round'

            // One path per colour bucket keeps state changes to nB per frame.
            const buckets = new Array(nB)
            for (let b = 0; b < nB; b++) buckets[b] = []
            for (let i = 0; i < this._particles.length; i++) {
                const p = this._particles[i]
                if (++p.age > maxAge || !this._lookup(p.x, p.y, probe)) {
                    this._respawn(p)
                    continue
                }
                const nx = p.x + probe.vx
                const ny = p.y + probe.vy
                if (nx < 0 || ny < 0 || nx >= w || ny >= h) {
                    this._respawn(p)
                    continue
                }
                if (probe.sp >= vmin) {
                    const t = (probe.sp - vmin) / (vmax - vmin || 1)
                    const b = Math.max(0, Math.min(nB - 1, Math.floor(t * nB)))
                    buckets[b].push(p.x, p.y, nx, ny)
                }
                p.x = nx
                p.y = ny
            }
            for (let b = 0; b < nB; b++) {
                const s = buckets[b]
                if (!s.length) continue
                ctx.strokeStyle = colors[b]
                ctx.beginPath()
                for (let i = 0; i < s.length; i += 4) {
                    ctx.moveTo(s[i], s[i + 1])
                    ctx.lineTo(s[i + 2], s[i + 3])
                }
                ctx.stroke()
            }
        }
        this._raf = requestAnimationFrame(tick)
    },

    _stop() {
        if (this._raf) cancelAnimationFrame(this._raf)
        this._raf = null
    },
})

export const projectedVelocityLayer = (options) =>
    new ProjectedVelocityLayer(options)
