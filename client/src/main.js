import './style.css';
import * as d3 from 'd3';
import * as track from './track.js';
import greenFlag from './assets/GreenFlag.png';
import redFlag from './assets/RedFlag.png';
import safetyCar from './assets/SafetyCar.png';
import virtualSafetyCar from './assets/VirtualSafetyCar.png';
import yellowFlag from './assets/YellowFlag.png';
import softTyre from './assets/SoftTyre.png';
import mediumTyre from './assets/MediumTyre.png';
import hardTyre from './assets/HardTyre.png';
import interTyre from './assets/InterTyre.png';
import wetTyre from './assets/WetTyre.png';

/* -----------------------------
   GLOBAL STATE
-------------------------------- */
let frames = [];
let frameIndex = 0;
let playbackSpeed = 1.0;
let paused = false;
let lastTime = null;
let driverColors = {};
let totalLaps = 0;
let trackStatuses = [];
let trackGeometry = {};
let leaderboardRef = null;
let driverPits = {};
let tyreStintsByDriver = {};
let driverLastLap = {};
let tyreDrawState = {};
let currentTrackName = '';
let currentRound = 24;

function resetGlobals() {
    frames = [];
    frameIndex = 0;
    playbackSpeed = 1.0;
    paused = false;
    lastTime = null;
    driverColors = {};
    totalLaps = 0;
    trackStatuses = [];
    trackGeometry = {};
    leaderboardRef = null;
    driverPits = {};
    tyreStintsByDriver = {};
    driverLastLap = {};
    currentTrackName = '';
    tyreDrawState = {};
}

/* -----------------------------
   CACHES / SIZES
-------------------------------- */
let svgSizes = {
    track: { width: 0, height: 0 },
    leaderboard: { width: 0, height: 0 },
    raceControl: { width: 0, height: 0 },
    tyreLegend: { width: 0, height: 0 },
    tyreChart: { width: 0, height: 0 },
};

/* -----------------------------
   CONSTANTS
-------------------------------- */
const FPS = 25;
const API_BASE = 'http://localhost:8000/api/races';
const RIGHT_COLUMN_HEADER_SIZE = 20;

const RACE_STATUS_ICONS = {
    GREEN: greenFlag,
    YELLOW: yellowFlag,
    RED: redFlag,
    SC: safetyCar,
    VSC: virtualSafetyCar,
};

const TYRE_ICONS = {
    SOFT: softTyre,
    MEDIUM: mediumTyre,
    HARD: hardTyre,
    INTERMEDIATE: interTyre,
    WET: wetTyre,
};

const TYRE_COLORS = {
    SOFT: '#ff4d4d',
    MEDIUM: '#ffff66',
    HARD: '#cccccc',
    INTERMEDIATE: '#00cc00',
    WET: '#3399ff',
};

/* -----------------------------
   SVG SETUP & DOM CACHES
-------------------------------- */
const trackSvg = d3.select('#track-svg');
const leaderboardSvg = d3.select('#leaderboard-svg');
const raceControlSvg = d3.select('#race-control-svg');
const tyreCompoundLegendSvg = d3.select('#tyre-compound-legend-svg');
const tyreChartSvg = d3.select('#tyre-chart-svg');

function getSvgSize(svg) {
    const r = svg.node().getBoundingClientRect();
    return { width: r.width, height: r.height };
}

// groups (persistent)
const trackGroup = trackSvg.append('g');
const trackLabelGroup = trackSvg.append('g');
const carsGroup = trackSvg.append('g').attr('class', 'cars');
const leaderboardGroup = leaderboardSvg.append('g').attr('class', 'leaderboard');
const raceControlGroup = raceControlSvg.append('g').attr('class', 'race-control');
const tyreLegendGroup = tyreCompoundLegendSvg.append('g').attr('class', 'tyre-legend');
const tyreChartGroup = tyreChartSvg.append('g').attr('class', 'tyre-chart');

