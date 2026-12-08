const templates = {
    "A3": [297, 420],
    "A4": [210, 297],
    "A5": [148, 210],
    "A6": [105, 148]
};

const defaultTemplate = "A4";
const defaultFontPreset = "noto-serif-sc";

const fontPresets = {
    "noto-serif-sc": {
        family: "\"Noto Serif SC\", \"Noto Serif CJK SC\", \"Source Han Serif SC\", serif",
        loadFamily: "Noto Serif SC"
    },
    "noto-sans-sc": {
        family: "\"Noto Sans SC\", \"Noto Sans CJK SC\", \"Source Han Sans SC\", sans-serif",
        loadFamily: "Noto Sans SC"
    },
    "zcool-xiaowei": {
        family: "\"ZCOOL XiaoWei\", \"Noto Serif SC\", serif",
        loadFamily: "ZCOOL XiaoWei"
    },
    "ma-shan-zheng": {
        family: "\"Ma Shan Zheng\", \"Noto Serif SC\", serif",
        loadFamily: "Ma Shan Zheng"
    }
};

const gridColorTemplates = {
    "black": { label: "Black", line: "#000000", inner: "#1c1c1c" },
    "slate": { label: "Slate", line: "#3f4d5a", inner: "#738394" },
    "green": { label: "Green", line: "#0f824a", inner: "#13b061" },
    "blue": { label: "Blue", line: "#355f8a", inner: "#7f9fbe" },
    "red": { label: "Red", line: "#8f2f2f", inner: "#bc7a7a" },
};

const textColorTemplates = {
    "black": { label: "Black", color: "#000000" },
    "dark": { label: "Dark", color: "#303030" },
    "medium": { label: "Medium", color: "#5a5a5a" },
    "light": { label: "Light", color: "#8a8a8a" },
    "very-light": { label: "Very Light", color: "#b0b0b0" }
};

const glyphRender = {
    fontSizeRatio: 0.6
};

const huiGongRect = {
    widthRatio: 0.50,
    heightRatio: 0.8
};

const cssPxPerMm = 96 / 25.4;
const autoGenerateTextDelayMs = 320;
const autoGenerateFieldDelayMs = 140;

let lastRenderState = null;
let autoGenerateTimerId = null;
let generateVersion = 0;

const debugPrinting = false;

(function() {
    setupAutoGenerate();
    setupTemplates();
    setupColorTemplates();
    setExportReady(false);
    scheduleGenerate(0);
})();

async function exportPdf() {
    setExportReady(false);

    let renderState = lastRenderState;

    if (!renderState) {
        renderState = await prepareRenderState({
            reportFormValidity: true
        });
    }

    if (!renderState || renderState.diagnostics.errors.length > 0) {
        setExportReady(Boolean(lastRenderState));
        return;
    }

    lastRenderState = renderState;
    try {
        await exportSvgPagesToPdf(renderState.svgs, renderState.layout.pageMm, renderState.settings.page.dpi);
    } catch (error) {
        console.error("Failed to export PDF:", error);
    } finally {
        setExportReady(true);
    }
}

async function prepareRenderState({ reportFormValidity }) {
    const form = document.querySelector("#calligraphy-form");
    if (!form) {
        return null;
    }

    if (!form.checkValidity()) {
        if (reportFormValidity) {
            form.reportValidity();
        }
        return null;
    }

    const settings = readSettings();
    const layout = buildLayout(settings);
    const diagnostics = validateLayout(settings, layout);

    renderLayoutStatus(diagnostics, layout);

    if (diagnostics.errors.length > 0) {
        return { settings, layout, diagnostics, renderModel: null, svgs: null };
    }

    const renderModel = buildRenderModel(settings, layout);
    await ensureRenderFontLoaded(settings.textStyle.fontPreset);
    const svgs = renderSvgPages(layout, settings, renderModel);

    return { settings, layout, diagnostics, renderModel, svgs };
}

function setupAutoGenerate() {
    const form = document.querySelector("#calligraphy-form");
    if (!form) {
        return;
    }

    form.addEventListener("input", event => {
        const target = event.target;
        if (!isAutoGenerateTarget(target)) {
            return;
        }

        const delay = target.id === "input-text"
            ? autoGenerateTextDelayMs
            : autoGenerateFieldDelayMs;
        scheduleGenerate(delay);
    });

    form.addEventListener("change", event => {
        const target = event.target;
        if (!isAutoGenerateTarget(target)) {
            return;
        }

        scheduleGenerate(autoGenerateFieldDelayMs);
    });
}

