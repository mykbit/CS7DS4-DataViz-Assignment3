import * as d3 from 'd3';

/* -----------------------------
   TRACK STATE
-------------------------------- */
let screenInnerPoints = [];
let screenOuterPoints = [];
let worldScale = 1.0;

let worldCx = 0;
let worldCy = 0;
let screenCx = 0;
let screenCy = 0;
let rotationRad = 0;

/* -----------------------------
   INTERPOLATION
-------------------------------- */
export function interpolatePoints(xs, ys, interpPoints = 2000) {
    const n = xs.length;
    const tOld = Array.from({ length: n }, (_, i) => i / (n - 1));
    const tNew = Array.from({ length: interpPoints }, (_, i) => i / (interpPoints - 1));

    const lerp = (a, b, t) => a + t * (b - a);

    return tNew.map((t) => {
        for (let i = 0; i < tOld.length - 1; i++) {
            if (t >= tOld[i] && t <= tOld[i + 1]) {
                const alpha = (t - tOld[i]) / (tOld[i + 1] - tOld[i]);
                return [lerp(xs[i], xs[i + 1], alpha), lerp(ys[i], ys[i + 1], alpha)];
            }
        }
        return [xs[n - 1], ys[n - 1]];
    });
}

/* -----------------------------
   SCALING
-------------------------------- */
export function updateScaling(
    screenW,
    screenH,
    trackData,
    rotationDeg = 0,
    leftMargin = 0,
    rightMargin = 0
) {
    const { x_inner, y_inner, x_outer, y_outer } = trackData;

    const worldInner = interpolatePoints(x_inner, y_inner);
    const worldOuter = interpolatePoints(x_outer, y_outer);

    const xs = [...worldInner, ...worldOuter].map((p) => p[0]);
    const ys = [...worldInner, ...worldOuter].map((p) => p[1]);

    const xMin = Math.min(...xs);
    const xMax = Math.max(...xs);
    const yMin = Math.min(...ys);
    const yMax = Math.max(...ys);

    worldCx = (xMin + xMax) / 2;
    worldCy = (yMin + yMax) / 2;

    rotationRad = (rotationDeg * Math.PI) / 180;
    const cosR = Math.cos(rotationRad);
    const sinR = Math.sin(rotationRad);

    const rotated = [...worldInner, ...worldOuter].map(([x, y]) => {
        const dx = x - worldCx;
        const dy = y - worldCy;
        return [dx * cosR - dy * sinR + worldCx, dx * sinR + dy * cosR + worldCy];
    });

    const rx = rotated.map((p) => p[0]);
    const ry = rotated.map((p) => p[1]);

    const worldW = Math.max(1, Math.max(...rx) - Math.min(...rx));
    const worldH = Math.max(1, Math.max(...ry) - Math.min(...ry));

    const innerW = screenW - leftMargin - rightMargin;

    const paddingFactor = 0.8;
    worldScale = Math.min(innerW / worldW, screenH / worldH) * paddingFactor;

    screenCx = leftMargin + innerW / 2;
    screenCy = screenH / 2;

    screenInnerPoints = worldInner.map(([x, y]) => worldToScreen(x, y));
    screenOuterPoints = worldOuter.map(([x, y]) => worldToScreen(x, y));
}

/* -----------------------------
   WORLD -> SCREEN
-------------------------------- */
export function worldToScreen(x, y) {
    const dx = x - worldCx;
    const dy = y - worldCy;

    const cosR = Math.cos(rotationRad);
    const sinR = Math.sin(rotationRad);

    const rx = dx * cosR - dy * sinR;
    const ry = dx * sinR + dy * cosR;

    return [rx * worldScale + screenCx, -ry * worldScale + screenCy];
}

/* -----------------------------
   DRAW TRACK
-------------------------------- */
export function drawTrack(trackGroup) {
    trackGroup.selectAll('*').remove();

    const line = d3
        .line()
        .x((d) => d[0])
        .y((d) => d[1]);

    trackGroup
        .append('path')
        .attr('d', line(screenInnerPoints))
        .attr('stroke', '#999')
        .attr('stroke-width', 2)
        .attr('fill', 'none');

    trackGroup
        .append('path')
        .attr('d', line(screenOuterPoints))
        .attr('stroke', '#999')
        .attr('stroke-width', 2)
        .attr('fill', 'none');
}

export function getWorldScale() {
    return worldScale;
}
