/**
 * Names for the classes of a custom color table (`cogColormapJson`), from the
 * layer's `cogColormapLabels`: { "1": "Open water", ... } as JSON or an object.
 */
export function parseColorTableLabels(labels) {
    let parsed = labels
    if (typeof parsed === 'string') {
        try {
            parsed = JSON.parse(parsed)
        } catch (e) {
            return {}
        }
    }
    return parsed != null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : {}
}

/** @returns {string|null} the name of class `value`, or null if it has none. */
export function colorTableLabel(labels, value) {
    if (value == null || value === '') return null
    const label = parseColorTableLabels(labels)[String(Number(value))]
    return typeof label === 'string' && label !== '' ? label : null
}
