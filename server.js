import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import multer from 'multer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json());

const CONVERTER_DIR = path.resolve(__dirname, '..');
const GLB_OG_DIR = path.join(CONVERTER_DIR, 'glb_og');
const GLB_OPT_DIR = path.join(CONVERTER_DIR, 'glb_optimized');

if (!fs.existsSync(GLB_OG_DIR)) fs.mkdirSync(GLB_OG_DIR, { recursive: true });
if (!fs.existsSync(GLB_OPT_DIR)) fs.mkdirSync(GLB_OPT_DIR, { recursive: true });

// ─── MULTER CONFIG ────────────────────────────────────────────────────────
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, GLB_OG_DIR),
    filename: (req, file, cb) => cb(null, file.originalname)
});
const upload = multer({ storage });


// ═══════════════════════════════════════════════════════
// GLB Binary Parser
// ═══════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════
function parseGLTF(filePath) {
    const ext = path.extname(filePath).toLowerCase();

    if (ext === '.glb') {
        const buf = fs.readFileSync(filePath);
        const magic = buf.readUInt32LE(0);
        if (magic !== 0x46546C67) throw new Error('No es un archivo GLB válido');

        let offset = 12;
        let jsonChunk = null;
        let binChunk = null;

        while (offset < buf.length) {
            const chunkLength = buf.readUInt32LE(offset);
            const chunkType = buf.readUInt32LE(offset + 4);
            const chunkData = buf.slice(offset + 8, offset + 8 + chunkLength);
            if (chunkType === 0x4E4F534A) jsonChunk = JSON.parse(chunkData.toString('utf8'));
            if (chunkType === 0x004E4942) binChunk = chunkData;
            offset += 8 + chunkLength;
        }

        return { json: jsonChunk, bin: binChunk, dirname: path.dirname(filePath) };
    } else if (ext === '.gltf') {
        const jsonContent = fs.readFileSync(filePath, 'utf8');
        const jsonChunk = JSON.parse(jsonContent);

        let binChunk = null;
        if (jsonChunk.buffers && jsonChunk.buffers.length > 0) {
            const uri = jsonChunk.buffers[0].uri;
            if (uri && !uri.startsWith('data:')) {
                const binPath = path.join(path.dirname(filePath), uri);
                if (fs.existsSync(binPath)) {
                    binChunk = fs.readFileSync(binPath);
                }
            }
        }

        return { json: jsonChunk, bin: binChunk, dirname: path.dirname(filePath) };
    } else {
        throw new Error('Formato no soportado');
    }
}

/** Lee las dimensiones de un buffer de imagen (PNG, JPEG, WebP) */
function readImageDimensions(data, mimeType) {
    try {
        if (mimeType === 'image/png' && data.length > 24) {
            return { w: data.readUInt32BE(16), h: data.readUInt32BE(20) };
        }
        if ((mimeType === 'image/jpeg' || mimeType === 'image/jpg') && data.length > 4) {
            let p = 2;
            while (p < data.length - 8) {
                if (data[p] !== 0xFF) break;
                const marker = data[p + 1];
                const segLen = data.readUInt16BE(p + 2);
                if ([0xC0, 0xC1, 0xC2].includes(marker)) {
                    return { w: data.readUInt16BE(p + 7), h: data.readUInt16BE(p + 5) };
                }
                p += 2 + segLen;
            }
        }
        if (mimeType === 'image/webp' && data.length > 30) {
            const tag = data.slice(12, 16).toString();
            if (tag === 'VP8 ') return { w: (data.readUInt16LE(26) & 0x3FFF) + 1, h: (data.readUInt16LE(28) & 0x3FFF) + 1 };
            if (tag === 'VP8L') { const b = data.readUInt32LE(21); return { w: (b & 0x3FFF) + 1, h: ((b >> 14) & 0x3FFF) + 1 }; }
            if (tag === 'VP8X') return { w: data.readUIntLE(24, 3) + 1, h: data.readUIntLE(27, 3) + 1 };
        }
    } catch { /* */ }
    return { w: 0, h: 0 };
}

