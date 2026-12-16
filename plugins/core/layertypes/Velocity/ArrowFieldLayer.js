/**
 * Static arrows for point vectors (GeoJSON points carrying a speed and a true
 * bearing), drawn on one canvas.
 *
 * The field is thinned for the current zoom (see arrowField.js), so density on
 * screen stays constant. Colour and length both show speed; anything slower than
 * `calmVelocity` is a dot, since its direction is mostly noise.
 *
 * Bearings are turned into screen directions by projecting a short step along
 * them, which is exact in any map CRS (polar maps included).
 */
import L from 'leaflet'
import {
    CALM_COLOR,
    nativeSpacing,
    speedClass,
    thinField,
} from './arrowField'

const PAD = 0.25 // canvas overhang on each side, as a fraction of the view
const HALO = 'rgba(5, 10, 16, 0.85)'
const HIT_RADIUS = 14
const RAD = Math.PI / 180
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

/** The point `deg` degrees of arc from (lat, lng) along a true bearing. */
function along(lat, lng, bearing, deg) {
    const p1 = lat * RAD
    const b = bearing * RAD
    const d = deg * RAD
    const sinP2 =
        Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b)
    const p2 = Math.asin(Math.max(-1, Math.min(1, sinP2)))
    const l2 =
        lng * RAD +
        Math.atan2(
            Math.sin(b) * Math.sin(d) * Math.cos(p1),
            Math.cos(d) - Math.sin(p1) * sinP2
        )
    return L.latLng(p2 / RAD, l2 / RAD)
}

function bearingBetween(a, b) {
    const dl = (b.lng - a.lng) * RAD
    const y = Math.sin(dl) * Math.cos(b.lat * RAD)
    const x =
        Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) -
        Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos(dl)
    return (Math.atan2(y, x) / RAD + 360) % 360
}

