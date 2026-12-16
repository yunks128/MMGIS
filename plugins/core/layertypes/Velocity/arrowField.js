/**
 * Pure helpers for the Velocity layer's `arrows` kind: option defaults, speed
 * classes, and thinning a point-vector field to a readable density. No Leaflet
 * or DOM here, so the map renderer and the legend share one definition of what a
 * colour means, and it can be unit tested.
 */

export const ARROW_DEFAULTS = {
    speedProp: 'speed',
    directionProp: 'direction',
    minVelocity: 0,
    maxVelocity: 15,
    classes: 6,
    calmVelocity: 0,
    spacing: 28,
    lineWidth: 1.8,
    units: '',
}

// Cool to warm, every step legible on a dark basemap.
const DEFAULT_COLORS = [
    '#4a7fe0',
    '#2fa8d8',
    '#4fd0a8',
    '#c5e05a',
    '#ffc53d',
    '#ff7a3d',
]
export const CALM_COLOR = '#94a1b2'

// Configure-page fields left blank arrive as null/''; those mean "default".
const numberOr = (value, fallback) => {
    if (value == null || value === '') return fallback
    const n = Number(value)
    return Number.isFinite(n) ? n : fallback
}

function pickColors(colorScale, n, colormapData) {
    let stops = DEFAULT_COLORS
    if (typeof colorScale === 'string' && colorScale.trim() !== '') {
        if (colorScale.includes(',') && !/^rgba?\(/i.test(colorScale.trim())) {
            stops = colorScale.split(',').map((c) => c.trim().replace(/"/g, ''))
        } else {
            const reverse = /_r$/i.test(colorScale)
            const name = colorScale.replace(/_r$/i, '').toLowerCase()
            const key = Object.keys(colormapData || {}).find(
                (k) => k.toLowerCase() === name
            )
            if (key) {
                stops = colormapData[key].colors.map(
                    (c) =>
                        `rgb(${c
                            .slice(0, 3)
                            .map((v) => Math.round(v * 255))
                            .join(', ')})`
                )
                if (reverse) stops.reverse()
            }
        }
    }
    const out = []
    for (let i = 0; i < n; i++)
        out.push(
            stops[n === 1 ? 0 : Math.round((i * (stops.length - 1)) / (n - 1))]
        )
    return out
}

/** Options with defaults applied, plus `colors` (one per class) and `step`. */
export function resolveArrowOptions(config = {}, colormapData) {
    const d = ARROW_DEFAULTS
    const o = {
        speedProp: config.speedProp || d.speedProp,
        directionProp: config.directionProp || d.directionProp,
        units: config.units || d.units,
        minVelocity: numberOr(config.minVelocity, d.minVelocity),
        maxVelocity: numberOr(config.maxVelocity, d.maxVelocity),
        calmVelocity: numberOr(config.calmVelocity, d.calmVelocity),
        classes: Math.max(1, Math.round(numberOr(config.classes, d.classes))),
        spacing: Math.max(8, numberOr(config.spacing, d.spacing)),
        lineWidth: numberOr(config.lineWidth, d.lineWidth),
    }
    if (o.maxVelocity <= o.minVelocity) o.maxVelocity = o.minVelocity + 1
    // The last class is open ended: it starts at maxVelocity.
    o.step = (o.maxVelocity - o.minVelocity) / Math.max(1, o.classes - 1)
    o.colors = pickColors(config.colorScale, o.classes, colormapData)
    return o
}

export function speedClass(speed, o) {
    const i = Math.floor((speed - o.minVelocity) / o.step + 1e-9)
    return Math.max(0, Math.min(o.classes - 1, i))
}

/** Legend entries in the shape the LegendTool draws, fastest first. */
export function arrowLegend(o) {
    const units = o.units ? ` ${o.units.trim()}` : ''
    const fmt = (v) => String(Math.round(v * 100) / 100)
    const entries = o.colors.map((color, i) => {
        const lo = fmt(o.minVelocity + i * o.step)
        const hi = fmt(o.minVelocity + (i + 1) * o.step)
        return {
            color,
            strokecolor: color,
            shape: 'square',
            value:
                i === o.classes - 1 ? `${lo}+${units}` : `${lo} – ${hi}${units}`,
        }
    })
    entries.reverse()
    if (o.calmVelocity > 0)
        entries.push({
            color: CALM_COLOR,
            strokecolor: CALM_COLOR,
            shape: 'circle',
            swatchSize: 6,
            value: `Under ${fmt(o.calmVelocity)}${units} (dot)`,
        })
    return entries
}

/**
 * Typical distance between neighbouring points, in the points' own plane units.
 * Coincident points (overlapping acquisitions) don't count as neighbours.
 */
export function nativeSpacing(points) {
    const n = points.length
    if (n < 2) return 0
    const stride = Math.max(1, Math.floor(n / 60))
    const nearest = []
    for (let i = 0; i < n; i += stride) {
        const p = points[i]
        let best = Infinity
        for (let j = 0; j < n; j++) {
            const dx = points[j].x - p.x
            const dy = points[j].y - p.y
            const d2 = dx * dx + dy * dy
            if (d2 > 1e-12 && d2 < best) best = d2
        }
        if (best < Infinity) nearest.push(Math.sqrt(best))
    }
    if (nearest.length === 0) return 0
    nearest.sort((a, b) => a - b)
    return nearest[nearest.length >> 1]
}

/**
 * Average a field into square cells at least `target` wide.
 *
 * Cells are a whole number of native spacings and are centred on the data's own
 * lattice, so gridded products thin to an even grid rather than beating against
 * the cells. They are also anchored to the data, not the view, so the averages
 * don't change as the map pans.
 *
 * @param points [{x, y, u, v}]  u/v along the same axes as x/y
 * @returns [{x, y, u, v, speed, n}] vector means, at the mean position
 */
export function thinField(points, spacing, target) {
    if (points.length === 0) return []
    const cell =
        spacing > 0 ? spacing * Math.max(1, Math.ceil(target / spacing - 1e-6)) : target
    const half = spacing > 0 ? spacing / 2 : 0
    const x0 = points[0].x - half
    const y0 = points[0].y - half
    const bins = new Map()
    for (const p of points) {
        const key = `${Math.floor((p.x - x0) / cell)},${Math.floor(
            (p.y - y0) / cell
        )}`
        let b = bins.get(key)
        if (!b) bins.set(key, (b = { x: 0, y: 0, u: 0, v: 0, n: 0 }))
        b.x += p.x
        b.y += p.y
        b.u += p.u
        b.v += p.v
        b.n++
    }
    const out = []
    for (const b of bins.values()) {
        const u = b.u / b.n
        const v = b.v / b.n
        out.push({
            x: b.x / b.n,
            y: b.y / b.n,
            u,
            v,
            speed: Math.hypot(u, v),
            n: b.n,
        })
    }
    return out
}
