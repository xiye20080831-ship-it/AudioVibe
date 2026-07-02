/** AudioVibe 频谱可视化 — Canvas 渲染引擎 */

const canvas = document.getElementById("visualizer");
const ctx = canvas.getContext("2d");
const statusEl = document.getElementById("status");

// ======================== 配置 ========================

const CONFIG = {
    bands: 96,            // 频谱频段数
    waveformLen: 256,     // 时域波形采样点数
    barGap: 1,             // 柱间距（越小柱越宽）
    barMinHeight: 2,
    cornerRadius: 4,
    glowBlur: 50,
    mirrorAlpha: 0.28,
    particleCount: 40,
    lerpSpeed: 0.25,      // 频谱平滑速度
    waveLerpSpeed: 0.08,  // 波形帧间平滑（越小越柔和）
    colorStart: [255, 40, 120],    // 当前颜色
    colorEnd: [255, 40, 120],
    // 三套配色
    colorPink:    { start: [255, 40, 120], end: [255, 40, 120] },
    colorBlue:    { start: [40, 120, 255], end: [40, 120, 255] },
    colorGradient:{ start: [40, 120, 255], end: [255, 40, 120] },
    gradientMode: false,  // true 时从色相环取值，colorStart/End 仅作纯色模式用
    bgColor: "#0a0a0f",
    gridColor: "rgba(255,255,255,0.02)",
    gridSize: 60,

    // 霓虹波形配置
    neonR: 255, neonG: 255, neonB: 255,  // 白色
    waveMaxAmp: 0.04,    // 波形振幅（上下留白）
    waveLineW: 2.5,      // 波形线宽
    waveGlow: 18,        // 波形发光半径

    // 呼吸灯配置
    breathPeriod: 1.8,       // 亮带扫过全屏的周期（秒）
    breathHalfWidth: 24,     // 亮带半宽（覆盖音柱数），越大亮区越宽
    breathMin: 0.12,         // 远离亮带时的基础亮度倍率
    breathCount: 4,          // 亮带数量（均匀分布）
};

// ======================== 状态 ========================

let currentSpectrum = new Float32Array(CONFIG.bands);
let displaySpectrum = new Float32Array(CONFIG.bands);
let smoothedEnergy = 0;
let particles = [];
let blocks = [];
let frameCount = 0;
let connected = false;

// ======================== WebSocket ========================

function connectWebSocket() {
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const url = `${protocol}://${location.host}/ws`;
    const ws = new WebSocket(url);

    ws.onopen = () => {
        connected = true;
        statusEl.textContent = "已连接";
        statusEl.classList.add("connected");
    };

    ws.onmessage = (event) => {
        try {
            const data = JSON.parse(event.data);
            if (data.s) {
                for (let i = 0; i < CONFIG.bands; i++) {
                    currentSpectrum[i] = data.s[i] || 0;
                }
            }
        } catch (_) { /* 忽略错误帧 */ }
    };

    ws.onclose = () => {
        connected = false;
        statusEl.textContent = "连接断开，重连中...";
        statusEl.classList.remove("connected");
        setTimeout(connectWebSocket, 2000);
    };

    ws.onerror = () => {
        ws.close();
    };
}

// ======================== 粒子系统 ========================

function spawnParticle(x, y, intensity) {
    if (particles.length >= CONFIG.particleCount) return;
    particles.push({
        x: x + (Math.random() - 0.5) * 6,
        y: y,
        vx: (Math.random() - 0.5) * 0.8,
        vy: -(Math.random() * 2 + 0.5) * intensity,
        life: 1.0,
        decay: 0.01 + Math.random() * 0.03,
        size: 1 + Math.random() * 2 * intensity,
    });
}

function updateParticles() {
    for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.life -= p.decay;
        if (p.life <= 0) particles.splice(i, 1);
    }
}