/* -----------------------------
   TRACK HELPERS
-------------------------------- */
function buildLeaderboardReference() {
    const nInterp = 1000;
    const refPoints = track.interpolatePoints(
        trackGeometry.x_inner,
        trackGeometry.y_inner,
        nInterp
    );
    const refX = refPoints.map((p) => p[0]);
    const refY = refPoints.map((p) => p[1]);

    const refCumDist = [0];
    for (let i = 1; i < refX.length; i++) {
        const dx = refX[i] - refX[i - 1];
        const dy = refY[i] - refY[i - 1];
        refCumDist.push(refCumDist[i - 1] + Math.hypot(dx, dy));
    }
    const totalLength = refCumDist[refCumDist.length - 1];

    const points = refX.map((x, i) => ({ x, y: refY[i], i }));
    const qt = d3
        .quadtree()
        .x((d) => d.x)
        .y((d) => d.y)
        .addAll(points);

    leaderboardRef = { refX, refY, refCumDist, totalLength, quadtree: qt };
}

function projectToReferenceFast(x, y, ref = leaderboardRef) {
    if (!ref || !ref.refX || !ref.refY) return 0;
    const found = ref.quadtree.find(x, y);
    let idx = found ? found.i : 0;
    idx = Math.max(0, Math.min(ref.refX.length - 1, idx));
    if (idx < ref.refX.length - 1) {
        const x1 = ref.refX[idx],
            y1 = ref.refY[idx];
        const x2 = ref.refX[idx + 1],
            y2 = ref.refY[idx + 1];
        const vx = x2 - x1,
            vy = y2 - y1;
        const segLen2 = vx * vx + vy * vy;
        if (segLen2 > 0) {
            let t = ((x - x1) * vx + (y - y1) * vy) / segLen2;
            t = Math.max(0, Math.min(1, t));
            const projX = x1 + t * vx;
            const projY = y1 + t * vy;
            const segDist = Math.hypot(projX - x1, projY - y1);
            return ref.refCumDist[idx] + segDist;
        }
    }
    return ref.refCumDist[idx];
}

function getTrackStatus(t) {
    for (const s of trackStatuses) {
        if (s.start_time <= t && (s.end_time === null || t < s.end_time)) {
            switch (s.status) {
                case '1':
                    return 'GREEN';
                case '2':
                    return 'YELLOW';
                case '4':
                    return 'SC';
                case '5':
                    return 'RED';
                case '6':
                case '7':
                    return 'VSC';
            }
        }
    }
    return 'GREEN';
}

/* -----------------------------
   DRAW CARS
-------------------------------- */
function drawCars(frame) {
    const carsData = Object.entries(frame.drivers).map(([code, d]) => {
        const [sx, sy] = track.worldToScreen(d.x, d.y);
        return { code, sx, sy };
    });

    const sel = carsGroup.selectAll('circle.car').data(carsData, (d) => d.code);

    const enter = sel
        .enter()
        .append('circle')
        .attr('class', 'car')
        .attr('r', Math.max(3, 6 * track.getWorldScale()));
    enter
        .merge(sel)
        .attr('cx', (d) => d.sx)
        .attr('cy', (d) => d.sy)
        .attr('fill', (d) => {
            const c = driverColors[d.code] || [255, 255, 255];
            return `rgb(${c[0]},${c[1]},${c[2]})`;
        });

    sel.exit().remove();
}

/* -----------------------------
   LEADERBOARD
-------------------------------- */
function buildStaticLeaderboardElements() {
    const header = leaderboardGroup.selectAll('text.header').data([0]);

    header
        .enter()
        .append('text')
        .attr('class', 'header')
        .attr('x', 20)
        .attr('y', 20)
        .attr('fill', '#fff')
        .attr('font-size', 16)
        .merge(header)
        .text(`Lap: 0/${totalLaps}`);

    if (leaderboardGroup.select('g.rows').empty()) {
        leaderboardGroup.append('g').attr('class', 'rows').attr('transform', 'translate(0,30)');
    }
}