function scheduleGenerate(delayMs) {
    generateVersion += 1;
    const requestVersion = generateVersion;

    if (autoGenerateTimerId !== null) {
        clearTimeout(autoGenerateTimerId);
    }

    // Any edits invalidate export until a fresh render succeeds.
    lastRenderState = null;
    setExportReady(false);

    autoGenerateTimerId = setTimeout(() => {
        autoGenerateTimerId = null;
        void renderPreviewForVersion(requestVersion, false);
    }, delayMs);
}

async function renderPreviewForVersion(requestVersion, reportFormValidity) {
    const renderState = await prepareRenderState({
        reportFormValidity
    });

    // Ignore stale async results if newer changes were queued while rendering.
    if (requestVersion !== generateVersion) {
        return;
    }

    if (!renderState || renderState.diagnostics.errors.length > 0) {
        mountPreview(null);
        lastRenderState = null;
        setExportReady(false);
        return;
    }

    mountPreview(renderState.svgs);
    lastRenderState = renderState;
    setExportReady(true);
}

function isAutoGenerateTarget(target) {
    if (!(target instanceof Element)) {
        return false;
    }

    if (!target.matches("input, textarea, select")) {
        return false;
    }

    if (target instanceof HTMLInputElement && (target.type === "button" || target.type === "submit")) {
        return false;
    }

    return true;
}

async function exportSvgPagesToPdf(svgs, pageMm, dpi) {
    if (!Array.isArray(svgs) || svgs.length === 0) {
        throw new Error("No rendered pages are available for PDF export.");
    }

    const jsPdfNamespace = window.jspdf;
    if (!jsPdfNamespace || typeof jsPdfNamespace.jsPDF !== "function") {
        throw new Error("jsPDF is not available.");
    }

    const orientation = pageMm.width > pageMm.height ? "landscape" : "portrait";
    const JsPDF = jsPdfNamespace.jsPDF;
    const doc = new JsPDF({
        orientation,
        unit: "mm",
        format: [pageMm.width, pageMm.height],
        putOnlyUsedFonts: true,
        compress: true
    });

    const pageDpi = Number.isFinite(dpi) && dpi > 0 ? dpi : 300;

    for (let i = 0; i < svgs.length; i++) {
        if (i > 0) {
            doc.addPage([pageMm.width, pageMm.height], orientation);
        }

        const pageImage = await rasterizeSvgPage(svgs[i], pageMm, pageDpi);
        doc.addImage(pageImage, "PNG", 0, 0, pageMm.width, pageMm.height, undefined, "FAST");
    }

    doc.save(buildPdfFileName());
}

async function rasterizeSvgPage(svg, pageMm, dpi) {
    const canvasWidth = Math.max(1, Math.round((pageMm.width / 25.4) * dpi));
    const canvasHeight = Math.max(1, Math.round((pageMm.height / 25.4) * dpi));

    const svgClone = svg.cloneNode(true);
    svgClone.setAttribute("width", `${canvasWidth}`);
    svgClone.setAttribute("height", `${canvasHeight}`);

    const serialized = new XMLSerializer().serializeToString(svgClone);
    const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);

    try {
        const image = await loadImage(url);
        const canvas = document.createElement("canvas");
        canvas.width = canvasWidth;
        canvas.height = canvasHeight;

        const ctx = canvas.getContext("2d");
        if (!ctx) {
            throw new Error("2D canvas context is unavailable.");
        }

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvasWidth, canvasHeight);
        ctx.drawImage(image, 0, 0, canvasWidth, canvasHeight);

        return canvas.toDataURL("image/png");
    } finally {
        URL.revokeObjectURL(url);
    }
}

function loadImage(url) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Failed to rasterize SVG page for PDF export."));
        image.src = url;
    });
}

function buildPdfFileName() {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    return `calligraphy-sheet-${stamp}.pdf`;
}

function setExportReady(isReady) {
    const button = document.querySelector("#export-pdf-btn");
    if (button) {
        button.disabled = !isReady;
    }
}