function drawParticles() {
    for (const p of particles) {
        const alpha = p.life * 0.8;
        const r = 255;
        const g = Math.floor(180 * p.life + 120 * (1 - p.life));
        const b = Math.floor(100 * p.life + 200 * (1 - p.life));
        ctx.fillStyle = `rgba(${r},${g},${b},${alpha})`;
        ctx.shadowColor = `rgba(${r},${g},${b},${alpha * 0.6})`;
        ctx.shadowBlur = 6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.shadowBlur = 0;
}

// ======================== 浮动空心方块 ========================

function rectsOverlap(a, b) {
    return !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
}

function spawnBlocks(w, h, barW, baseline, maxH) {
    const minSize = barW * 2;
    const maxSize = barW * 4;
    const count = 1 + Math.floor(Math.random() * 2);  // 每次 1~2 个
    let tries = 0;
    for (let k = 0; k < count && tries < 20; k++) {
        const candidate = {
            x: Math.random() * (w - maxSize),
            y: baseline - Math.random() * maxH,
            w: minSize + Math.random() * (maxSize - minSize),
            h: minSize + Math.random() * (maxSize - minSize),
        };
        // 检测与已有方块是否重叠
        const overlaps = blocks.some(b => rectsOverlap(candidate, b));
        if (!overlaps || tries > 15) {
            blocks.push({
                ...candidate,
                speed: 18,
                alpha: 0.7 + Math.random() * 0.3,
                life: 1.0,
                decay: 0.005 + Math.random() * 0.015,
            });
        } else {
            tries++;
            k--;  // 重试本次生成
        }
    }
}

function updateBlocks() {
    for (let i = blocks.length - 1; i >= 0; i--) {
        const b = blocks[i];
        b.y -= b.speed;
        b.life -= b.decay;
        if (b.life <= 0 || b.y < -b.h) {
            blocks.splice(i, 1);
        }
    }
}

function roundRectPath(x, y, w, h, r) {
    const cr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + cr, y);
    ctx.lineTo(x + w - cr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + cr);
    ctx.lineTo(x + w, y + h - cr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - cr, y + h);
    ctx.lineTo(x + cr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - cr);
    ctx.lineTo(x, y + cr);
    ctx.quadraticCurveTo(x, y, x + cr, y);
    ctx.closePath();
}

function drawBlocks(w, h, baseline, flipY, alphaMul) {
    const cornerR = 6;
    for (const blk of blocks) {
        let rr, gg, bb;
        if (CONFIG.gradientMode) {
            [rr, gg, bb] = hslToRgb(blk.x / w * 360, 1.0, 0.55);
        } else {
            rr = CONFIG.colorStart[0];
            gg = CONFIG.colorStart[1];
            bb = CONFIG.colorStart[2];
        }
        const alpha = blk.alpha * blk.life * alphaMul;
        const yy = flipY ? baseline + (baseline - blk.y) : blk.y;

        // 中心填充
        ctx.shadowBlur = 0;
        ctx.fillStyle = `rgba(${Math.floor(rr * 0.5)},${Math.floor(gg * 0.5)},${Math.floor(bb * 0.5)},${alpha * 0.8})`;
        roundRectPath(blk.x, yy, blk.w, blk.h, cornerR);
        ctx.fill();

        // 外层光晕
        ctx.shadowColor = `rgba(${rr},${gg},${bb},${alpha})`;
        ctx.shadowBlur = 30;
        ctx.lineWidth = 4;
        ctx.strokeStyle = `rgba(${Math.min(255, rr + 60)},${Math.min(255, gg + 60)},${Math.min(255, bb + 60)},${alpha})`;
        roundRectPath(blk.x, yy, blk.w, blk.h, cornerR);
        ctx.stroke();

        // 内层白核芯
        ctx.shadowBlur = 0;
        ctx.lineWidth = 2;
        ctx.strokeStyle = `rgba(255,255,255,${Math.min(1, alpha * 1.1)})`;
        roundRectPath(blk.x, yy, blk.w, blk.h, cornerR);
        ctx.stroke();
    }
    ctx.shadowBlur = 0;
}

// HSL → RGB 转换（色相循环用）
function hslToRgb(h, s, l) {
    h /= 360;
    let r, g, b;
    if (s === 0) {
        r = g = b = l;
    } else {
        const hue2rgb = (p, q, t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1/6) return p + (q - p) * 6 * t;
            if (t < 1/2) return q;
            if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
            return p;
        };
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        r = hue2rgb(p, q, h + 1/3);
        g = hue2rgb(p, q, h);
        b = hue2rgb(p, q, h - 1/3);
    }
    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