function drawLeaderboard(frame) {
    if (!frame || !frame.drivers) return;

    const driverProgress = [];
    let leaderCode = null;
    let leaderProgress = -Infinity;

    for (const [code, pos] of Object.entries(frame.drivers)) {
        if (pos.x == null || pos.y == null) continue;

        const lap = Math.max(1, parseInt(pos.lap || 1));
        const distance =
            (lap - 1) * (leaderboardRef ? leaderboardRef.totalLength : 0) +
            projectToReferenceFast(pos.x, pos.y, leaderboardRef);

        driverProgress.push({
            code,
            lap,
            progressM: distance,
            color: driverColors[code] || [255, 255, 255],
        });

        if (distance > leaderProgress) {
            leaderProgress = distance;
            leaderCode = code;
        }
    }

    driverProgress.sort((a, b) => b.progressM - a.progressM);

    const displayedLap = leaderCode ? frame.drivers[leaderCode].lap : 1;
    leaderboardGroup.select('text.header').text(`Lap: ${displayedLap}/${totalLaps}`);

    const rowsG = leaderboardGroup.select('g.rows');
    const rows = rowsG.selectAll('text.driver-row').data(driverProgress, (d) => d.code);
    const lineHeight = 16;

    const enter = rows.enter().append('text').attr('class', 'driver-row');

    enter
        .merge(rows)
        .attr('x', 20)
        .attr('y', (d, i) => i * lineHeight + 15)
        .attr('fill', (d) => `rgb(${d.color[0]},${d.color[1]},${d.color[2]})`)
        .attr('font-size', 16)
        .text((d, i) => `${i + 1}. ${d.code}`);

    rows.exit().remove();
}

/* -----------------------------
   RACE CONTROL
-------------------------------- */
function buildStaticRaceControl() {
    // static left margin line + title text
    const { width, height } = svgSizes.raceControl;
    raceControlGroup.selectAll('.static').remove();

    raceControlGroup
        .append('line')
        .attr('class', 'static')
        .attr('x1', 0)
        .attr('y1', 0)
        .attr('x2', 0)
        .attr('y2', height)
        .attr('stroke', '#fff')
        .attr('stroke-width', 2);

    raceControlGroup
        .append('line')
        .attr('class', 'static')
        .attr('x1', 0)
        .attr('y1', height)
        .attr('x2', width)
        .attr('y2', height)
        .attr('stroke', '#fff')
        .attr('stroke-width', 2);

    raceControlGroup
        .append('text')
        .attr('class', 'static title')
        .attr('x', width / 2)
        .attr('y', 8 + RIGHT_COLUMN_HEADER_SIZE)
        .attr('text-anchor', 'middle')
        .attr('fill', '#fff')
        .attr('font-size', RIGHT_COLUMN_HEADER_SIZE)
        .attr('font-weight', 'bold')
        .text('Race Control');

    if (raceControlGroup.select('image.dynamic-icon').empty()) {
        raceControlGroup.append('image').attr('class', 'dynamic-icon');
    }
}

function drawRaceControl(status) {
    const { width, height } = svgSizes.raceControl;
    const padding = 8;
    const availableHeight = height - (padding + RIGHT_COLUMN_HEADER_SIZE + padding);
    const iconSize = Math.min(width * 0.8, availableHeight);
    const iconX = (width - iconSize) / 2;
    const iconY = padding + RIGHT_COLUMN_HEADER_SIZE + padding;

    const img = raceControlGroup.select('image.dynamic-icon');
    img.attr('x', iconX)
        .attr('y', iconY)
        .attr('width', iconSize)
        .attr('height', iconSize)
        .attr('preserveAspectRatio', 'xMidYMid meet')
        .attr('href', RACE_STATUS_ICONS[status] || greenFlag);
}

