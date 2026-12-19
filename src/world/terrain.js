// Chunked terrain mesh built directly from the 20 m heightfield.
import * as THREE from 'three';
import { grassDetailTexture } from './textures.js';

export const CHUNK = 500;

export function chunkKey(x, z) {
  return `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
}

/** Adds a world-space detail texture to a standard material (breaks up tiling/flat colour). */
export function addDetail(material, detailTex, scale = 0.12, strength = 0.35) {
  material.onBeforeCompile = (sh) => {
    sh.uniforms.detailMap = { value: detailTex };
    sh.uniforms.detailScale = { value: scale };
    sh.uniforms.detailStrength = { value: strength };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPosD;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldPosD = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPosD;\nuniform sampler2D detailMap;\nuniform float detailScale;\nuniform float detailStrength;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float dA = texture2D(detailMap, vWorldPosD.xz * detailScale).r;
        float dB = texture2D(detailMap, vWorldPosD.xz * detailScale * 0.11).r;
        diffuseColor.rgb *= mix(1.0, (dA * 0.6 + dB * 0.4) * 2.0, detailStrength);`);
  };
  material.customProgramCacheKey = () => 'detail' + scale + strength;
  return material;
}

export function buildTerrain(geo, groundTex) {
  const { w, h, x0, z0, cell, H } = geo.grid;
  const material = addDetail(new THREE.MeshStandardMaterial({ map: groundTex.texture, roughness: 0.97, metalness: 0 }), grassDetailTexture(), 0.09, 0.45);
  const chunks = new Map();
  const per = Math.round(CHUNK / cell); // cells per chunk
  const bx = geo.bounds;
  const W = bx.x1 - bx.x0, HZ = bx.z1 - bx.z0;
  for (let cj = 0; cj * per < h - 1; cj++) {
    for (let ci = 0; ci * per < w - 1; ci++) {
      const i0 = ci * per, j0 = cj * per;
      const i1 = Math.min(w - 1, i0 + per), j1 = Math.min(h - 1, j0 + per);
      const nx = i1 - i0 + 1, nz = j1 - j0 + 1;
      const pos = new Float32Array(nx * nz * 3);
      const nor = new Float32Array(nx * nz * 3);
      const uv = new Float32Array(nx * nz * 2);
      let k = 0;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const x = x0 + i * cell, z = z0 + j * cell;
          const y = H[j * w + i];
          pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
          const hl = H[j * w + Math.max(0, i - 1)], hr = H[j * w + Math.min(w - 1, i + 1)];
          const hu = H[Math.max(0, j - 1) * w + i], hd = H[Math.min(h - 1, j + 1) * w + i];
          const nxv = hl - hr, nzv = hu - hd, ny = 2 * cell;
          const l = Math.hypot(nxv, ny, nzv);
          nor[k * 3] = nxv / l; nor[k * 3 + 1] = ny / l; nor[k * 3 + 2] = nzv / l;
          uv[k * 2] = (x - bx.x0) / W; uv[k * 2 + 1] = 1 - (z - bx.z0) / HZ;
          k++;
        }
      }
      const idx = [];
      for (let j = 0; j < nz - 1; j++) {
        for (let i = 0; i < nx - 1; i++) {
          const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
          // diagonal a–d, CCW seen from above; matches geo.heightAt interpolation
          idx.push(a, c, d, a, d, b);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, material);
      mesh.receiveShadow = true;
      mesh.name = 'terrain';
      const cx = x0 + (i0 + per / 2) * cell, cz = z0 + (j0 + per / 2) * cell;
      chunks.set(chunkKey(cx, cz), mesh);
    }
  }
  return { chunks, material };
}