// ======================== 绘制 ========================

function resize() {
    canvas.width = window.innerWidth * (window.devicePixelRatio || 1);
    canvas.height = window.innerHeight * (window.devicePixelRatio || 1);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(window.devicePixelRatio || 1, window.devicePixelRatio || 1);
    starfield.ready = false;  // 尺寸变了，下次重新生成星空
}

// ======================== 星空背景 ========================

const starfield = { ready: false };

function initStarfield(w, h) {
    // --- 星云：雾状青蓝光团 ---
    starfield.nebulae = [
        { x: w * 0.25, y: h * 0.30, r: w * 0.22, color: [20, 55, 100] },
        { x: w * 0.70, y: h * 0.45, r: w * 0.18, color: [13, 38, 68] },
        { x: w * 0.50, y: h * 0.20, r: w * 0.16, color: [25, 50, 90] },
        { x: w * 0.15, y: h * 0.60, r: w * 0.14, color: [10, 30, 55] },
    ];

    // --- 星河带：沿贝塞尔曲线密集分布 ---
    const p0 = { x: w * 0.05, y: h * 0.72 };
    const p1 = { x: w * 0.30, y: h * 0.50 };
    const p2 = { x: w * 0.55, y: h * 0.30 };
    const p3 = { x: w * 0.88, y: h * 0.10 };
    starfield.riverStars = [];
    for (let i = 0; i < 320; i++) {
        const t = Math.random();
        const mt = 1 - t;
        const cx = mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x;
        const cy = mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y;
        const spread = w * 0.01 + t * w * 0.06;
        starfield.riverStars.push({
            x: cx + (Math.random() - 0.5) * spread,
            y: cy + (Math.random() - 0.5) * spread * 0.6,
            r: 0.2 + Math.random() * 0.8,
            alpha: 0.25 + Math.random() * 0.55,
            twinkleSpeed: 0.3 + Math.random() * 1.2,
            twinklePhase: Math.random() * Math.PI * 2,
        });
    }

    // --- 碎钻星海 ---
    starfield.diamondStars = [];
    for (let i = 0; i < 280; i++) {
        const hueRoll = Math.random();
        starfield.diamondStars.push({
            x: Math.random() * w,
            y: Math.random() * h,
            r: 0.3 + Math.random() * 1.3,
            alpha: 0.25 + Math.random() * 0.65,
            twinkleSpeed: 0.4 + Math.random() * 2.8,
            twinklePhase: Math.random() * Math.PI * 2,
            hue: hueRoll < 0.10 ? 38 : (hueRoll < 0.22 ? 210 : 0),
        });
    }

    // --- 冰晶星尘：中等星带光晕 ---
    starfield.crystalDust = [];
    for (let i = 0; i < 45; i++) {
        starfield.crystalDust.push({
            x: Math.random() * w,
            y: Math.random() * h,
            r: 0.8 + Math.random() * 1.8,
            alpha: 0.35 + Math.random() * 0.5,
            twinkleSpeed: 0.2 + Math.random() * 1.5,
            twinklePhase: Math.random() * Math.PI * 2,
        });
    }

    // --- 深空孤星：大亮星 + 十字光芒（带闪烁） ---
    starfield.loneStars = [
        { x: w * 0.12, y: h * 0.18, r: 2.5, alpha: 0.95, twinkleSpeed: 0.6, twinklePhase: 0.0 },
        { x: w * 0.78, y: h * 0.12, r: 2.2, alpha: 0.90, twinkleSpeed: 0.8, twinklePhase: 1.2 },
        { x: w * 0.55, y: h * 0.55, r: 2.0, alpha: 0.85, twinkleSpeed: 0.5, twinklePhase: 2.5 },
        { x: w * 0.30, y: h * 0.22, r: 2.8, alpha: 0.92, twinkleSpeed: 0.7, twinklePhase: 3.8 },
        { x: w * 0.88, y: h * 0.35, r: 1.8, alpha: 0.80, twinkleSpeed: 0.9, twinklePhase: 5.1 },
        { x: w * 0.08, y: h * 0.50, r: 1.6, alpha: 0.78, twinkleSpeed: 0.55, twinklePhase: 4.2 },
    ];

    starfield.ready = true;
}

