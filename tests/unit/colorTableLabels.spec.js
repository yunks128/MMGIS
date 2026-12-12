import { test, expect } from '@playwright/test'
import { colorTableLabel } from '../../src/essence/Basics/Layers_/legend/colorTableLabels'

test.describe('colorTableLabel', () => {
    const labels = '{"1":"Open water","2":"Open ice"}'

    test('names a class from JSON or an object, as number or text', () => {
        expect(colorTableLabel(labels, 1)).toBe('Open water')
        expect(colorTableLabel(labels, '2')).toBe('Open ice')
        expect(colorTableLabel({ 1: 'Open water' }, 1.0)).toBe('Open water')
    })

    test('gives null when there is no name, so the number is shown', () => {
        expect(colorTableLabel(labels, 3)).toBeNull()
        expect(colorTableLabel(labels, null)).toBeNull()
        expect(colorTableLabel(undefined, 1)).toBeNull()
        expect(colorTableLabel('{broken', 1)).toBeNull()
    })
})