function readSettings() {
    const q = el => document.querySelector(el).value;
    const f = el => parseFloat(q(el));

    return {
        "text": q("#input-text"),
        "page": {
            "width": f("#page-width"),
            "height": f("#page-height"),
            "dpi": f("#page-dpi"),
            "marginX": f("#page-margin-x"),
            "marginY": f("#page-margin-y")
        },
        "grid": {
            "type": q("#grid-type"),
            "cellSize": f("#grid-cell-size"),
            "lineWidth": f("#grid-line-width"),
            "innerLineWidth": f("#grid-inner-line-width"),
            "lineColor": q("#grid-line-color"),
            "innerLineColor": q("#grid-inner-line-color")
        },
        "textStyle": {
            "color": q("#text-color"),
            "fontPreset": q("#text-font-preset")
        }
    };
}

function buildLayout(settings) {
    const pageWidth = settings.page.width;
    const pageHeight = settings.page.height;
    const marginX = settings.page.marginX;
    const marginY = settings.page.marginY;
    const contentWidth = pageWidth - (marginX * 2);
    const contentHeight = pageHeight - (marginY * 2);

    const cellSize = settings.grid.cellSize;
    const cols = Math.floor(contentWidth / cellSize);
    const rows = Math.floor(contentHeight / cellSize);
    const usedWidth = cols * cellSize;
    const usedHeight = rows * cellSize;

    // Center fitted cells inside the printable area when there is remainder space.
    const gridOriginX = marginX + Math.max(0, (contentWidth - usedWidth) / 2);
    const gridOriginY = marginY + Math.max(0, (contentHeight - usedHeight) / 2);

    return {
        "pageMm": {
            "width": pageWidth,
            "height": pageHeight,
            "dpi": settings.page.dpi
        },
        "contentMm": {
            "x": marginX,
            "y": marginY,
            "width": contentWidth,
            "height": contentHeight
        },
        "gridMm": {
            "x": gridOriginX,
            "y": gridOriginY,
            "cellSize": cellSize,
            "cols": cols,
            "rows": rows,
            "usedWidth": usedWidth,
            "usedHeight": usedHeight,
            "count": Math.max(0, cols * rows)
        }
    };
}

function buildRenderModel(settings, layout) {
    const text = String(settings.text || "")
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n");
    const pageCellCount = layout.gridMm.count;
    const cols = layout.gridMm.cols;
    const pageMaps = new Map();
    const pageBreakHints = [];
    let consumedCells = 0;

    let row = 0;
    let col = 0;
    let previousAdvanceWasAutoWrap = false;

    for (let sourceIndex = 0; sourceIndex < text.length; sourceIndex++) {
        const char = text[sourceIndex];

        if (char === "\n") {
            if (!previousAdvanceWasAutoWrap) {
                row += 1;
            }
            col = 0;
            previousAdvanceWasAutoWrap = false;
            continue;
        }

        const absoluteCellIndex = (row * cols) + col;
        const pageIndex = Math.floor(absoluteCellIndex / pageCellCount);
        const localCellIndex = absoluteCellIndex % pageCellCount;
        const renderChar = /\s/.test(char) ? "" : char;

        if (pageIndex > 0) {
            pageBreakHints.push({
                char,
                charIndex: sourceIndex,
                page: pageIndex + 1,
                reason: "page-capacity"
            });
        }

        if (!pageMaps.has(pageIndex)) {
            pageMaps.set(pageIndex, new Map());
        }
        pageMaps.get(pageIndex).set(localCellIndex, renderChar);
        consumedCells += 1;

        col += 1;
        if (col >= cols) {
            row += 1;
            col = 0;
            previousAdvanceWasAutoWrap = true;
        } else {
            previousAdvanceWasAutoWrap = false;
        }
    }

    const lastPageIndex = pageMaps.size > 0
        ? Math.max(...Array.from(pageMaps.keys()))
        : 0;
    const pageCount = Math.max(1, lastPageIndex + 1);

    const pages = [];
    for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
        const cellMap = pageMaps.get(pageIndex) || new Map();
        const cells = [];

        for (let row = 0; row < layout.gridMm.rows; row++) {
            for (let col = 0; col < layout.gridMm.cols; col++) {
                const index = row * layout.gridMm.cols + col;
                const x = layout.gridMm.x + (col * layout.gridMm.cellSize);
                const y = layout.gridMm.y + (row * layout.gridMm.cellSize);
                cells.push({
                    index,
                    row,
                    col,
                    x,
                    y,
                    size: layout.gridMm.cellSize,
                    char: cellMap.get(index) || ""
                });
            }
        }

        pages.push({
            index: pageIndex,
            cells
        });
    }

    return {
        pages,
        pagination: {
            pageCount,
            consumedCells,
            pageBreakHints
        }
    };
}

