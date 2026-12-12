/**
 * `lodtiles:{name}` layers — request validation and tile key ranges on the
 * server, and the url the VectorTile layer type asks for.
 */
import { test, expect } from '@playwright/test'
import { lodTilesUrl } from '../../plugins/core/layertypes/VectorTile/lib/lodTilesUrl'

const {
    parseLodRequest,
    morton,
} = require('../../plugins/core/backend/Utils/routes/lodTiles')

const projection = {
    custom: true,
    epsg: 'EPSG:3413',
    origin: [-4194304, 4194304],
    resunitsperpixel: 16384,
    reszoomlevel: 0,
}
const time = { start: '2026-12-05T00:00:00Z', end: '2026-12-05T23:59:59Z' }
const query = (over) => ({
    ...Object.fromEntries(
        new URL(
            lodTilesUrl('is2freeboard', time, projection, ''),
            'http://localhost'
        ).searchParams
    ),
    ...over,
})
const parse = (z, x, y, over, name = 'is2freeboard') =>
    parseLodRequest(
        { name, z: String(z), x: String(x), y: String(y) },
        query(over)
    )

test.describe('lodTiles', () => {
    test('the client url is accepted by the server', () => {
        const r = parse(1, 2, 1)
        expect(r.error).toBeUndefined()
        expect(r.replacements).toMatchObject({
            xmin: 0,
            xmax: 2097152,
            ymin: 0,
            ymax: 2097152,
            days: ['2026-12-05'],
            levels: [0, 1],
        })
    })

    test("a tile's key range is exactly its four children's", () => {
        const range = (z, x, y) => {
            const { key0, key1 } = parse(z, x, y).replacements
            return [BigInt(key0), BigInt(key1)]
        }
        const [a, b] = range(5, 37, 22)
        const kids = [
            range(6, 74, 44),
            range(6, 75, 44),
            range(6, 74, 45),
            range(6, 75, 45),
        ]
        expect(kids[0][0]).toBe(a)
        expect(kids[3][1]).toBe(b)
        for (let i = 1; i < 4; i++)
            expect(kids[i][0]).toBe(kids[i - 1][1] + 1n)
        expect(morton(131071, 131071)).toBe((1n << 34n) - 1n)
    })

    test('bad requests are refused', () => {
        expect(parse(1, 1, 1, {}, 'nope').status).toBe(404)
        expect(parse(1, 1, 1, {}, 'constructor').status).toBe(404)
        expect(parse(1, 1, '1;drop').status).toBe(400)
        expect(parse(1, 1, 1, { srid: '3857' }).status).toBe(400)
        expect(parse(1, 1, 1, { origin: undefined }).status).toBe(400)
        expect(parse(1, 1, 1, { starttime: '' }).status).toBe(400)
        expect(parse(1, 1, 1, { starttime: '2020-01-01' }).status).toBe(400)
        expect(parse(0, 2, 0).empty).toBe(true)
    })
})
