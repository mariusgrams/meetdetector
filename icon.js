// Draws the extension icon as raw RGBA pixels.
// Used by background.js (toolbar icon incl. red "in meeting" dot) and by
// the build script that generates the static PNGs in /icons.
//
// All shapes are defined on a 128x128 grid and scaled to the requested size.

(function (root) {
  const BG = [24, 24, 27];       // #18181b
  const GLYPH = [255, 255, 255]; // camera
  const DOT = [239, 68, 68];     // #ef4444

  // Dot in the top-right corner; a transparent ring around it separates it from the icon.
  const DOT_CX = 104, DOT_CY = 24, DOT_R = 18, DOT_GAP_R = 25;

  function inRoundRect(x, y, x0, y0, x1, y1, r) {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const dx = Math.max(x0 + r - x, 0, x - (x1 - r));
    const dy = Math.max(y0 + r - y, 0, y - (y1 - r));
    return dx * dx + dy * dy <= r * r;
  }

  function inCircle(x, y, cx, cy, r) {
    const dx = x - cx, dy = y - cy;
    return dx * dx + dy * dy <= r * r;
  }

  // Camera lens: trapezoid opening to the right.
  function inLens(x, y) {
    if (x < 84 || x > 104) return false;
    const t = (x - 84) / 20;           // 0 at body, 1 at right edge
    const top = 61 - t * 12;           // 61 -> 49
    const bottom = 75 + t * 12;        // 75 -> 87
    return y >= top && y <= bottom;
  }

  // Returns [r, g, b, a] (0-255, a 0-1) for a point on the 128 grid.
  function sample(x, y, inMeeting) {
    if (inMeeting && inCircle(x, y, DOT_CX, DOT_CY, DOT_GAP_R)) {
      return inCircle(x, y, DOT_CX, DOT_CY, DOT_R) ? [...DOT, 1] : null;
    }
    if (!inRoundRect(x, y, 4, 4, 124, 124, 28)) return null;
    if (inRoundRect(x, y, 24, 46, 82, 90, 10) || inLens(x, y)) return [...GLYPH, 1];
    return [...BG, 1];
  }

  function renderIcon(size, inMeeting) {
    const SS = 4; // 4x4 supersampling for smooth edges
    const scale = 128 / size;
    const data = new Uint8ClampedArray(size * size * 4);

    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let sy = 0; sy < SS; sy++) {
          for (let sx = 0; sx < SS; sx++) {
            const c = sample((px + (sx + 0.5) / SS) * scale, (py + (sy + 0.5) / SS) * scale, inMeeting);
            if (c) { r += c[0]; g += c[1]; b += c[2]; a += 1; }
          }
        }
        const i = (py * size + px) * 4;
        if (a > 0) {
          data[i] = r / a;
          data[i + 1] = g / a;
          data[i + 2] = b / a;
          data[i + 3] = (a / (SS * SS)) * 255;
        }
      }
    }
    return data;
  }

  root.renderIcon = renderIcon;
  if (typeof module !== "undefined") module.exports = { renderIcon };
})(typeof self !== "undefined" ? self : globalThis);