export const ArrowFieldLayer = L.Layer.extend({
    initialize(geojson, options) {
        L.setOptions(this, options)
        this._opacity = this.options.opacity ?? 1
        this._zIndex = null
        this._geojson = geojson
        this._drawn = []
    },

    setData(geojson) {
        this._geojson = geojson
        this._points = null
        if (this._map) {
            this._map.closePopup(this._popup)
            this._draw()
        }
        return this
    },

    onAdd(map) {
        this._map = map
        const c = (this._canvas = L.DomUtil.create(
            'canvas',
            'leaflet-layer arrow-field-layer'
        ))
        c.style.position = 'absolute'
        c.style.pointerEvents = 'none'
        c.style.opacity = String(this._opacity)
        if (this._zIndex != null) c.style.zIndex = String(this._zIndex)
        this.getPane().appendChild(c)
        map.on('moveend zoomend resize viewreset', this._draw, this)
        map.on('zoomstart', this._hide, this)
        map.on('click', this._onClick, this)
        this._points = null
        this._draw()
        return this
    },

    onRemove(map) {
        map.off('moveend zoomend resize viewreset', this._draw, this)
        map.off('zoomstart', this._hide, this)
        map.off('click', this._onClick, this)
        if (this._popup) map.closePopup(this._popup)
        this._canvas?.remove()
        this._canvas = null
        this._drawn = []
        return this
    },

    setOpacity(o) {
        this._opacity = o
        if (this._canvas) this._canvas.style.opacity = String(o)
        return this
    },

    setZIndex(z) {
        this._zIndex = z
        if (this._canvas) this._canvas.style.zIndex = String(z)
        return this
    },

    // ── internals ─────────────────────────────────────────────

    _hide() {
        if (this._canvas) this._canvas.style.visibility = 'hidden'
    },

    // World pixels at zoom 0. Other zooms are a pure scaling of these, so each
    // feature is only ever projected once per dataset.
    _project() {
        const map = this._map
        const { speedProp, directionProp } = this.options.arrows
        const points = []
        for (const f of this._geojson?.features || []) {
            if (f?.geometry?.type !== 'Point') continue
            const [lng, lat] = f.geometry.coordinates
            const rawSpeed = f.properties?.[speedProp]
            const rawDir = f.properties?.[directionProp]
            if (rawSpeed == null || rawDir == null) continue
            const speed = Number(rawSpeed)
            const dir = Number(rawDir)
            if (![lng, lat, speed, dir].every(Number.isFinite)) continue
            const p = map.project(L.latLng(lat, lng), 0)
            const q = map.project(along(lat, lng, dir, 0.01), 0)
            const len = Math.hypot(q.x - p.x, q.y - p.y)
            if (!Number.isFinite(len) || len === 0) continue
            points.push({
                x: p.x,
                y: p.y,
                u: ((q.x - p.x) / len) * speed,
                v: ((q.y - p.y) / len) * speed,
            })
        }
        this._points = points
        this._spacing = nativeSpacing(points)
    },

    _draw() {
        const map = this._map
        const c = this._canvas
        if (!map || !c) return
        if (!this._points) this._project()

        const o = this.options.arrows
        const size = map.getSize()
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const padX = Math.round(size.x * PAD)
        const padY = Math.round(size.y * PAD)
        const w = size.x + 2 * padX
        const h = size.y + 2 * padY
        c.width = Math.round(w * dpr)
        c.height = Math.round(h * dpr)
        c.style.width = w + 'px'
        c.style.height = h + 'px'
        c.style.visibility = ''
        const topLeft = map.containerPointToLayerPoint([-padX, -padY])
        L.DomUtil.setPosition(c, topLeft)
        const ctx = c.getContext('2d')
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

        const zoom = map.getZoom()
        const scale = map.getZoomScale(zoom, 0)
        const origin = map.getPixelOrigin().add(topLeft)
        const cells = thinField(this._points, this._spacing, o.spacing / scale)
        // Room per arrow: its cell, within reason when the data is far apart.
        const cellPx = Math.max(o.spacing, this._spacing * scale)
        const maxLen = Math.min(cellPx * 1.05, 46)
        const minLen = Math.min(9, maxLen)

        const drawn = (this._drawn = [])
        const paths = o.colors.map(() => new Path2D())
        const calm = new Path2D()
        const all = new Path2D()
        for (const a of cells) {
            const x = a.x * scale - origin.x
            const y = a.y * scale - origin.y
            if (x < -maxLen || y < -maxLen || x > w + maxLen || y > h + maxLen)
                continue
            drawn.push({ x: x - padX, y: y - padY, cell: a })
            if (a.speed < o.calmVelocity || a.speed === 0) {
                calm.moveTo(x + 1.5, y)
                calm.arc(x, y, 1.5, 0, 2 * Math.PI)
                continue
            }
            const t = Math.max(
                0,
                Math.min(
                    1,
                    (a.speed - o.minVelocity) / (o.maxVelocity - o.minVelocity)
                )
            )
            const len = minLen + t * (maxLen - minLen)
            const ux = a.u / a.speed
            const uy = a.v / a.speed
            const hx = x + (ux * len) / 2
            const hy = y + (uy * len) / 2
            const head = Math.min(9, 3 + len * 0.16)
            const path = new Path2D()
            path.moveTo(x - (ux * len) / 2, y - (uy * len) / 2)
            path.lineTo(hx, hy)
            path.moveTo(
                hx - head * (ux * 0.85 - uy * 0.55),
                hy - head * (uy * 0.85 + ux * 0.55)
            )
            path.lineTo(hx, hy)
            path.lineTo(
                hx - head * (ux * 0.85 + uy * 0.55),
                hy - head * (uy * 0.85 - ux * 0.55)
            )
            all.addPath(path)
            paths[speedClass(a.speed, o)].addPath(path)
        }

        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        // Dark halo under everything: keeps arrows readable over bright imagery.
        ctx.strokeStyle = HALO
        ctx.lineWidth = o.lineWidth + 2.2
        ctx.stroke(all)
        ctx.lineWidth = 2
        ctx.stroke(calm)
        ctx.fillStyle = CALM_COLOR
        ctx.fill(calm)
        ctx.lineWidth = o.lineWidth
        paths.forEach((p, i) => {
            ctx.strokeStyle = o.colors[i]
            ctx.stroke(p)
        })
    },

    _onClick(e) {
        const map = this._map
        if (!map || this._opacity === 0) return
        let best = null
        let bestD = HIT_RADIUS
        for (const a of this._drawn) {
            const d = Math.hypot(
                a.x - e.containerPoint.x,
                a.y - e.containerPoint.y
            )
            if (d < bestD) {
                bestD = d
                best = a
            }
        }
        if (!best) return
        const { cell } = best
        const o = this.options.arrows
        const at = map.unproject(L.point(cell.x, cell.y), 0)
        const lines = [
            `${cell.speed.toFixed(1)}${o.units ? ' ' + o.units.trim() : ''}`,
        ]
        if (cell.speed >= o.calmVelocity && cell.speed > 0) {
            const k = (this._spacing || 0.01) / 10 / cell.speed
            const ahead = map.unproject(
                L.point(cell.x + cell.u * k, cell.y + cell.v * k),
                0
            )
            const b = bearingBetween(at, ahead)
            lines[0] += ` toward ${COMPASS[Math.round(b / 45) % 8]} (${
                Math.round(b) % 360
            }°)`
        }
        if (cell.n > 1) lines.push(`Mean of ${cell.n} vectors`)
        // textContent: units come from configuration.
        const el = document.createElement('div')
        // MMGIS popups are dark, with Leaflet's dark default text.
        el.style.color = '#e6ebf0'
        el.style.whiteSpace = 'nowrap'
        lines.forEach((t) => {
            const row = document.createElement('div')
            row.textContent = t
            el.appendChild(row)
        })
        this._popup = L.popup({ autoPan: false, closeButton: false })
            .setLatLng(at)
            .setContent(el)
            .openOn(map)
    },
})

export const arrowFieldLayer = (geojson, options) =>
    new ArrowFieldLayer(geojson, options)