/* -----------------------------
   TYRE CHART
-------------------------------- */
function prepareTyreChart() {
    const { width, height } = tyreChartSvg.node().getBoundingClientRect();
    tyreChartGroup.selectAll('*').remove();

    const drivers = Object.keys(tyreStintsByDriver);
    if (!drivers.length) return;

    const margin = { top: 40, right: 60, bottom: 40, left: 60 };
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;

    const rowHeight = innerHeight / drivers.length;

    const xScale = d3.scaleLinear().domain([0, totalLaps]).range([0, innerWidth]);
    const yScale = d3.scaleBand().domain(drivers).range([0, innerHeight]);

    /* ---- Top margin line ---- */
    tyreChartGroup
        .append('line')
        .attr('x1', 0)
        .attr('y1', 0)
        .attr('x2', width)
        .attr('y2', 0)
        .attr('stroke', '#fff')
        .attr('stroke-width', 2);

    /* ---- Title ---- */
    tyreChartGroup
        .append('text')
        .attr('x', width / 2)
        .attr('y', 24)
        .attr('text-anchor', 'middle')
        .attr('fill', '#fff')
        .attr('font-size', 18)
        .attr('font-weight', 'bold')
        .text('Tyre Stints');

    const g = tyreChartGroup
        .append('g')
        .attr('transform', `translate(${margin.left}, ${margin.top})`);

    /* ---------------------
       Y AXIS (Drivers)
    --------------------- */
    g.append('line')
        .attr('x1', 0)
        .attr('x2', 0)
        .attr('y1', 0)
        .attr('y2', innerHeight)
        .attr('stroke', '#444')
        .attr('stroke-width', 1);

    drivers.forEach((code) => {
        const y = yScale(code) + rowHeight / 2;

        g.append('text')
            .attr('x', -10)
            .attr('y', y + 4)
            .attr('text-anchor', 'end')
            .attr('fill', '#fff')
            .attr('font-size', Math.min(14, rowHeight * 0.6))
            .text(code);
    });

    g.append('text')
        .attr('x', 15)
        .attr('y', -10) // top
        .attr('text-anchor', 'end')
        .attr('fill', '#fff')
        .attr('font-size', 12)
        .attr('font-weight', 'bold')
        .text('Driver');

    /* ---------------------
       X AXIS (Laps)
    --------------------- */
    const xAxis = d3
        .axisBottom(xScale)
        .ticks(totalLaps)
        .tickFormat((d) => d)
        .tickSizeOuter(0);

    const xAxisGroup = g.append('g').attr('transform', `translate(0, ${innerHeight})`).call(xAxis);
    xAxisGroup.selectAll('path').attr('stroke', '#444');
    xAxisGroup.selectAll('line').attr('stroke', '#444');
    xAxisGroup.selectAll('text').attr('fill', '#aaa').attr('font-size', 10);

    g.append('text')
        .attr('x', innerWidth + 35)
        .attr('y', innerHeight + 5)
        .attr('text-anchor', 'end')
        .attr('fill', '#fff')
        .attr('font-size', 12)
        .attr('font-weight', 'bold')
        .text('Lap');
}

function updateTyreChart(frame) {
    const drivers = Object.keys(tyreStintsByDriver);
    if (!drivers.length) return;

    const margin = { top: 40, right: 60, bottom: 40, left: 60 };
    const { width, height } = tyreChartSvg.node().getBoundingClientRect();
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;
    const rowHeight = innerHeight / drivers.length;

    const xScale = d3.scaleLinear().domain([0, totalLaps]).range([0, innerWidth]);
    const yScale = d3.scaleBand().domain(drivers).range([0, innerHeight]);

    const g = tyreChartGroup.select('g');
    if (g.empty()) return;

    drivers.forEach((code) => {
        const y = yScale(code) + rowHeight / 2;
        const stints = tyreStintsByDriver[code];

        const lastAllowedLap = driverLastLap[code] || 0;

        if (lastAllowedLap === 0) return;

        if (!tyreDrawState[code]) tyreDrawState[code] = 0;

        stints.forEach((stint) => {
            if (stint.startLap > frame.lap) return;

            const effectiveEnd = Math.min(stint.endLap + 1, frame.lap, lastAllowedLap);

            if (effectiveEnd < stint.startLap) return;

            const x1 = xScale(stint.startLap);
            const x2 = xScale(effectiveEnd);

            g.append('line')
                .attr('class', 'tyre-line')
                .attr('x1', x1)
                .attr('y1', y)
                .attr('x2', x2)
                .attr('y2', y)
                .attr('stroke', TYRE_COLORS[stint.compound])
                .attr('stroke-width', rowHeight * 0.2);

            g.append('image')
                .attr('class', 'tyre-icon')
                .attr('x', x1 - rowHeight / 2)
                .attr('y', y - rowHeight / 2)
                .attr('width', rowHeight)
                .attr('height', rowHeight)
                .attr('href', TYRE_ICONS[stint.compound]);
        });
    });
}

function resetTyreChart() {
    tyreChartGroup.selectAll('.tyre-line').remove();
    tyreChartGroup.selectAll('.tyre-icon').remove();
    tyreDrawState = {};
}