function drawStarfield(w, h, timeSec) {
    if (!starfield.ready) initStarfield(w, h);

    // 1. 藏蓝灰冷深空底色：深海黑宇宙，压抑静谧
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, "#040a15");
    bgGrad.addColorStop(0.35, "#030815");
    bgGrad.addColorStop(0.65, "#020612");
    bgGrad.addColorStop(1, "#01040c");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 2. 雾状青蓝星云
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const n of starfield.nebulae) {
        const grad = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r);
        const [nr, ng, nb] = n.color;
        grad.addColorStop(0, `rgba(${nr},${ng},${nb},0.12)`);
        grad.addColorStop(0.35, `rgba(${nr},${ng},${nb},0.06)`);
        grad.addColorStop(0.7, `rgba(${nr},${ng},${nb},0.02)`);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(n.x - n.r, n.y - n.r, n.r * 2, n.r * 2);
    }
    ctx.restore();

    // 3. 星河带
    for (const s of starfield.riverStars) {
        const twinkle = 0.6 + 0.4 * Math.sin(timeSec * s.twinkleSpeed + s.twinklePhase);
        const a = s.alpha * twinkle;
        ctx.fillStyle = `rgba(200,215,255,${a})`;
        ctx.fillRect(s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
    }

    // 4. 冰晶星尘（带光晕）
    ctx.save();
    for (const s of starfield.crystalDust) {
        const twinkle = 0.55 + 0.45 * Math.sin(timeSec * s.twinkleSpeed + s.twinklePhase);
        const a = s.alpha * twinkle;
        ctx.shadowColor = `rgba(180,210,255,${a * 0.7})`;
        ctx.shadowBlur = s.r * 5;
        ctx.fillStyle = `rgba(220,235,255,${a})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();

    // 5. 碎钻星海
    for (const s of starfield.diamondStars) {
        const twinkle = 0.4 + 0.6 * Math.sin(timeSec * s.twinkleSpeed + s.twinklePhase);
        const a = Math.max(0.08, s.alpha * twinkle);
        let cr, cg, cb;
        if (s.hue === 38) { cr = 255; cg = 220; cb = 170; }
        else if (s.hue === 210) { cr = 170; cg = 200; cb = 255; }
        else { cr = 240; cg = 245; cb = 255; }
        ctx.fillStyle = `rgba(${cr},${cg},${cb},${a})`;
        ctx.fillRect(s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
    }

    // 6. 深空孤星 + 十字光芒（带闪烁）
    for (const s of starfield.loneStars) {
        const twinkle = 0.6 + 0.4 * Math.sin(timeSec * s.twinkleSpeed + s.twinklePhase);

        ctx.save();
        ctx.shadowColor = `rgba(200,225,255,${s.alpha * twinkle * 0.8})`;
        ctx.shadowBlur = s.r * 8;
        ctx.fillStyle = `rgba(240,248,255,${s.alpha * twinkle})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        const crossLen = s.r * 6;
        const crossW = s.r * 0.3;
        ctx.save();
        ctx.globalAlpha = s.alpha * twinkle * 0.6;
        const hGrad = ctx.createLinearGradient(s.x - crossLen, s.y, s.x + crossLen, s.y);
        hGrad.addColorStop(0, "rgba(200,225,255,0)");
        hGrad.addColorStop(0.45, "rgba(220,240,255,0.9)");
        hGrad.addColorStop(0.5, "rgba(240,248,255,1)");
        hGrad.addColorStop(0.55, "rgba(220,240,255,0.9)");
        hGrad.addColorStop(1, "rgba(200,225,255,0)");
        ctx.fillStyle = hGrad;
        ctx.fillRect(s.x - crossLen, s.y - crossW, crossLen * 2, crossW * 2);
        const vGrad = ctx.createLinearGradient(s.x, s.y - crossLen, s.x, s.y + crossLen);
        vGrad.addColorStop(0, "rgba(200,225,255,0)");
        vGrad.addColorStop(0.45, "rgba(220,240,255,0.9)");
        vGrad.addColorStop(0.5, "rgba(240,248,255,1)");
        vGrad.addColorStop(0.55, "rgba(220,240,255,0.9)");
        vGrad.addColorStop(1, "rgba(200,225,255,0)");
        ctx.fillStyle = vGrad;
        ctx.fillRect(s.x - crossW, s.y - crossLen, crossW * 2, crossLen * 2);
        ctx.restore();
    }
}

