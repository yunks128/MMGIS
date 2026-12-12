/**
 * Color vector tile features by one of their properties:
 *   { colorProp, colorMin, colorMax, colorRamp, ...any other path style }
 */
import { evaluate_cmap } from '@external/js-colormaps/js-colormaps.js'

const STEPS = 256

export function hasColorProp(style) {
    return style != null && typeof style.colorProp === 'string'
}

export function rampStyle(style) {
    const { colorProp, colorMin = 0, colorMax = 1, colorRamp } = style
    const colors = []
    for (let i = 0; i < STEPS; i++)
        colors.push(
            `rgb(${evaluate_cmap(i / (STEPS - 1), colorRamp || 'viridis').join(',')})`
        )
    return (properties) => {
        const raw = properties[colorProp]
        const value = raw == null || raw === '' ? NaN : Number(raw)
        if (!Number.isFinite(value)) return { ...style, fill: false, stroke: false }
        const f = (value - colorMin) / (colorMax - colorMin)
        const c = colors[Math.round(Math.min(1, Math.max(0, f)) * (STEPS - 1))]
        return { ...style, fillColor: c, color: c }
    }
}
