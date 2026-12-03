'use strict';

// Small, reusable WebGL surface composited into the main Canvas at each prop's depth.
const miniatureVolume = (() => {
  const canvas = document.createElement('canvas');
  const tile = 128;
  const columns = 4;
  const large = 256;
  canvas.width = tile * columns + large;
  canvas.height = tile * columns;
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false });
  if (!gl) return null;

  const program = gl.createProgram();
  try {
    for (const [type, source] of [
      [gl.VERTEX_SHADER, `
        attribute vec3 position, normal;
        attribute vec2 uv;
        attribute float material;
        uniform mat3 spin;
        varying vec3 point, facing, raw;
        varying vec2 texturePoint;
        varying float surface;
        void main() {
          vec3 p = spin * position;
          float perspective = 2.9 / (2.9 - p.z);
          gl_Position = vec4(p.x * perspective, -p.y * perspective, -p.z * .48, 1.);
          point = p;
          facing = spin * normal;
          raw = position;
          texturePoint = uv;
          surface = material;
        }`],
      [gl.FRAGMENT_SHADER, `
        #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
        #else
        precision mediump float;
        #endif
        uniform sampler2D photo;
        varying vec3 point, facing, raw;
        varying vec2 texturePoint;
        varying float surface;
        void main() {
          vec4 texel = texture2D(photo, texturePoint);
          if (surface < .5 && texel.a < .18) discard;
          vec3 n = normalize(facing);
          vec3 lamp = normalize(vec3(-.62,-.55,.72));
          vec3 eye = normalize(vec3(0.,0.,2.7) - point);
          float lit = max(0.,dot(n,lamp));
          float rim = pow(1. - abs(dot(n,eye)), 1.7);
          float shine = pow(max(0.,dot(n,normalize(lamp+eye))), surface > 1.5 ? 32. : 19.);
          // Grain is anchored to the model so it rotates with the material.
          float grain = sin(raw.x * 329. + raw.y * 203.) * sin(raw.z * 247. - raw.y * 156.);
          vec3 base = texel.rgb;
          if (surface > .5 && surface < 1.5) {
            bool ribbon = abs(raw.x) < .095 || abs(raw.z) < .09;
            base = ribbon ? vec3(.43,.135,.151) : vec3(.155,.225,.169);
            base *= 1. + grain * (ribbon ? .09 : .052);
            float selvage = max(1. - smoothstep(.004,.012,abs(abs(raw.x)-.087)),
              1. - smoothstep(.004,.012,abs(abs(raw.z)-.083)));
            if (ribbon) base = mix(base, vec3(.49,.31,.16), selvage * .44);
            shine *= ribbon ? .3 : .13;
          } else if (surface > 6.5) {
            base = vec3(.31,.142,.17) * (1. + grain * .11);
            shine *= .28;
          } else if (surface > 5.5) {
            base = mix(vec3(.29,.36,.47), texel.rgb, texel.a);
            base = mix(base, vec3(.48,.57,.68), rim * .18);
            shine *= .58;
          } else if (surface > 3.5) {
            float fibers = sin(raw.y * 205. + sin(raw.z * 39.) * 2.) * sin(raw.x * 135. - raw.z * 51.);
            float mottled = sin(raw.y * 38. + raw.z * 17.) * sin(raw.x * 32. + raw.z * 28.);
            base = vec3(.406,.266,.172) * (1. + fibers * .115 + mottled * .14);
            if (surface > 4.5) {
              float crystals = smoothstep(.03,.68,grain + mottled * .24);
              base = mix(base, vec3(.73,.69,.62), .23 + crystals * .64);
            }
            shine *= surface > 4.5 ? .22 : .071;
          } else if (surface > 1.5) {
            base = surface > 2.5 ? vec3(.31,.207,.102) : vec3(.59,.435,.247);
            base *= 1. + grain * .055;
            if (surface < 2.5) {
              float patina = sin(raw.x * 25. + raw.z * 13.) * sin(raw.y * 32. - raw.z * 17.);
              base *= 1. + patina * .085;
            }
            shine *= surface > 2.5 ? .43 : 1.;
          } else {
            shine *= .062;
          }
          vec3 color = base * (.67 + .42 * lit)
            + base * vec3(.16,.20,.29) * rim
            + shine * vec3(.73,.54,.28) * .49;
          gl_FragColor = vec4(color, surface < .5 ? texel.a : 1.);
        }`],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  } catch (error) {
    console.warn('Miniature lighting was unavailable', error);
    return null;
  }

  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 0);
  const spin = gl.getUniformLocation(program, 'spin');
  const attributes = [['position', 3, 0], ['normal', 3, 3], ['uv', 2, 6], ['material', 1, 8]]
    .map(([name, size, offset]) => [gl.getAttribLocation(program, name), size, offset]);
  const meshes = new WeakMap();
  const sample = document.createElement('canvas');
  const cells = 44;
  sample.width = sample.height = cells + 1;
  const ink = sample.getContext('2d', { willReadFrequently: true });

  function triangle(out, a, b, c, normal, material) {
    const edge1 = b.map((v, i) => v - a[i]);
    const edge2 = c.map((v, i) => v - a[i]);
    const n = normal ?? [
      edge1[1] * edge2[2] - edge1[2] * edge2[1],
      edge1[2] * edge2[0] - edge1[0] * edge2[2],
      edge1[0] * edge2[1] - edge1[1] * edge2[0],
    ];
    [a, b, c].forEach((p, index) => {
      const direction = Array.isArray(n[0]) ? n[index] : n;
      out.push(...p.slice(0, 3), ...direction, p[3] ?? .5, p[4] ?? .5, material);
    });
  }

  function quad(out, a, b, c, d, normal, material) {
    if (normal && Array.isArray(normal[0])) {
      triangle(out, a, b, c, normal.slice(0, 3), material);
      triangle(out, a, c, d, [normal[0], normal[2], normal[3]], material);
    } else {
      triangle(out, a, b, c, normal, material);
      triangle(out, a, c, d, normal, material);
    }
  }

  function box(out, x, top, z, w, h, d, material) {
    const bevel = Math.min(.025, h * .20);
    const profile = [[top, bevel], [top + bevel, 0], [top + h - bevel, 0], [top + h, bevel]];
    const ring = ([y, inset]) => {
      const hw = w / 2 - inset, hd = d / 2 - inset;
      return [[-hw + bevel,-hd],[hw - bevel,-hd],[hw,-hd + bevel],[hw,hd - bevel],
        [hw - bevel,hd],[-hw + bevel,hd],[-hw,hd - bevel],[-hw,-hd + bevel]]
        .map(([px, pz]) => [x + px, y, z + pz]);
    };
    const rings = profile.map(ring);
    for (let i = 0; i < 8; i += 1) {
      const next = (i + 1) % 8;
      triangle(out, [x,top,z], rings[0][i], rings[0][next], [0,-1,0], material);
      triangle(out, [x,top+h,z], rings[3][i], rings[3][next], [0,1,0], material);
      for (let row = 0; row < rings.length - 1; row += 1) {
        quad(out, rings[row][i], rings[row+1][i], rings[row+1][next], rings[row][next], null, material);
      }
    }
  }

  function unitNormal(a, b, c) {
    const n = [a, b, c];
    const length = Math.hypot(a, b, c) || 1;
    return n.map(value => value / length);
  }

  function revolve(out, profile, material) {
    const columns = 48;
    const step = 2 * Math.PI / columns;
    const pointAt = ([y, r], angle) => [Math.cos(angle) * r, y, Math.sin(angle) * r];
    const slopes = profile.slice(0, -1).map(([y, r], row) =>
      unitNormal(profile[row + 1][0] - y, r - profile[row + 1][1], 0));
    const blend = (current, neighbor) => {
      if (!neighbor || current[0] * neighbor[0] + current[1] * neighbor[1] < .64) return current;
      return unitNormal(current[0] + neighbor[0], current[1] + neighbor[1], 0);
    };
    for (let row = 0; row < profile.length - 1; row += 1) {
      const from = blend(slopes[row], slopes[row - 1]);
      const to = blend(slopes[row], slopes[row + 1]);
      const normal = ([radial, vertical], angle) => [radial * Math.cos(angle), vertical, radial * Math.sin(angle)];
      for (let column = 0; column < columns; column += 1) {
        const a = column * step, b = a + step;
        quad(out, pointAt(profile[row], a), pointAt(profile[row + 1], a),
          pointAt(profile[row + 1], b), pointAt(profile[row], b),
          [normal(from,a), normal(to,a), normal(to,b), normal(from,b)], material);
      }
    }
  }

  function bell(out) {
    revolve(out, [[-.39, .01], [-.36, .14], [-.31, .22], [-.24, .27], [-.02, .31],
      [.15, .36], [.28, .47], [.32, .52], [.385, .52], [.42, .48], [.42, .435]], 2);
    revolve(out, [[.42, .435], [.35, .435], [.22, .36], [.05, .29], [-.18, .23],
      [-.285, .14], [-.31, .01]], 3);
    revolve(out, [[-.27, .033], [.38, .032], [.40, .079], [.47, .108], [.54, .091], [.58, .012]], 2);
    for (let i = 0; i < 20; i += 1) {
      const ring = (s, t) => {
        const radius = .108 + .029 * Math.cos(t);
        return [radius * Math.cos(s), -.48 + radius * Math.sin(s), .029 * Math.sin(t)];
      };
      for (let j = 0; j < 8; j += 1) {
        const a = i * Math.PI / 10, b = j * Math.PI / 4;
        quad(out, ring(a, b), ring(a + Math.PI / 10, b), ring(a + Math.PI / 10, b + Math.PI / 4),
          ring(a, b + Math.PI / 4), null, 2);
      }
    }
  }

  function snowGlobe(out) {
    const pointAt = (row, col) => {
      const latitude = row * Math.PI / 24;
      const longitude = col * Math.PI / 20;
      const ring = Math.sin(latitude);
      const x = ring * Math.cos(longitude), z = ring * Math.sin(longitude);
      const y = -Math.cos(latitude);
      return [.445 * x, -.17 + .445 * y, .445 * z,
        .50 + x * .479, .355 + y * .346];
    };
    for (let row = 0; row < 24; row += 1) {
      for (let col = 0; col < 40; col += 1) {
        const points = [pointAt(row, col), pointAt(row + 1, col),
          pointAt(row + 1, col + 1), pointAt(row, col + 1)];
        const normals = points.map(([x, y, z]) => [x, y + .17, z]);
        quad(out, ...points, normals, 6);
      }
    }
    revolve(out, [[.188,.26],[.206,.33],[.24,.34],[.268,.32],[.43,.34],
      [.47,.40],[.55,.41],[.58,.32],[.58,.01]], 7);
    revolve(out, [[.196,.30],[.208,.338],[.232,.341],[.242,.332]], 2);
    revolve(out, [[.495,.403],[.511,.415],[.530,.413],[.54,.404]], 2);
  }

  function pinecone(out) {
    const outline = [[-.53,.055],[-.46,.13],[-.37,.205],[-.27,.28],[-.16,.35],
      [-.035,.40],[.085,.43],[.20,.43],[.31,.40],[.405,.34],[.49,.24],[.55,.10],[.565,.02]];
    revolve(out, outline.map(([y, r]) => [y, r * .74]), 4);
    for (let row = 0; row < outline.length - 1; row += 1) {
      const [height, radius] = outline[row];
      const count = Math.max(5, Math.round(radius * 30));
      for (let index = 0; index < count; index += 1) {
        const seed = row * 3.33 + index * 6.871;
        const theta = (index + row * .47 + .083 * Math.sin(seed)) * Math.PI * 2 / count;
        const cs = Math.cos(theta), sn = Math.sin(theta);
        const width = Math.PI * radius / count * (1.21 + .15 * Math.sin(seed * 1.72));
        const length = .148 + radius * .27 + .025 * Math.sin(seed * 2.4);
        const reach = .071 + .017 * Math.cos(seed * .49);
        const point = (u, v) => {
          const spread = u * width * Math.sin(Math.PI * (.11 + v * .83)) ** .66;
          const edge = u * u;
          const radial = radius * (.69 + .24 * v) + reach * Math.sin(v * Math.PI * .74) * (1 - .29 * edge);
          const y = height + length * (.54 - v) + .041 * edge * v * v - .018 * Math.sin(v * Math.PI);
          return [cs * radial - sn * spread, y, sn * radial + cs * spread];
        };
        const normalAt = (u, v) => {
          const beforeU = point(Math.max(-1, u - .012), v), afterU = point(Math.min(1, u + .012), v);
          const beforeV = point(u, Math.max(0, v - .012)), afterV = point(u, Math.min(1, v + .012));
          const a = afterU.map((value, i) => value - beforeU[i]);
          const b = afterV.map((value, i) => value - beforeV[i]);
          return unitNormal(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
        };
        const edge = [-1, -.74, -.46, -.17, .17, .46, .74, 1];
        const profile = [0, .16, .34, .54, .73, .88, .96, 1];
        for (let ring = 0; ring < profile.length - 1; ring += 1) {
          for (let slice = 0; slice < edge.length - 1; slice += 1) {
            const a = edge[slice], b = edge[slice + 1], v = profile[ring], w = profile[ring + 1];
            const frost = row > 1 && v >= .73 && Math.sin(seed + slice * 1.63) > .23;
            quad(out, point(a,v), point(b,v), point(b,w), point(a,w),
              [normalAt(a,v), normalAt(b,v), normalAt(b,w), normalAt(a,w)], frost ? 5 : 4);
          }
        }
      }
    }
  }

  function shell(out, image, depth, part) {
    const grid = cells + 1;
    ink.clearRect(0, 0, grid, grid);
    ink.drawImage(image, 0, 0, grid, grid);
    const rgba = ink.getImageData(0, 0, grid, grid).data;
    const width = Math.min(1, image.naturalWidth / image.naturalHeight) * 1.31;
    const height = Math.min(1, image.naturalHeight / image.naturalWidth) * 1.31;
    const front = [], back = [];
    const alpha = (x, y) => x < 0 || y < 0 || x >= grid || y >= grid ? 0 : rgba[(y * grid + x) * 4 + 3];
    for (let y = 0; y < grid; y += 1) {
      for (let x = 0; x < grid; x += 1) {
        let distance = 7;
        for (let dy = -6; dy <= 6; dy += 1) {
          for (let dx = -6; dx <= 6; dx += 1) {
            if (alpha(x + dx, y + dy) < 75) distance = Math.min(distance, Math.hypot(dx, dy));
          }
        }
        const index = (y * grid + x) * 4;
        const texture = (rgba[index] + rgba[index + 1] + rgba[index + 2]) / 765;
        const fraction = Math.min(1, distance / 7);
        const crown = Math.sqrt(fraction) * (depth * .92 + texture * depth * .115);
        const u = x / cells, v = y / cells;
        const px = (u - .5) * width, py = (v - .5) * height;
        front.push([px, py, crown, u, v]);
        back.push([px, py, -crown, u, v]);
      }
    }
    const normals = front.map((_, index) => {
      const x = index % grid, y = Math.floor(index / grid);
      const left = front[y * grid + Math.max(0, x - 1)], right = front[y * grid + Math.min(cells, x + 1)];
      const top = front[Math.max(0, y - 1) * grid + x], edge = front[Math.min(cells, y + 1) * grid + x];
      return unitNormal(-(right[2] - left[2]) / (right[0] - left[0]), -(edge[2] - top[2]) / (edge[1] - top[1]), 1);
    });
    const rearNormals = normals.map(([x, y, z]) => [x, y, -z]);
    for (let y = 0; y < cells; y += 1) {
      for (let x = 0; x < cells; x += 1) {
        if (part && y / cells > .38) continue;
        if (Math.max(alpha(x, y), alpha(x + 1, y), alpha(x, y + 1), alpha(x + 1, y + 1)) < 28) continue;
        const a = y * grid + x, b = a + 1, c = a + grid + 1, d = a + grid;
        quad(out, front[a], front[b], front[c], front[d], [normals[a], normals[b], normals[c], normals[d]], 0);
        quad(out, back[d], back[c], back[b], back[a], [rearNormals[d], rearNormals[c], rearNormals[b], rearNormals[a]], 0);
      }
    }
  }

  function mesh(item) {
    if (meshes.has(item)) return meshes.get(item);
    const out = [];
    if (item.name === 'brass-bell') bell(out);
    else if (item.name === 'snow-globe') snowGlobe(out);
    else if (item.name === 'pinecone') pinecone(out);
    else if (item.name === 'gift-box') {
      box(out, 0, -.18, 0, .82, .73, .75, 1);
      box(out, 0, -.29, 0, .89, .13, .82, 1);
      shell(out, item.image, .133, true);
    } else shell(out, item.image, item.thickness, false);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STATIC_DRAW);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, item.image);
    const result = { buffer, texture, count: out.length / 9 };
    meshes.set(item, result);
    return result;
  }

  function drawModel({ item, pose: { pitch, yaw, roll } }) {
    const model = mesh(item);
    const cx = Math.cos(pitch), sx = Math.sin(pitch);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cz = Math.cos(roll), sz = Math.sin(roll);
    gl.uniformMatrix3fv(spin, false, [
      cz * cy, sz * cy, -sy,
      cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx,
      cz * sy * cx + sz * sx, sz * sy * cx - cz * sx, cy * cx,
    ]);
    gl.bindTexture(gl.TEXTURE_2D, model.texture);
    gl.bindBuffer(gl.ARRAY_BUFFER, model.buffer);
    for (const [location, size, offset] of attributes) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 36, offset * 4);
    }
    gl.drawArrays(gl.TRIANGLES, 0, model.count);
  }

  function render(items, inspected) {
    if (gl.isContextLost() || (!items.length && !inspected)) return null;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    items.forEach((entry, index) => {
      const x = index % columns * tile;
      const y = Math.floor(index / columns) * tile;
      gl.viewport(x, canvas.height - y - tile, tile, tile);
      drawModel(entry);
    });
    const detail = inspected ? { x: tile * columns, y: 0, size: large } : null;
    if (detail) {
      gl.viewport(detail.x, canvas.height - large, large, large);
      drawModel(inspected);
    }
    return { canvas, tile, columns, detail };
  }

  return { render };
})();
