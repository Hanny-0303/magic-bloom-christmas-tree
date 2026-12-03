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
        precision mediump float;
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
            base *= 1. + grain * (ribbon ? .115 : .075);
            shine *= ribbon ? .3 : .13;
          } else if (surface > 6.5) {
            base = vec3(.31,.142,.17) * (1. + grain * .11);
            shine *= .28;
          } else if (surface > 5.5) {
            base = mix(vec3(.29,.36,.47), texel.rgb, texel.a);
            shine *= .70;
          } else if (surface > 3.5) {
            base = surface > 4.5 ? vec3(.67,.59,.48) : vec3(.305,.185,.112);
            base *= 1. + grain * .18;
            shine *= surface > 4.5 ? .19 : .09;
          } else if (surface > 1.5) {
            base = surface > 2.5 ? vec3(.31,.207,.102) : vec3(.59,.435,.247);
            base *= 1. + grain * .09;
            if (surface < 2.5) {
              float patina = sin(raw.x * 25. + raw.z * 13.) * sin(raw.y * 32. - raw.z * 17.);
              base *= 1. + patina * .12;
            }
            shine *= surface > 2.5 ? .43 : 1.;
          } else {
            shine *= .065;
          }
          vec3 color = base * (.63 + .47 * lit)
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
  const cells = 36;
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
    const a = [x - w / 2, top, z - d / 2];
    const b = [x + w / 2, top, z - d / 2];
    const c = [x + w / 2, top + h, z - d / 2];
    const e = [x - w / 2, top + h, z - d / 2];
    const front = p => [p[0], p[1], p[2] + d];
    const [fa, fb, fc, fe] = [a, b, c, e].map(front);
    quad(out, a, b, c, e, [0, 0, -1], material);
    quad(out, fa, fb, fc, fe, [0, 0, 1], material);
    quad(out, a, b, fb, fa, [0, -1, 0], material);
    quad(out, e, c, fc, fe, [0, 1, 0], material);
    quad(out, a, e, fe, fa, [-1, 0, 0], material);
    quad(out, b, c, fc, fb, [1, 0, 0], material);
  }

  function revolve(out, profile, material) {
    const pointAt = ([y, r], angle) => [Math.cos(angle) * r, y, Math.sin(angle) * r];
    for (let row = 0; row < profile.length - 1; row += 1) {
      for (let column = 0; column < 36; column += 1) {
        const a = column * Math.PI / 18;
        const b = a + Math.PI / 18;
        const [y, r] = profile[row], [nextY, nextR] = profile[row + 1];
        const normal = angle => [(nextY - y) * Math.cos(angle), r - nextR, (nextY - y) * Math.sin(angle)];
        quad(out, pointAt(profile[row], a), pointAt(profile[row + 1], a),
          pointAt(profile[row + 1], b), pointAt(profile[row], b),
          [normal(a), normal(a), normal(b), normal(b)], material);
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
    const outline = [[-.50,.08],[-.39,.19],[-.25,.31],[-.09,.39],[.08,.44],
      [.24,.43],[.39,.34],[.50,.20],[.55,.03]];
    revolve(out, outline.map(([y, r]) => [y, r * .79]), 4);
    for (let row = 0; row < outline.length - 1; row += 1) {
      const [y, radius] = outline[row];
      const count = Math.max(4, Math.round(radius * 25));
      for (let index = 0; index < count; index += 1) {
        const theta = (index + row * .43) * Math.PI * 2 / count;
        const cs = Math.cos(theta), sn = Math.sin(theta);
        const width = (Math.PI * 2 * radius / count) * .53;
        const length = .20 + .044 * Math.sin(row * .49 + index);
        const scaleAt = (v, u) => {
          const spread = Math.sin(Math.PI * (v * .87 + .04)) ** .67 * width * u;
          const curve = radius * (.75 + .25 * v) + .075 * Math.sin(v * Math.PI / 2) * (1 - .42 * u * u);
          const py = y + .123 - v * length + .053 * v * v * u * u;
          return [cs * curve - sn * spread, py, sn * curve + cs * spread];
        };
        for (let ring = 0; ring < 4; ring += 1) {
          for (let slice = 0; slice < 6; slice += 1) {
            const v = ring / 4, next = (ring + 1) / 4;
            const u = slice / 3 - 1, edge = (slice + 1) / 3 - 1;
            const frost = ring === 3 && row > 0 && (index + row) % 3 !== 0;
            quad(out, scaleAt(v, u), scaleAt(next, u), scaleAt(next, edge),
              scaleAt(v, edge), null, frost ? 5 : 4);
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
        const crown = Math.sqrt(Math.min(1, distance / 7)) * (depth * .88 + texture * depth * .2);
        const u = x / cells, v = y / cells;
        const px = (u - .5) * width, py = (v - .5) * height;
        front.push([px, py, crown, u, v]);
        back.push([px, py, -crown, u, v]);
      }
    }
    for (let y = 0; y < cells; y += 1) {
      for (let x = 0; x < cells; x += 1) {
        if (part && y / cells > .38) continue;
        if (Math.max(alpha(x, y), alpha(x + 1, y), alpha(x, y + 1), alpha(x + 1, y + 1)) < 28) continue;
        const a = y * grid + x, b = a + 1, c = a + grid + 1, d = a + grid;
        quad(out, front[a], front[b], front[c], front[d], null, 0);
        quad(out, back[d], back[c], back[b], back[a], null, 0);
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
