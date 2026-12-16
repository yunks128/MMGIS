/**
 * Velocity layer type — legend.
 *
 * A velocity field is always drawn against a magnitude scale, so its legend comes from the render rather than from configuration.
 */
import ToolController_ from '@basics/ToolController_/ToolController_'
import L_ from '@basics/Layers_/Layers_'
import { data as colormapData } from '@external/js-colormaps/js-colormaps.js'
import { arrowLegend, resolveArrowOptions } from './arrowField'

// Build the layer's legend from its live render parameters. The scale itself is
// drawn by the LayersTool, which owns the colormap/rescale UI it comes from.
function derive(layerObj) {
    // Arrows are coloured by speed class, so their legend is the classes.
    if (layerObj.kind === 'arrows') {
        L_.layers.data[layerObj.name]._legend = arrowLegend(
            resolveArrowOptions(layerObj.variables?.arrows, colormapData)
        )
        return true
    }
    ToolController_.getTool('LayersTool')?.populateCogScale(layerObj.name)
    return true
}

export default { derive }
