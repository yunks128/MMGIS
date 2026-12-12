/**
 * Tile url template for a `lodtiles:{name}` layer: level-of-detail points served
 * by /api/utils/lodTiles for the layer's time range and the mission's tile grid.
 */
export function lodTilesUrl(name, time, projection, rootPath) {
    const params = new URLSearchParams({
        starttime: time?.start ?? '',
        endtime: time?.end ?? '',
    })
    if (projection?.custom) {
        params.set('srid', String(projection.epsg).replace(/\D/g, ''))
        params.set('origin', projection.origin.join(','))
        params.set('res0', projection.resunitsperpixel)
        params.set('zoom0', projection.reszoomlevel || 0)
    }
    return `${rootPath || ''}/api/utils/lodTiles/${encodeURIComponent(
        name
    )}/{z}/{x}/{y}?${params}`
}
