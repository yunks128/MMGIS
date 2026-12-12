import { test, expect } from '@playwright/test'
import { sampleUV } from '../../plugins/core/layertypes/Velocity/uvGridSample'

// 3x3, u = column, v = row, with a gap in the middle
const grid = {
    nx: 3,
    ny: 3,
    u: Float32Array.from([0, 1, 2, 0, NaN, 2, 0, 1, 2]),
    v: Float32Array.from([0, 0, 0, 1, NaN, 1, 2, 2, 2]),
}
const at = (x, y) => {
    const out = { u: 0, v: 0 }
    return sampleUV(grid, x, y, out) ? [out.u, out.v] : null
}

test.describe('sampleUV', () => {
    test('reads nodes and interpolates between them', () => {
        expect(at(2, 1)).toEqual([2, 1])
        expect(at(0.25, 0)).toEqual([0.25, 0])
    })

    test('a gap is one cell wide and does not erase its neighbours', () => {
        expect(at(1, 1)).toBeNull()
        expect(at(1.4, 0.6)).toBeNull()
        expect(at(0.4, 0.4)).not.toBeNull()
        expect(at(1.6, 1)).toEqual([2, 1])
    })

    test('covers edge cells in full and nothing beyond them', () => {
        expect(at(-0.4, 0)).toEqual([0, 0])
        expect(at(2.4, 2)).toEqual([2, 2])
        expect(at(-0.6, 0)).toBeNull()
        expect(at(NaN, 1)).toBeNull()
    })
})
