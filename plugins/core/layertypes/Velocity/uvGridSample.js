/**
 * Bilinear u/v at a fractional grid position (column, row). There is data
 * wherever the nearest cell has data; missing neighbours are left out of the
 * average, so a one-cell gap stays one cell wide and edges don't recede.
 *
 * @param {{nx: number, ny: number, u: Float32Array, v: Float32Array}} grid
 * @param {{u: number, v: number}} out  receives the result
 * @returns {boolean} whether there is data here
 */
export function sampleUV(grid, gx, gy, out) {
    const { nx, ny, u, v } = grid
    const ni = Math.round(gx)
    const nj = Math.round(gy)
    if (!(ni >= 0 && nj >= 0 && ni < nx && nj < ny)) return false
    if (Number.isNaN(u[nj * nx + ni])) return false

    const i = Math.floor(gx)
    const j = Math.floor(gy)
    let su = 0
    let sv = 0
    let sw = 0
    for (let b = 0; b < 2; b++) {
        for (let a = 0; a < 2; a++) {
            const ci = i + a
            const cj = j + b
            if (ci < 0 || cj < 0 || ci >= nx || cj >= ny) continue
            const k = cj * nx + ci
            if (Number.isNaN(u[k])) continue
            const w =
                (a ? gx - i : 1 - (gx - i)) * (b ? gy - j : 1 - (gy - j))
            su += u[k] * w
            sv += v[k] * w
            sw += w
        }
    }
    if (!(sw > 0)) return false
    out.u = su / sw
    out.v = sv / sw
    return true
}