function validateLayout(settings, layout) {
    const errors = [];
    const warnings = [];

    const finite = (name, value) => {
        if (!Number.isFinite(value)) {
            errors.push(`${name} must be a valid number.`);
            return false;
        }
        return true;
    };

    finite("Page width", settings.page.width);
    finite("Page height", settings.page.height);
    finite("Margin X", settings.page.marginX);
    finite("Margin Y", settings.page.marginY);
    finite("Grid cell size", settings.grid.cellSize);
    finite("Grid line width", settings.grid.lineWidth);
    finite("Grid inner line width", settings.grid.innerLineWidth);

    if (settings.page.width <= 0 || settings.page.height <= 0) {
        errors.push("Page width and height must be greater than 0.");
    }

    if (settings.grid.cellSize <= 0) {
        errors.push("Grid cell size must be greater than 0.");
    }

    if ((settings.page.marginX * 2) >= settings.page.width || (settings.page.marginY * 2) >= settings.page.height) {
        errors.push("Margins are too large for the selected page size.");
    }

    if (layout.gridMm.cols < 1 || layout.gridMm.rows < 1) {
        errors.push("Grid cell size is too large to fit any cell in the printable area.");
    }

    if (settings.grid.lineWidth > settings.grid.cellSize) {
        warnings.push("Grid line width is larger than cell size and may dominate rendering.");
    }

    if (settings.grid.innerLineWidth > settings.grid.cellSize) {
        warnings.push("Inner line width is larger than cell size and may dominate rendering.");
    }

    return { errors, warnings };
}

function renderLayoutStatus(diagnostics, layout) {
    const lines = [];

    if (diagnostics.errors.length > 0) {
        lines.push("Cannot generate preview:");
        diagnostics.errors.forEach(err => lines.push(`- ${err}`));
    } else {
        lines.push(`${layout.gridMm.cols} x ${layout.gridMm.rows} cells (${layout.gridMm.count} total).`);
        if (diagnostics.warnings.length > 0) {
            lines.push("Warnings:");
            diagnostics.warnings.forEach(warn => lines.push(`- ${warn}`));
        }
    }

    const text = lines.join("\n");
    const status = document.querySelector("#generate-status");
    if (status) {
        status.textContent = text;
        status.style.color = diagnostics.errors.length > 0 ? "#9f1111" : "inherit";
    }

    if (debugPrinting || diagnostics.errors.length > 0 || diagnostics.warnings.length > 0) {
        (diagnostics.errors.length > 0 ? console.error : console.info)(text);
    }
}


function renderSvgPages(layout, settings, renderModel) {
    return renderModel.pages.map(page => renderSvgPage(layout, settings, page));
}