function drawBars(w, h, waveCenter) {
    const bands = CONFIG.bands;
    const barW = Math.max(2, (w - CONFIG.barGap * (bands - 1)) / bands);
    const gap = barW + CONFIG.barGap;
    const startX = (w - gap * bands + CONFIG.barGap) / 2;
    const maxH = h * 0.30;
    const baseline = h * 0.67;
    const minH = h * 0.033;
    const wallW = barW * 0.22;   // 管壁厚度
    const halfW = CONFIG.breathHalfWidth;

    for (let i = 0; i < bands; i++) {
        const val = displaySpectrum[i];
        const barH = Math.max(minH, val * maxH);
        const x = startX + i * gap;
        const y = baseline - barH;

        // 呼吸模式：找音柱到最近亮带中心的距离 → 亮度系数（所有颜色生效）
        let minDist = bands;
        const step = bands / CONFIG.breathCount;
        for (let k = 0; k < CONFIG.breathCount; k++) {
            const center = (waveCenter + k * step) % bands;
            let d = Math.abs(i - center);
            if (d > bands / 2) d = bands - d;
            if (d < minDist) minDist = d;
        }
        const breathMul = CONFIG.breathMin + (1 - CONFIG.breathMin) * Math.max(0, 1 - minDist / halfW);

        let r, g, b;
        if (CONFIG.gradientMode) {
            [r, g, b] = hslToRgb(i / bands * 360, 1.0, 0.55);
            r = Math.floor(r * breathMul);
            g = Math.floor(g * breathMul);
            b = Math.floor(b * breathMul);
        } else {
            const t = val;
            r = Math.floor(CONFIG.colorStart[0] + (CONFIG.colorEnd[0] - CONFIG.colorStart[0]) * t);
            g = Math.floor(CONFIG.colorStart[1] + (CONFIG.colorEnd[1] - CONFIG.colorStart[1]) * t);
            b = Math.floor(CONFIG.colorStart[2] + (CONFIG.colorEnd[2] - CONFIG.colorStart[2]) * t);
            r = Math.floor(r * breathMul);
            g = Math.floor(g * breathMul);
            b = Math.floor(b * breathMul);
        }

        const cr = Math.min(CONFIG.cornerRadius * 1.5, barW / 2);

        // 圆角矩形路径
        function tubePath(ox, oy, oh) {
            ctx.beginPath();
            ctx.moveTo(ox, oy + oh);
            ctx.lineTo(ox, oy + cr);
            ctx.quadraticCurveTo(ox, oy, ox + cr, oy);
            ctx.lineTo(ox + barW - cr, oy);
            ctx.quadraticCurveTo(ox + barW, oy, ox + barW, oy + cr);
            ctx.lineTo(ox + barW, oy + oh);
            ctx.closePath();
        }

        // 外层光晕
        const glowAlpha = breathMul * (0.7 + val * 0.3);
        ctx.shadowColor = `rgba(${r},${g},${b},${glowAlpha})`;
        ctx.shadowBlur = CONFIG.glowBlur;
        ctx.lineWidth = wallW;
        ctx.strokeStyle = `rgba(${Math.min(255, r + 40)},${Math.min(255, g + 40)},${Math.min(255, b + 40)},${breathMul})`;
        tubePath(x, y, barH);
        ctx.stroke();

        // 内层亮白核芯
        ctx.shadowBlur = 0;
        ctx.lineWidth = wallW * 0.6;
        const coreAlpha = breathMul * (0.75 + val * 0.25);
        ctx.strokeStyle = `rgba(255,255,255,${coreAlpha})`;
        tubePath(x, y, barH);
        ctx.stroke();


        if (val > 0.3 && Math.random() < val * 0.5) {
            spawnParticle(x + barW / 2, y, val);
        }
    }
    ctx.shadowBlur = 0;
}

