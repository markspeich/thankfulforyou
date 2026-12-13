// 2D polygon operations for 3D keychain layout, on GEOS (the library under
// Python's shapely, which the reference keychain generator uses). Results match
// shapely: same buffer segment counts, unions, simplify and containment.
//
// All geometry lives in WebAssembly memory. Create one scope per keychain
// build and call `free()` when done.

const GEOM_POLYGON = 3;
const GEOM_MULTIPOLYGON = 6;

export function createGeosScope(geos, { geojsonToGeosGeom, geosGeomToGeojson }) {
  const owned = new Set();
  const module = geos.Module;

  const own = (ptr) => {
    if (!ptr) throw new Error("GEOS operation failed");
    owned.add(ptr);
    return new Shape(ptr);
  };

  const readDouble = (fn) => {
    const out = module._malloc(8);
    try {
      if (!fn(out)) throw new Error("GEOS measurement failed");
      return module.HEAPF64[out >> 3];
    } finally {
      module._free(out);
    }
  };

  const closeRing = (pts) => {
    const ring = pts.map(([x, y]) => [x, y]);
    const [fx, fy] = ring[0];
    const [lx, ly] = ring[ring.length - 1];
    if (fx !== lx || fy !== ly) ring.push([fx, fy]);
    return ring;
  };

  class Shape {
    constructor(ptr) {
      this.ptr = ptr;
    }

    buffer(distance, quadSegs = 16) {
      return own(geos.GEOSBuffer(this.ptr, distance, quadSegs));
    }

    union(other) {
      return own(geos.GEOSUnion(this.ptr, other.ptr));
    }

    difference(other) {
      return own(geos.GEOSDifference(this.ptr, other.ptr));
    }

    intersection(other) {
      return own(geos.GEOSIntersection(this.ptr, other.ptr));
    }

    contains(other) {
      return geos.GEOSContains(this.ptr, other.ptr) === 1;
    }

    /** shapely's simplify(tolerance), which preserves topology by default. */
    simplify(tolerance) {
      return own(geos.GEOSTopologyPreserveSimplify(this.ptr, tolerance));
    }

    get area() {
      return readDouble((out) => geos.GEOSArea(this.ptr, out));
    }

    /** Perimeter, as shapely's `length` on a polygon. */
    get length() {
      return readDouble((out) => geos.GEOSLength(this.ptr, out));
    }

    get isEmpty() {
      return geos.GEOSisEmpty(this.ptr) === 1;
    }

    get typeId() {
      return geos.GEOSGeomTypeId(this.ptr);
    }

    get isMulti() {
      return this.typeId === GEOM_MULTIPOLYGON;
    }

    toGeoJSON() {
      return geosGeomToGeojson(this.ptr, geos);
    }

    /** [xmin, ymin, xmax, ymax] of every coordinate. */
    get bounds() {
      let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
      const visit = (c) => {
        if (typeof c[0] === "number") {
          xmin = Math.min(xmin, c[0]); xmax = Math.max(xmax, c[0]);
          ymin = Math.min(ymin, c[1]); ymax = Math.max(ymax, c[1]);
        } else c.forEach(visit);
      };
      const walk = (g) => {
        if (!g) return;
        if (g.type === "GeometryCollection") g.geometries.forEach(walk);
        else visit(g.coordinates);
      };
      walk(this.toGeoJSON());
      return [xmin, ymin, xmax, ymax];
    }

    /** The polygons in a Polygon or MultiPolygon. */
    polygons() {
      if (this.typeId === GEOM_POLYGON) return [this];
      const n = geos.GEOSGetNumGeometries(this.ptr);
      const parts = [];
      for (let i = 0; i < n; i++) {
        parts.push(own(geos.GEOSGeom_clone(geos.GEOSGetGeometryN(this.ptr, i))));
      }
      return parts;
    }

    /** Exterior ring points of a polygon, without the closing repeat. */
    exteriorPoints() {
      const gj = this.toGeoJSON();
      const ring = gj.type === "Polygon" ? gj.coordinates[0] : gj.coordinates[0][0];
      return ring.slice(0, -1);
    }

    /** A polygon of this polygon's exterior ring alone (no holes). */
    exteriorPolygon() {
      return api.polygon(this.exteriorPoints());
    }
  }

  const api = {
    polygon(points) {
      return own(geojsonToGeosGeom({ type: "Polygon", coordinates: [closeRing(points)] }, geos));
    },

    box(x0, y0, x1, y1) {
      return api.polygon([[x1, y0], [x1, y1], [x0, y1], [x0, y0]]);
    },

    point(x, y) {
      return own(geojsonToGeosGeom({ type: "Point", coordinates: [x, y] }, geos));
    },

    line(points) {
      return own(geojsonToGeosGeom({ type: "LineString", coordinates: points }, geos));
    },

    /** shapely's unary_union over a list of shapes. */
    unaryUnion(shapes) {
      if (!shapes.length) return own(geos.GEOSGeom_createEmptyPolygon());
      const ptrs = shapes.map((s) => geos.GEOSGeom_clone(s.ptr));
      const array = module._malloc(4 * ptrs.length);
      module.HEAPU32.set(new Uint32Array(ptrs), array / 4);
      const collection = geos.GEOSGeom_createCollection(7, array, ptrs.length);
      module._free(array);
      const result = own(geos.GEOSUnaryUnion(collection));
      geos.GEOSGeom_destroy(collection);
      return result;
    },

    free() {
      for (const ptr of owned) geos.GEOSGeom_destroy(ptr);
      owned.clear();
    },
  };

  return api;
}