function renderSvgPage(layout, settings, pageModel) {
    const svgNs = "http://www.w3.org/2000/svg";
    const pageW = layout.pageMm.width;
    const pageH = layout.pageMm.height;
    const cellSize = layout.gridMm.cellSize;

    const svg = document.createElementNS(svgNs, "svg");
    svg.setAttribute("xmlns", svgNs);
    svg.setAttribute("viewBox", `0 0 ${pageW} ${pageH}`);
    svg.setAttribute("width", `${pageW}mm`);
    svg.setAttribute("height", `${pageH}mm`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Calligraphy grid preview");

    svg.appendChild(svgRect(0, 0, pageW, pageH, {
        fill: "#ffffff",
        stroke: "#777",
        "stroke-width": "0.25"
    }));

    svg.appendChild(svgRect(layout.contentMm.x, layout.contentMm.y, layout.contentMm.width, layout.contentMm.height, {
        fill: "none",
        stroke: "#d2d2d2",
        "stroke-width": "0.2",
        "stroke-dasharray": "1.5 1.5"
    }));

    const fontSizeMm = cellSize * glyphRender.fontSizeRatio;
    const textPreset = getFontPreset(settings.textStyle.fontPreset);
    const huiGongGuide = {
        width: cellSize * huiGongRect.widthRatio,
        height: cellSize * huiGongRect.heightRatio
    };

    for (const cell of pageModel.cells) {
        if (shouldRenderGrids(settings.grid.type)) {
            svg.appendChild(svgRect(cell.x, cell.y, cell.size, cell.size, {
                fill: "none",
                stroke: settings.grid.lineColor,
                "stroke-width": `${settings.grid.lineWidth}`
            }));

            drawInnerGrid(svg, settings.grid.type, cell.x, cell.y, cellSize, settings.grid.innerLineColor, settings.grid.innerLineWidth, huiGongGuide);
        }

        if (cell.char) {
            const placement = getGlyphPlacement(cell.char, cell.x, cell.y, cellSize, fontSizeMm, textPreset.family);

            const text = document.createElementNS(svgNs, "text");
            text.setAttribute("x", `${placement.x}`);
            text.setAttribute("y", `${placement.y}`);
            text.setAttribute("text-anchor", placement.textAnchor);
            text.setAttribute("dominant-baseline", placement.dominantBaseline);
            text.setAttribute("font-size", `${placement.fontSizeMm}`);
            text.setAttribute("font-family", textPreset.family);
            text.setAttribute("fill", settings.textStyle.color);
            text.textContent = cell.char;
            svg.appendChild(text);
        }
    }

    return svg;
}

function shouldRenderGrids(gridType) {
    return gridType !== "#none";
}

function drawInnerGrid(svg, type, x, y, size, color, width, huiGongGuide) {
    if (!type) {
        return;
    }

    const dashArray = getInnerGuideDashArray(width);

    const drawPlus = type.includes("+");
    const drawCross = type.includes("x");
    const drawRect = type.includes("r");
    const drawNineGrid = type.includes("g");

    if (drawPlus) {
        svg.appendChild(svgLine(x + (size / 2), y, x + (size / 2), y + size, color, width, dashArray));
        svg.appendChild(svgLine(x, y + (size / 2), x + size, y + (size / 2), color, width, dashArray));
    }

    if (drawCross) {
        svg.appendChild(svgLine(x, y, x + size, y + size, color, width, dashArray));
        svg.appendChild(svgLine(x + size, y, x, y + size, color, width, dashArray));
    }

    if (drawRect) {
        const rectWidth = huiGongGuide ? huiGongGuide.width : size * huiGongRect.widthRatio;
        const rectHeight = huiGongGuide ? huiGongGuide.height : size * huiGongRect.heightRatio;
        const rectX = x + ((size - rectWidth) / 2);
        const rectY = y + ((size - rectHeight) / 2);
        svg.appendChild(svgRect(rectX, rectY, rectWidth, rectHeight, {
            fill: "none",
            stroke: color,
            "stroke-width": `${width}`,
            "stroke-dasharray": dashArray,
            "stroke-linecap": "round"
        }));
    }

    if (drawNineGrid) {
        const t1 = size / 3;
        const t2 = (size / 3) * 2;
        svg.appendChild(svgLine(x + t1, y, x + t1, y + size, color, width, dashArray));
        svg.appendChild(svgLine(x + t2, y, x + t2, y + size, color, width, dashArray));
        svg.appendChild(svgLine(x, y + t1, x + size, y + t1, color, width, dashArray));
        svg.appendChild(svgLine(x, y + t2, x + size, y + t2, color, width, dashArray));
    }
}

function svgLine(x1, y1, x2, y2, color, width, dashArray = null) {
    const svgNs = "http://www.w3.org/2000/svg";
    const line = document.createElementNS(svgNs, "line");
    line.setAttribute("x1", `${x1}`);
    line.setAttribute("y1", `${y1}`);
    line.setAttribute("x2", `${x2}`);
    line.setAttribute("y2", `${y2}`);
    line.setAttribute("stroke", color);
    line.setAttribute("stroke-width", `${width}`);
    line.setAttribute("stroke-linecap", "round");
    if (dashArray) {
        line.setAttribute("stroke-dasharray", dashArray);
    }
    return line;
}

function getInnerGuideDashArray(widthMm) {
    const dash = Math.max(widthMm * 2.4, 0.6);
    const gap = Math.max(widthMm * 1.6, 0.6);
    return `${dash} ${gap}`;
}

function svgRect(x, y, width, height, attributes) {
    const svgNs = "http://www.w3.org/2000/svg";
    const rect = document.createElementNS(svgNs, "rect");
    rect.setAttribute("x", `${x}`);
    rect.setAttribute("y", `${y}`);
    rect.setAttribute("width", `${width}`);
    rect.setAttribute("height", `${height}`);
    for (const key in attributes) {
        rect.setAttribute(key, attributes[key]);
    }
    return rect;
}

function mountPreview(svgs) {
    const host = document.querySelector("#preview");

    if (!host) {
        return;
    }

    host.innerHTML = "";
    if (Array.isArray(svgs)) {
        svgs.forEach((svg, index) => {
            const page = document.createElement("div");
            page.className = "preview-page";

            const label = document.createElement("div");
            label.className = "preview-page-label";
            label.textContent = `Page ${index + 1}`;

            page.appendChild(label);
            page.appendChild(svg);
            host.appendChild(page);
        });
    }
}

const glyphMetricCache = new Map();

function getGlyphMetrics(char, fontSizePx, fontFamily) {
    const cacheKey = `${fontSizePx}|${fontFamily}|${char}`;
    const cached = glyphMetricCache.get(cacheKey);
    if (cached) {
        return cached;
    }

    const canvas = getMetricsCanvas();
    const ctx = canvas.getContext("2d");
    ctx.font = `${fontSizePx}px ${fontFamily}`;

    const m = ctx.measureText(char);
    // Some browsers/fonts may not report bounding boxes; keep baseline stable with a conservative fallback.
    const fallbackAscent = fontSizePx * 0.86;
    const fallbackDescent = fontSizePx * 0.14;
    const ascent = m.actualBoundingBoxAscent || m.fontBoundingBoxAscent || fallbackAscent;
    const descent = m.actualBoundingBoxDescent || m.fontBoundingBoxDescent || fallbackDescent;
    const fontAscent = m.fontBoundingBoxAscent || fallbackAscent;
    const fontDescent = m.fontBoundingBoxDescent || fallbackDescent;
    const advanceWidth = m.width || fontSizePx;
    const result = {
        ascent,
        descent,
        fontAscent,
        fontDescent,
        advanceWidth
    };

    glyphMetricCache.set(cacheKey, result);
    return result;
}

let metricsCanvas = null;
function getMetricsCanvas() {
    if (!metricsCanvas) {
        metricsCanvas = document.createElement("canvas");
    }
    return metricsCanvas;
}

function mmToCssPx(mm) {
    return mm * cssPxPerMm;
}

function cssPxToMm(px) {
    return px / cssPxPerMm;
}

function getGlyphPlacement(char, cellX, cellY, cellSize, baseFontSizeMm, fontFamily) {
    const baseFontPx = mmToCssPx(baseFontSizeMm);
    const metrics = getGlyphMetrics(char, baseFontPx, fontFamily);
    const advanceMm = cssPxToMm(metrics.advanceWidth);
    const fontAscentMm = cssPxToMm(metrics.fontAscent);
    const fontDescentMm = cssPxToMm(metrics.fontDescent);

    return {
        x: cellX + ((cellSize - advanceMm) / 2),
        y: cellY + (cellSize / 2) + ((fontAscentMm - fontDescentMm) / 2),
        textAnchor: "start",
        dominantBaseline: "alphabetic",
        fontSizeMm: baseFontSizeMm
    };
}

const fontReadyPromises = new Map();
function ensureRenderFontLoaded(fontPresetKey) {
    const preset = getFontPreset(fontPresetKey);
    if (!document.fonts || typeof document.fonts.load !== "function") {
        return Promise.resolve();
    }

    const descriptor = `400 16px "${preset.loadFamily}"`;
    if (!fontReadyPromises.has(descriptor)) {
        const promise = document.fonts.load(descriptor).catch(() => {
            // Fall back to the remaining font stack if network font load fails.
        });
        fontReadyPromises.set(descriptor, promise);
    }

    return fontReadyPromises.get(descriptor);
}

function getFontPreset(key) {
    return fontPresets[key] || fontPresets[defaultFontPreset];
}

function setupColorTemplates() {
    setupGridColorTemplateButtons();
    setupTextColorTemplateButtons();
}

function setupGridColorTemplateButtons() {
    const container = document.querySelector("#grid-color-template-buttons");
    const lineInput = document.querySelector("#grid-line-color");
    const innerInput = document.querySelector("#grid-inner-line-color");
    if (!container || !lineInput || !innerInput) {
        return;
    }

    container.innerHTML = "";

    for (const key in gridColorTemplates) {
        const preset = gridColorTemplates[key];
        const button = createSwatchButton({
            key,
            label: preset.label,
            background: `linear-gradient(135deg, ${preset.line} 50%, ${preset.inner} 50%)`,
            groupClass: "grid-template"
        });

        button.addEventListener("click", () => {
            lineInput.value = preset.line;
            innerInput.value = preset.inner;
            syncGridTemplateButtons();
            scheduleGenerate(autoGenerateFieldDelayMs);
        });

        container.appendChild(button);
    }

    const sync = () => syncGridTemplateButtons();
    lineInput.addEventListener("input", sync);
    innerInput.addEventListener("input", sync);

    syncGridTemplateButtons();
}

function syncGridTemplateButtons() {
    const container = document.querySelector("#grid-color-template-buttons");
    const lineInput = document.querySelector("#grid-line-color");
    const innerInput = document.querySelector("#grid-inner-line-color");
    if (!container || !lineInput || !innerInput) {
        return;
    }

    const line = normalizeHexColor(lineInput.value);
    const inner = normalizeHexColor(innerInput.value);
    const buttons = container.querySelectorAll("button[data-template-key]");
    buttons.forEach(button => {
        const preset = gridColorTemplates[button.dataset.templateKey];
        const isActive = Boolean(preset) && line === preset.line && inner === preset.inner;
        button.classList.toggle("active", isActive);
    });
}

function setupTextColorTemplateButtons() {
    const container = document.querySelector("#text-color-template-buttons");
    const textInput = document.querySelector("#text-color");
    if (!container || !textInput) {
        return;
    }

    container.innerHTML = "";

    for (const key in textColorTemplates) {
        const preset = textColorTemplates[key];
        const button = createSwatchButton({
            key,
            label: preset.label,
            background: preset.color,
            groupClass: "text-template"
        });

        button.addEventListener("click", () => {
            textInput.value = preset.color;
            syncTextTemplateButtons();
            scheduleGenerate(autoGenerateFieldDelayMs);
        });

        container.appendChild(button);
    }

    textInput.addEventListener("input", () => syncTextTemplateButtons());

    syncTextTemplateButtons();
}

function syncTextTemplateButtons() {
    const container = document.querySelector("#text-color-template-buttons");
    const textInput = document.querySelector("#text-color");
    if (!container || !textInput) {
        return;
    }

    const color = normalizeHexColor(textInput.value);
    const buttons = container.querySelectorAll("button[data-template-key]");
    buttons.forEach(button => {
        const preset = textColorTemplates[button.dataset.templateKey];
        const isActive = Boolean(preset) && color === preset.color;
        button.classList.toggle("active", isActive);
    });
}

function createSwatchButton({ key, label, background, groupClass }) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `color-swatch ${groupClass}`;
    button.dataset.templateKey = key;
    button.title = label;
    button.setAttribute("aria-label", label);
    button.style.background = background;
    return button;
}

function normalizeHexColor(color) {
    return String(color || "").trim().toLowerCase();
}

function setupTemplates() {
    const select = document.querySelector("#templates");

    let html = "";

    for(const key in templates) {
        html += `<option value="${key}">${key}</option>`;
    }

    select.innerHTML = html;

    select.value = defaultTemplate;
    select.dispatchEvent(new Event("change"));
}

function selectTemplate() {
    const select = document.querySelector("#templates");
    const template = templates[select.value];
    if (template) {
        const pWidth = document.querySelector("#page-width");
        const pHeight = document.querySelector("#page-height");
        pWidth.value = template[0];
        pHeight.value = template[1];
    } else {
        console.error(`Failed to find template ${select.value}`);
    }
}

function swapSize() {
    const pWidth = document.querySelector("#page-width");
    const pHeight = document.querySelector("#page-height");

    const temp = pWidth.value;
    pWidth.value = pHeight.value;
    pHeight.value = temp;

    scheduleGenerate(autoGenerateFieldDelayMs);
}