// ======================== 角落装饰细线 ========================

function drawCornerLines(w, h) {
    const count = 28;
    const step = CONFIG.bands / count;  // 从 96 个频段均匀采样 36 个

    const lineW = 1.2;
    ctx.lineCap = "round";
    ctx.shadowColor = "rgba(255,255,255,0.6)";
    ctx.shadowBlur = 3;

    // 左上侧：沿左边竖直排列，线向右延伸
    const leftX = w * 0.025;
    const leftMaxLen = w * 0.06;
    const leftStartY = h * 0.04;
    const leftEndY = h * 0.20;
    const leftGap = (leftEndY - leftStartY) / (count - 1);

    for (let i = 0; i < count; i++) {
        const idx = Math.floor(i * step);
        const val = displaySpectrum[Math.min(idx, CONFIG.bands - 1)];
        const len = 2 + val * leftMaxLen;
        const y = leftStartY + i * leftGap;
        ctx.strokeStyle = `rgba(255,255,255,${0.25 + val * 0.55})`;
        ctx.lineWidth = lineW;
        ctx.beginPath();
        ctx.moveTo(leftX, y);
        ctx.lineTo(leftX + len, y);
        ctx.stroke();
    }

    // 右下角：水平排列，线向上延伸（加粗 + 紧凑）
    const rightY = h * 0.96;
    const rightMaxLen = h * 0.06;
    const rightStartX = w * 0.82;
    const rightEndX = w * 0.97;
    const rightGap = (rightEndX - rightStartX) / (count - 1);
    const rightLineW = 2.2;

    for (let i = 0; i < count; i++) {
        const idx = Math.floor(i * step);
        const val = displaySpectrum[Math.min(idx, CONFIG.bands - 1)];
        const len = 2 + val * rightMaxLen;
        const x = rightStartX + i * rightGap;
        ctx.strokeStyle = `rgba(255,255,255,${0.3 + val * 0.55})`;
        ctx.lineWidth = rightLineW;
        ctx.beginPath();
        ctx.moveTo(x, rightY);
        ctx.lineTo(x, rightY - len);
        ctx.stroke();
    }

    ctx.shadowBlur = 0;
}

function drawMirror(w, h, waveCenter) {
    const bands = CONFIG.bands;
    const barW = Math.max(2, (w - CONFIG.barGap * (bands - 1)) / bands);
    const gap = barW + CONFIG.barGap;
    const startX = (w - gap * bands + CONFIG.barGap) / 2;
    const maxH = h * 0.30;
    const baseline = h * 0.67;
    const minH = h * 0.033;
    const wallW = barW * 0.22;
    const halfW = CONFIG.breathHalfWidth;

    ctx.globalAlpha = CONFIG.mirrorAlpha;

    for (let i = 0; i < bands; i++) {
        const val = displaySpectrum[i];
        const barH = Math.max(minH, val * maxH);
        const x = startX + i * gap;
        const y = baseline;

        // 呼吸模式：找音柱到最近亮带中心的距离（所有颜色生效）
        let minDist = bands;
        const step = bands / CONFIG.breathCount;
        for (let k = 0; k < CONFIG.breathCount; k++) {
            const center = (waveCenter + k * step) % bands;
            let d = Math.abs(i - center);
            if (d > bands / 2) d = bands - d;
            if (d < minDist) minDist = d;
        }
        const breathMul = CONFIG.breathMin + (1 - CONFIG.breathMin) * Math.max(0, 1 - minDist / halfW);

        let r, g, b;
        if (CONFIG.gradientMode) {
            [r, g, b] = hslToRgb(i / bands * 360, 1.0, 0.55);
            r = Math.floor(r * breathMul);
            g = Math.floor(g * breathMul);
            b = Math.floor(b * breathMul);
        } else {
            const t = val;
            r = Math.floor(CONFIG.colorStart[0] + (CONFIG.colorEnd[0] - CONFIG.colorStart[0]) * t);
            g = Math.floor(CONFIG.colorStart[1] + (CONFIG.colorEnd[1] - CONFIG.colorStart[1]) * t);
            b = Math.floor(CONFIG.colorStart[2] + (CONFIG.colorEnd[2] - CONFIG.colorStart[2]) * t);
            r = Math.floor(r * breathMul);
            g = Math.floor(g * breathMul);
            b = Math.floor(b * breathMul);
        }

        ctx.lineWidth = wallW;
        ctx.strokeStyle = `rgb(${r},${g},${b})`;
        // 圆角矩形路径
        const mcr = Math.min(CONFIG.cornerRadius, barW / 2);
        ctx.beginPath();
        ctx.moveTo(x + mcr, y);
        ctx.lineTo(x + barW - mcr, y);
        ctx.quadraticCurveTo(x + barW, y, x + barW, y + mcr);
        ctx.lineTo(x + barW, y + barH - mcr);
        ctx.quadraticCurveTo(x + barW, y + barH, x + barW - mcr, y + barH);
        ctx.lineTo(x + mcr, y + barH);
        ctx.quadraticCurveTo(x, y + barH, x, y + barH - mcr);
        ctx.lineTo(x, y + mcr);
        ctx.quadraticCurveTo(x, y, x + mcr, y);
        ctx.closePath();
        ctx.stroke();
    }

    ctx.globalAlpha = 1;
}