/* -----------------------------
   TYRE LEGEND
-------------------------------- */
function buildTyreLegend() {
    const tyres = ['SOFT', 'MEDIUM', 'HARD', 'INTERMEDIATE', 'WET'];
    const padding = 8;
    const { width, height } = svgSizes.tyreLegend;
    tyreLegendGroup.selectAll('*').remove();

    // left margin line
    tyreLegendGroup
        .append('line')
        .attr('x1', 0)
        .attr('y1', 0)
        .attr('x2', 0)
        .attr('y2', height)
        .attr('stroke', '#fff')
        .attr('stroke-width', 2);

    tyreLegendGroup
        .append('text')
        .attr('x', width / 2)
        .attr('y', padding + RIGHT_COLUMN_HEADER_SIZE)
        .attr('text-anchor', 'middle')
        .attr('fill', '#fff')
        .attr('font-size', RIGHT_COLUMN_HEADER_SIZE)
        .attr('font-weight', 'bold')
        .text('Tyre Compounds');

    let y = padding + RIGHT_COLUMN_HEADER_SIZE + padding;
    const iconSize = Math.min(width * 0.6, 24);

    const textSizes = tyres.map((type) => {
        const t = tyreLegendGroup.append('text').text(type).attr('font-size', 12);
        const bbox = t.node().getBBox();
        t.remove();
        return { type, width: bbox.width, height: bbox.height };
    });
    const maxTextWidth = Math.max(...textSizes.map((t) => t.width));
    const totalWidth = iconSize + 4 + maxTextWidth;
    const xStart = (width - totalWidth) / 2;

    tyres.forEach((type) => {
        tyreLegendGroup
            .append('image')
            .attr('x', xStart)
            .attr('y', y)
            .attr('width', iconSize)
            .attr('height', iconSize)
            .attr('href', TYRE_ICONS[type]);

        const textInfo = textSizes.find((t) => t.type === type);
        const textY = y + iconSize / 2 + textInfo.height / 4;

        tyreLegendGroup
            .append('text')
            .attr('x', xStart + iconSize + 4)
            .attr('y', textY)
            .attr('fill', '#fff')
            .attr('font-size', 12)
            .text(type);

        y += iconSize + padding;
    });
}

/* -----------------------------
   TRACK LABEL
-------------------------------- */
function drawTrackLabel(trackName) {
    trackLabelGroup.selectAll('*').remove();
    const { width } = svgSizes.track;
    trackLabelGroup
        .append('text')
        .attr('x', width / 2)
        .attr('y', 25)
        .attr('text-anchor', 'middle')
        .attr('fill', '#fff')
        .attr('font-size', 22)
        .attr('font-weight', 'bold')
        .text(trackName);
}

/* -----------------------------
   RENDER LOOP / ANIMATION
-------------------------------- */
function renderFrame(idx) {
    const frame = frames[idx];
    if (!frame) return;
    const status = getTrackStatus(frame.t);
    drawCars(frame);
    drawLeaderboard(frame);
    drawRaceControl(status);
    updateTyreChart(frame);
}

function animationLoop(timestamp) {
    if (!lastTime) lastTime = timestamp;
    const delta = (timestamp - lastTime) / 1000;
    lastTime = timestamp;

    if (!paused) {
        frameIndex += delta * FPS * playbackSpeed;
        frameIndex = Math.min(frameIndex, frames.length - 1);
        renderFrame(Math.floor(frameIndex));
    }

    requestAnimationFrame(animationLoop);
}

/* -----------------------------
   COMPUTE driver last lap
-------------------------------- */
function computeDriverLastLap(framesData) {
    const lastLap = {};
    framesData.forEach((frame) => {
        if (!frame.drivers) return;
        for (const [code, d] of Object.entries(frame.drivers)) {
            if (d.lap != null) {
                const lap = Number(d.lap);
                if (!lastLap[code] || lap > lastLap[code]) lastLap[code] = lap;
            }
        }
    });
    return lastLap;
}

/* -----------------------------
   TYRE STINT BUILD
-------------------------------- */
function buildTyreStintsFromPits(driverPitsLocal) {
    const stintsByDriver = {};
    for (const [driver, laps] of Object.entries(driverPitsLocal)) {
        const sortedLaps = Object.entries(laps)
            .map(([lap, compound]) => [Number(lap), compound])
            .sort((a, b) => a[0] - b[0]);
        const stints = [];
        let current = null;
        for (const [lap, compound] of sortedLaps) {
            if (current) {
                current.endLap = lap - 1;
                stints.push(current);
            }
            current = { startLap: lap, endLap: totalLaps, compound };
        }
        if (current) stints.push(current);
        stintsByDriver[driver] = stints;
    }
    return stintsByDriver;
}