function extractTextureInfo(glbPath) {
    const { json, bin, dirname } = parseGLTF(glbPath);
    const images = json.images || [];
    const textures = json.textures || [];
    const materials = json.materials || [];
    const bufferViews = json.bufferViews || [];

    const textureUsage = {};
    materials.forEach((mat, mi) => {
        const pbr = mat.pbrMetallicRoughness || {};
        const slots = {
            baseColorTexture: pbr.baseColorTexture,
            metallicRoughnessTexture: pbr.metallicRoughnessTexture,
            normalTexture: mat.normalTexture,
            occlusionTexture: mat.occlusionTexture,
            emissiveTexture: mat.emissiveTexture,
        };
        Object.entries(slots).forEach(([slot, ref]) => {
            if (ref != null) {
                if (!textureUsage[ref.index]) textureUsage[ref.index] = [];
                textureUsage[ref.index].push(`${mat.name || `Material_${mi}`} → ${slot}`);
            }
        });
    });

    return images.map((image, imgIdx) => {
        let imageData = null;
        let mimeType = image.mimeType || 'image/png';
        let size = 0;

        if (image.bufferView != null) {
            const bv = bufferViews[image.bufferView];
            const byteOffset = bv.byteOffset || 0;
            imageData = bin ? bin.slice(byteOffset, byteOffset + bv.byteLength) : null;
            size = bv.byteLength;
        } else if (image.uri?.startsWith('data:')) {
            const [header, b64] = image.uri.split(',');
            imageData = Buffer.from(b64, 'base64');
            mimeType = header.match(/data:([^;]+)/)?.[1] || 'image/png';
            size = imageData.length;
        } else if (image.uri) {
            const imgPath = path.join(dirname, image.uri);
            if (fs.existsSync(imgPath)) {
                imageData = fs.readFileSync(imgPath);
                size = imageData.length;
                const ext = path.extname(imgPath).toLowerCase();
                if (ext === '.png') mimeType = 'image/png';
                else if (ext === '.jpg' || ext === '.jpeg') mimeType = 'image/jpeg';
                else if (ext === '.webp') mimeType = 'image/webp';
            }
        }

        const dims = imageData ? readImageDimensions(imageData, mimeType) : { w: 0, h: 0 };
        const relTex = textures.map((t, ti) => t.source === imgIdx ? ti : -1).filter(ti => ti !== -1);
        const usages = relTex.flatMap(ti => textureUsage[ti] || []);

        return {
            index: imgIdx,
            name: image.name || `Texture_${imgIdx}`,
            mimeType,
            width: dims.w,
            height: dims.h,
            sizeKB: Math.round(size / 1024),
            usages: usages.length > 0 ? usages : ['Sin asignar a material'],
        };
    });
}

// ═══════════════════════════════════════════════════════
// API Routes
// ═══════════════════════════════════════════════════════

app.get('/api/files', (req, res) => {
    try {
        const files = fs.readdirSync(GLB_OG_DIR)
            .filter(f => f.toLowerCase().endsWith('.glb') || f.toLowerCase().endsWith('.gltf'))
            .map(f => {
                const stat = fs.statSync(path.join(GLB_OG_DIR, f));
                return { name: f, sizeMB: (stat.size / 1024 / 1024).toFixed(2) };
            });
        res.json({ files });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/upload', upload.array('files'), (req, res) => {
    if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'No se subió ningún archivo' });
    const mainFile = req.files.find(f => f.originalname.toLowerCase().endsWith('.glb') || f.originalname.toLowerCase().endsWith('.gltf'));
    if (!mainFile) return res.status(400).json({ error: 'Debes incluir al menos un archivo .glb o .gltf' });
    res.json({ success: true, filename: mainFile.originalname });
});