// ======================== 主循环 ========================

function lerp(a, b, t) {
    return a + (b - a) * t;
}

function animate() {
    requestAnimationFrame(animate);

    const w = window.innerWidth;
    const h = window.innerHeight;

    // 呼吸灯：亮带从左到右循环扫过
    const wavePhase = (performance.now() / 1000 / CONFIG.breathPeriod) % 1;
    const waveCenter = wavePhase * CONFIG.bands;

    // 频谱平滑插值
    for (let i = 0; i < CONFIG.bands; i++) {
        displaySpectrum[i] = lerp(displaySpectrum[i], currentSpectrum[i], CONFIG.lerpSpeed);
    }

    // 清屏
    ctx.clearRect(0, 0, w, h);

    // 背景：用户上传的图片 或 星空
    if (customBg) {
        ctx.drawImage(customBg, 0, 0, w, h);
    } else {
        ctx.fillStyle = CONFIG.bgColor;
        ctx.fillRect(0, 0, w, h);
        drawStarfield(w, h, performance.now() / 1000);
    }

    // 角落装饰细线
    drawCornerLines(w, h);

    // 倒影
    drawMirror(w, h, waveCenter);

    // 频谱柱状图
    drawBars(w, h, waveCenter);

    // 粒子
    updateParticles();
    drawParticles();

    // 浮动空心方块 — 每 3 帧生成 1~2 个
    const blockBaseline = h * 0.67;
    const blockMaxH = h * 0.30;
    const refBarW = Math.max(2, (w - CONFIG.barGap * (CONFIG.bands - 1)) / CONFIG.bands);
    frameCount++;
    if (frameCount % 3 === 0) {
        spawnBlocks(w, h, refBarW, blockBaseline, blockMaxH);
    }
    updateBlocks();
    drawBlocks(w, h, blockBaseline, false, 1.0);       // 主体方块
    drawBlocks(w, h, blockBaseline, true, 0.25);       // 倒影方块

    // 计算整体能量
    let rawEnergy = 0;
    for (let i = 0; i < CONFIG.bands; i++) {
        rawEnergy += displaySpectrum[i];
    }
    rawEnergy /= CONFIG.bands;
    smoothedEnergy = lerp(smoothedEnergy, rawEnergy, 0.15);

}

// ======================== 双击切换颜色 ========================

let currentColor = "pink";

function toggleColor() {
    if (currentColor === "pink") {
        CONFIG.colorStart = [...CONFIG.colorBlue.start];
        CONFIG.colorEnd = [...CONFIG.colorBlue.end];
        CONFIG.gradientMode = false;
        currentColor = "blue";
    } else if (currentColor === "blue") {
        CONFIG.colorStart = [...CONFIG.colorGradient.start];
        CONFIG.colorEnd = [...CONFIG.colorGradient.end];
        CONFIG.gradientMode = true;
        currentColor = "gradient";
    } else {
        CONFIG.colorStart = [...CONFIG.colorPink.start];
        CONFIG.colorEnd = [...CONFIG.colorPink.end];
        CONFIG.gradientMode = false;
        currentColor = "pink";
    }
}