/* -----------------------------
   RESIZE / INIT helpers
-------------------------------- */
function cacheSvgSizes() {
    svgSizes.track = getSvgSize(trackSvg);
    svgSizes.leaderboard = getSvgSize(leaderboardSvg);
    svgSizes.raceControl = getSvgSize(raceControlSvg);
    svgSizes.tyreLegend = getSvgSize(tyreCompoundLegendSvg);
    svgSizes.tyreChart = getSvgSize(tyreChartSvg);
}

/* -----------------------------
   BOOTSTRAP
-------------------------------- */
async function fetchRace(round) {
    const url = `${API_BASE}/2025/round/${round}`;
    return fetch(url).then((r) => {
        if (!r.ok) throw new Error(`Failed to load ${url}`);
        return r.json();
    });
}

function setupRoundSelector() {
    const input = document.getElementById('round-input');
    if (!input) {
        console.error('round-input element not found');
        return;
    }

    input.value = String(currentRound);

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            const val = Number(input.value);
            if (val >= 1 && val <= 24 && val !== currentRound) {
                currentRound = val;
                console.log(`Loading data for round ${currentRound}...`);
                resetState();
                init().catch((err) => {
                    console.error('Error re-initializing for new round:', err);
                });
            }
        }
    });
}

function setupPlaybackControls() {
    window.addEventListener('keydown', (e) => {
        if (e.code === 'Space') {
            paused = !paused;
            renderFrame(Math.floor(frameIndex));
        }
        if (e.code === 'ArrowUp') playbackSpeed *= 2;
        if (e.code === 'ArrowDown') playbackSpeed = Math.max(0.25, playbackSpeed / 2);
        if (e.code === 'KeyR') {
            frameIndex = 0;
            playbackSpeed = 1.0;
            resetTyreChart();
            renderFrame(0);
        }
        if (e.code === 'KeyP') {
            playbackSpeed = 1.0;
        }
    });
}

function resetState() {
    resetGlobals();
    carsGroup.selectAll('*').remove();
    leaderboardGroup.selectAll('*').remove();
    resetTyreChart();
    raceControlGroup.selectAll('image.dynamic-icon').remove();
    trackLabelGroup.selectAll('*').remove();
    trackGroup.selectAll('*').remove();
}

async function init() {
    try {
        cacheSvgSizes();

        const data = await fetchRace(currentRound);

        frames = data.frames || [];
        driverColors = data.driver_colors || {};
        driverPits = data.driver_pits || {};
        trackStatuses = data.track_statuses || [];
        totalLaps = data.total_laps || 0;

        trackGeometry = {
            x_inner: data.track.inner.map((p) => p[0]),
            y_inner: data.track.inner.map((p) => p[1]),
            x_outer: data.track.outer.map((p) => p[0]),
            y_outer: data.track.outer.map((p) => p[1]),
        };

        currentTrackName = data.track && data.track.name ? data.track.name : '';

        const dataRotation = data.rotation ?? 0;

        const trackRect = document.getElementById('track-container').getBoundingClientRect();
        const leaderboardRect = document
            .getElementById('leaderboard-container')
            .getBoundingClientRect();
        const raceControlRect = document
            .getElementById('race-control-container')
            .getBoundingClientRect();

        trackSvg.attr('viewBox', `0 0 ${trackRect.width} ${trackRect.height}`);
        leaderboardSvg.attr('viewBox', `0 0 ${leaderboardRect.width} ${leaderboardRect.height}`);
        raceControlSvg.attr('viewBox', `0 0 ${raceControlRect.width} ${raceControlRect.height}`);
        tyreCompoundLegendSvg.attr(
            'viewBox',
            `0 0 ${svgSizes.tyreLegend.width} ${svgSizes.tyreLegend.height}`
        );
        tyreChartSvg.attr(
            'viewBox',
            `0 0 ${svgSizes.tyreChart.width} ${svgSizes.tyreChart.height}`
        );

        track.updateScaling(trackRect.width, trackRect.height, trackGeometry, dataRotation, 0, 0);

        buildLeaderboardReference();

        drawTrackLabel(currentTrackName);
        track.drawTrack(trackGroup);
        buildStaticLeaderboardElements();
        buildStaticRaceControl();

        buildTyreLegend();
        driverLastLap = computeDriverLastLap(frames);
        tyreStintsByDriver = buildTyreStintsFromPits(driverPits);
        prepareTyreChart();

        requestAnimationFrame(animationLoop);
    } catch (error) {
        console.error('Error initializing:', error);
    }
}

setupRoundSelector();
init().then(() => setupPlaybackControls());