app.get('/api/analyze/:filename', (req, res) => {
    try {
        const filePath = path.join(GLB_OG_DIR, req.params.filename);
        if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Archivo no encontrado' });
        const textures = extractTextureInfo(filePath);
        res.json({ textures, totalImages: textures.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/download/:filename', (req, res) => {
    const filePath = path.join(GLB_OPT_DIR, req.params.filename);
    if (!fs.existsSync(filePath)) return res.status(404).send('Not found');
    res.download(filePath);
});

/** Sirve una imagen de un GLB sobre la marcha sin guardar a disco */
app.get('/api/image/:filename/:index', (req, res) => {
    const { filename, index } = req.params;
    const imgIdx = parseInt(index);
    const filePath = path.join(GLB_OG_DIR, filename);
    const optPath = path.join(GLB_OPT_DIR, filename);

    // Buscar primero en optimizados, si no en originales
    const targetPath = fs.existsSync(optPath) ? optPath : filePath;

    if (!fs.existsSync(targetPath)) return res.status(404).send('Not found');

    try {
        const { json, bin, dirname } = parseGLTF(targetPath);
        const image = json.images[imgIdx];
        if (!image) return res.status(404).send('Image index not found');

        let imageData = null;
        let mimeType = image.mimeType || 'image/png';

        if (image.bufferView != null) {
            const bv = json.bufferViews[image.bufferView];
            const byteOffset = bv.byteOffset || 0;
            imageData = bin ? bin.slice(byteOffset, byteOffset + bv.byteLength) : null;
        } else if (image.uri?.startsWith('data:')) {
            const b64 = image.uri.split(',')[1];
            imageData = Buffer.from(b64, 'base64');
            mimeType = image.uri.match(/data:([^;]+)/)?.[1] || 'image/png';
        } else if (image.uri) {
            const imgPath = path.join(dirname, image.uri);
            if (fs.existsSync(imgPath)) {
                imageData = fs.readFileSync(imgPath);
                const ext = path.extname(imgPath).toLowerCase();
                if (ext === '.png') mimeType = 'image/png';
                else if (ext === '.jpg' || ext === '.jpeg') mimeType = 'image/jpeg';
                else if (ext === '.webp') mimeType = 'image/webp';
            }
        }

        if (!imageData) return res.status(404).send('Image data empty');

        res.setHeader('Content-Type', mimeType);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.send(imageData);
    } catch (e) {
        res.status(500).send(e.message);
    }
});

app.post('/api/verify', (req, res) => {
    const { filename, globalResolution = 1024, textureSettings = {} } = req.body;
    const outputPath = path.join(GLB_OPT_DIR, filename);

    if (!fs.existsSync(outputPath)) {
        return res.status(404).json({ error: 'Archivo optimizado no encontrado.' });
    }

    try {
        const textures = extractTextureInfo(outputPath);
        const report = textures.map(tex => {
            const setting = textureSettings[tex.name];
            const expected = setting ? setting.resolution : globalResolution;
            const actual = Math.max(tex.width, tex.height);
            const passed = actual <= expected;
            const exactMatch = actual === expected;
            return {
                name: tex.name,
                mimeType: tex.mimeType,
                expected,
                actualW: tex.width,
                actualH: tex.height,
                passed,
                exactMatch,
                isCustom: !!(setting && setting.resolution !== globalResolution),
                status: exactMatch ? 'exact' : passed ? 'ok_smaller' : 'fail_oversized',
            };
        });

        res.json({
            report, summary: {
                total: report.length,
                passed: report.filter(r => r.passed).length,
                failed: report.filter(r => !r.passed).length,
                customTotal: report.filter(r => r.isCustom).length,
                customOk: report.filter(r => r.isCustom && r.passed).length
            }
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/optimize', async (req, res) => {
    const { filename, format = 'uastc', globalResolution = 1024, textureSettings = {}, compressionQuality = 5 } = req.body;
    if (!filename) return res.status(400).json({ error: 'filename requerido' });

    const inputPath = path.join(GLB_OG_DIR, filename);
    const outputFilename = filename.replace(/\.gltf$/i, '.glb');
    const outputPath = path.join(GLB_OPT_DIR, outputFilename);
    if (!fs.existsSync(inputPath)) return res.status(404).json({ error: 'Archivo no encontrado' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const send = (msg, type = 'log') => {
        res.write(`data: ${JSON.stringify({ type, msg })}\n\n`);
    };

    send(`🚀 Iniciando optimización de ${filename}...`);

    try {
        const tempBase = path.join(os.tmpdir(), `glbopt_${Date.now()}_${outputFilename}`);

        send(`\n📋 Paso 1/3: Preparando conversión y pasando WebP a PNG...`);
        execSync(`gltf-transform png "${inputPath}" "${tempBase}"`, { stdio: 'pipe' });

        const { json: baseJson } = parseGLTF(tempBase);
        const allImages = baseJson.images || [];

        send(`\n📊 Plan de optimización:`, 'info');
        const resMap = {};
        allImages.forEach((img, i) => {
            const name = img.name || `Texture_${i}`;
            const target = textureSettings[name] ? textureSettings[name].resolution : globalResolution;
            resMap[name] = target;
            const isCustom = textureSettings[name] && textureSettings[name].resolution !== globalResolution;
            send(`   ${isCustom ? '⚡' : '🌐'} ${name} → ${target}px`);
        });

        send(`\n📐 Paso 2/3: Aplicando resoluciones...`);
        const uniqueRes = [...new Set(Object.values(resMap))].sort((a, b) => b - a);

        if (uniqueRes.length === 1) {
            execSync(`gltf-transform resize "${tempBase}" "${outputPath}" --width ${uniqueRes[0]} --height ${uniqueRes[0]}`, { stdio: 'pipe' });
        } else {
            execSync(`gltf-transform resize "${tempBase}" "${outputPath}" --width ${uniqueRes[0]} --height ${uniqueRes[0]}`, { stdio: 'pipe' });
            for (const [name, target] of Object.entries(resMap)) {
                send(`   🔧 Reduciendo "${name}" a ${target}px...`);
                execSync(`gltf-transform resize "${outputPath}" "${outputPath}" --width ${target} --height ${target} --pattern "*${name}*"`, { stdio: 'pipe' });
            }
        }

        send(`\n✨ Paso 3/3: Comprimiendo a KTX2 (${format})...`);
        const qLevel = format === 'etc1s'
            ? Math.max(1, Math.min(255, Math.round(compressionQuality * 25.5)))
            : Math.max(0, Math.min(4, Math.round((compressionQuality - 1) / 9 * 4)));
        const formatArgs = format === 'etc1s' ? `--quality ${qLevel}` : `--level ${qLevel}`;

        execSync(`gltf-transform ${format} "${outputPath}" "${outputPath}" ${formatArgs}`, { stdio: 'pipe' });

        if (fs.existsSync(tempBase)) fs.unlinkSync(tempBase);

        const stat = fs.statSync(outputPath);
        // If input was a .gltf, original size sum of all files is harder to get, 
        // fallback to main file size but note it is just an approximation if there were external files.
        const origStat = fs.statSync(inputPath);
        const reduction = (((origStat.size - stat.size) / origStat.size) * 100).toFixed(1);

        // Envía el nuevo nombre de archivo final validando si mutó
        send(JSON.stringify({ filename: outputFilename }), 'filename_update');

        send(`\n✅ ¡Optimización completada!`, 'success');
        send(`📦 Reducción: ${reduction}% (${(origStat.size / 1024 / 1024).toFixed(2)}MB → ${(stat.size / 1024 / 1024).toFixed(2)}MB)`, 'info');
        send('DONE', 'done');

    } catch (e) {
        send(`❌ Error: ${e.message}`, 'error');
        send('DONE', 'done');
    }
    res.end();
});

app.listen(PORT, () => {
    console.log(`\n🚀 GLB Optimizer API @ http://localhost:${PORT}`);
    console.log(`📁 Input:  ${GLB_OG_DIR}`);
    console.log(`📁 Output: ${GLB_OPT_DIR}\n`);
});