// ======================== 点击事件：单击全屏 / 双击切色 / 左下角五击换背景 ========================

let clickTimer = null;
let clickCount = 0;

canvas.addEventListener("click", (e) => {
    // 判断点击位置是否在左下角（左15% × 下15%）
    const rect = canvas.getBoundingClientRect();
    const inCorner = (e.clientX - rect.left) < rect.width * 0.15
                  && (e.clientY - rect.top) > rect.height * 0.85;

    clickCount++;
    if (clickCount === 1) {
        clickTimer = setTimeout(() => {
            // 单击：全屏
            const el = document.documentElement;
            if (el.requestFullscreen) {
                el.requestFullscreen().catch(() => {});
            } else if (el.webkitRequestFullscreen) {
                el.webkitRequestFullscreen();
            }
            clickCount = 0;
        }, 350);
    } else if (clickCount >= 2 && clickCount < 5) {
        clearTimeout(clickTimer);
        clickTimer = setTimeout(() => {
            // 双击：切换颜色（多次点击未达5次也按双击处理）
            toggleColor();
            clickCount = 0;
        }, 350);
    } else if (clickCount === 5) {
        clearTimeout(clickTimer);
        clickCount = 0;
        // 左下角五击：切换背景
        if (inCorner) handleBgToggle();
    }
});

// ======================== 自定义背景（IndexedDB 持久化） ========================

const bgUpload = document.getElementById("bgUpload");
let customBg = null;      // Image | HTMLVideoElement
let customBgUrl = null;   // blob URL，清理用
const BG_DB = "AudioVibeDB";

// ---- IndexedDB 帮助函数 ----

function openBgDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(BG_DB, 1);
        req.onupgradeneeded = () => { req.result.createObjectStore("bg"); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function saveBgToDB(blob, mimeType) {
    try {
        const db = await openBgDB();
        const tx = db.transaction("bg", "readwrite");
        tx.objectStore("bg").put({ blob, mimeType }, "current");
    } catch (_) { /* IndexedDB 不可用时静默失败 */ }
}

async function loadSavedBg() {
    try {
        const db = await openBgDB();
        const tx = db.transaction("bg", "readonly");
        const getReq = tx.objectStore("bg").get("current");
        return new Promise((resolve) => {
            getReq.onsuccess = () => resolve(getReq.result);
            getReq.onerror = () => resolve(null);
        });
    } catch (_) { return null; }
}

// ---- 设置背景（图片/视频统一入口） ----

function setBackgroundFromBlob(blob, mimeType) {
    // 清理旧背景
    if (customBgUrl) { URL.revokeObjectURL(customBgUrl); customBgUrl = null; }
    if (customBg instanceof HTMLVideoElement) { customBg.pause(); customBg.remove(); }
    customBg = null;

    const url = URL.createObjectURL(blob);
    customBgUrl = url;

    if (mimeType.startsWith("video/")) {
        const video = document.createElement("video");
        video.src = url;
        video.loop = false;
        video.muted = true;
        video.playsInline = true;
        video.addEventListener("timeupdate", () => {
            if (video.duration && video.currentTime >= video.duration - 0.15) {
                video.currentTime = 0;
            }
        });
        video.onloadedmetadata = () => {
            video.play().catch(() => {});
            customBg = video;
        };
    } else {
        const img = new Image();
        img.onload = () => { customBg = img; };
        img.src = url;
    }
}

// ---- 文件选择处理 ----

bgUpload.addEventListener("change", () => {
    const file = bgUpload.files[0];
    if (!file) return;
    setBackgroundFromBlob(file, file.type);
    saveBgToDB(file, file.type);
});

function handleBgToggle() {
    bgUpload.click();
}

// ---- 启动时恢复上次背景 ----

loadSavedBg().then((entry) => {
    if (entry && entry.blob) {
        setBackgroundFromBlob(entry.blob, entry.mimeType);
    }
});

// ======================== 启动 ========================

resize();
window.addEventListener("resize", resize);
window.addEventListener("orientationchange", () => {
    setTimeout(resize, 300);
});

connectWebSocket();
animate();

