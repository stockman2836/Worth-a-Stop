import * as L from './leaflet.mjs';
import { MaplibreGL } from './leaflet-maplibre-gl.mjs';

// Lifecycle wrapper for @maplibre/maplibre-gl-leaflet 0.1.4. The upstream
// transition math is retained, with owned frame and completion cancellation.
const ManagedMaplibreLayer = MaplibreGL.extend({
  onAdd(map) {
    this._zooming = false;
    return MaplibreGL.prototype.onAdd.call(this, map);
  },
  onRemove(map) {
    this._cancelTransition();
    return MaplibreGL.prototype.onRemove.call(this, map);
  },
  _cancelTransition() {
    this._transitionGeneration = (this._transitionGeneration || 0) + 1;
    L.Util.cancelAnimFrame(this._transitionFrame);this._transitionFrame = undefined;
    const completion = this._transitionCompletion;this._transitionCompletion = undefined;
    if (completion) completion.vector.off('moveend', completion.callback);
  },
  _transitionEnd() {
    this._cancelTransition();
    const map = this._map, vector = this._glMap, generation = this._transitionGeneration;
    if (!map || !vector) return;
    const active = () => this._transitionGeneration === generation && this._map === map && this._glMap === vector;
    this._transitionFrame = L.Util.requestAnimFrame(() => {
      if (!active()) return;
      this._transitionFrame = undefined;
      const zoom = map.getZoom(), center = map.getCenter();
      const offset = map.latLngToContainerPoint(map.getBounds().getNorthWest());
      this._resizeContainer();
      L.DomUtil.setTransform(vector._actualCanvas, offset, 1);
      const completion = { vector, callback: () => {
        if (this._transitionCompletion !== completion) return;
        this._transitionCompletion = undefined;
        if (active()) this._zoomEnd();
      } };
      this._transitionCompletion = completion;
      vector.once('moveend', completion.callback);
      vector.jumpTo({ center, zoom: zoom - 1 });
    });
  },
});

export const maplibreGL = options => new ManagedMaplibreLayer(options);
