import * as THREE from 'three';

/** Accumulates triangles into growable typed arrays and emits a BufferGeometry. */
export class MeshBuilder {
  constructor({ uv = true, color = false, normal = true } = {}) {
    this.hasUv = uv; this.hasColor = color; this.hasNormal = normal;
    this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = [];
    this.count = 0;
  }

  get empty() { return this.idx.length === 0; }

  vertex(x, y, z, nx = 0, ny = 1, nz = 0, u = 0, v = 0, r = 1, g = 1, b = 1) {
    this.pos.push(x, y, z);
    if (this.hasNormal) this.nor.push(nx, ny, nz);
    if (this.hasUv) this.uv.push(u, v);
    if (this.hasColor) this.col.push(r, g, b);
    return this.count++;
  }

  tri(a, b, c) { this.idx.push(a, b, c); }

  /** Quad from 4 vertex indices in counter-clockwise order (seen from the front). */
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }

  /**
   * Ribbon along left/right point lists (arrays of {x,y,z}); u runs across (0..1 * uAcross),
   * v runs along by distance / vScale. Normals point up (computed later if requested).
   */
  ribbon(left, right, { uAcross = 1, vScale = 1, color = null, v0 = 0, worldUV = 0 } = {}) {
    const n = Math.min(left.length, right.length);
    if (n < 2) return;
    let dist = v0;
    let prevL = -1, prevR = -1;
    for (let i = 0; i < n; i++) {
      if (i > 0) {
        const mx = (left[i].x + right[i].x) / 2 - (left[i - 1].x + right[i - 1].x) / 2;
        const mz = (left[i].z + right[i].z) / 2 - (left[i - 1].z + right[i - 1].z) / 2;
        dist += Math.hypot(mx, mz);
      }
      const c = color || [1, 1, 1];
      const lu = worldUV ? left[i].x / worldUV : 0, lv = worldUV ? left[i].z / worldUV : dist / vScale;
      const ru = worldUV ? right[i].x / worldUV : uAcross, rv = worldUV ? right[i].z / worldUV : dist / vScale;
      const L = this.vertex(left[i].x, left[i].y, left[i].z, 0, 1, 0, lu, lv, c[0], c[1], c[2]);
      const R = this.vertex(right[i].x, right[i].y, right[i].z, 0, 1, 0, ru, rv, c[0], c[1], c[2]);
      if (prevL >= 0) {
        // CCW when seen from above (+y): left/right are relative to the travel direction.
        this.idx.push(prevL, prevR, L, prevR, R, L);
      }
      prevL = L; prevR = R;
    }
    return dist;
  }

  /** Vertical wall strip between two polylines of equal length (top and bottom). */
  wall(bottom, top, { vScale = 1, uScale = 1, color = null } = {}) {
    let dist = 0;
    let pb = -1, pt = -1;
    for (let i = 0; i < bottom.length; i++) {
      if (i > 0) dist += Math.hypot(bottom[i].x - bottom[i - 1].x, bottom[i].z - bottom[i - 1].z);
      const c = color || [1, 1, 1];
      const b = this.vertex(bottom[i].x, bottom[i].y, bottom[i].z, 0, 0, 0, dist / uScale, bottom[i].y / vScale, c[0], c[1], c[2]);
      const t = this.vertex(top[i].x, top[i].y, top[i].z, 0, 0, 0, dist / uScale, top[i].y / vScale, c[0], c[1], c[2]);
      if (pb >= 0) this.idx.push(pb, b, t, pb, t, pt);
      pb = b; pt = t;
    }
  }

  build({ computeNormals = false } = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    if (this.hasNormal) g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    if (this.hasUv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.hasColor) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    if (computeNormals) g.computeVertexNormals();
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
