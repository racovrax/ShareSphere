import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { composeDown, composeUp, composeUpForceRecreate, dockerLoadTar, ensureDockerRunning, diagnoseDockerBinary } from '../src/docker.js';
import { waitForHttpOk } from '../src/wait.js';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
function getBundledReleaseComposePath() {
    const candidate = path.join(process.resourcesPath, 'docker-compose.release.yml');
    return fs.existsSync(candidate) ? candidate : null;
}
function getBundledTarPath(name) {
    const candidate = path.join(process.resourcesPath, name);
    return fs.existsSync(candidate) ? candidate : null;
}
function getExeDir() {
    // For portable builds, process.execPath points to the actual EXE.
    return path.dirname(process.execPath);
}
function getNearbyPath(name) {
    const candidate = path.join(getExeDir(), name);
    return fs.existsSync(candidate) ? candidate : null;
}
function getWritableComposePath(fileName) {
    const dir = path.join(app.getPath('userData'), 'compose');
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, fileName);
}
function getComposeFile() {
    // Prefer a colocated compose file (portable distribution).
    const near = getNearbyPath('docker-compose.release.yml');
    if (near)
        return near;
    // Otherwise use the one bundled into resources.
    const bundled = getBundledReleaseComposePath();
    if (bundled) {
        // Copy into writable location because compose may create/expect local files.
        const writable = getWritableComposePath('docker-compose.release.yml');
        try {
            fs.copyFileSync(bundled, writable);
            return writable;
        }
        catch {
            return bundled;
        }
    }
    // Dev fallback: run from repo root.
    return path.join(path.resolve(__dirname, '..', '..', '..', '..'), 'docker-compose.release.yml');
}
async function maybeLoadImages() {
    // We support two distribution styles:
    // A) tar files next to the EXE
    // B) tar files bundled in resources
    const candidates = [
        { key: 'sharesphere-backend.tar', path: getNearbyPath('sharesphere-backend.tar') || getBundledTarPath('sharesphere-backend.tar') },
        { key: 'sharesphere-frontend.tar', path: getNearbyPath('sharesphere-frontend.tar') || getBundledTarPath('sharesphere-frontend.tar') }
    ];
    for (const c of candidates) {
        if (c.path) {
            await dockerLoadTar(c.path);
        }
    }
}
function getUiUrl() {
    return process.env.SHARESPHERE_URL || 'http://localhost:4200';
}
function getProjectName() {
    return process.env.COMPOSE_PROJECT_NAME || 'sharesphere';
}
async function createWindow() {
    const win = new BrowserWindow({
        width: 1200,
        height: 800,
        title: 'ShareSphere',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false
        }
    });
    const uiUrl = getUiUrl();
    await win.loadURL(uiUrl);
}
function getLogPath() {
    const p = path.join(app.getPath('userData'), 'launcher.log');
    // Ensure the directory exists and the file exists early so users can always find it.
    try {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        if (!fs.existsSync(p))
            fs.writeFileSync(p, '');
    }
    catch {
        // ignore
    }
    return p;
}
function logLine(line) {
    try {
        fs.appendFileSync(getLogPath(), `[${new Date().toISOString()}] ${line}\n`);
    }
    catch {
        // ignore
    }
}
process.on('uncaughtException', (e) => logLine(`uncaughtException: ${e?.stack || e}`));
process.on('unhandledRejection', (e) => logLine(`unhandledRejection: ${e?.stack || e}`));
async function boot() {
    const composeFile = getComposeFile();
    const projectName = getProjectName();
    const uiUrl = getUiUrl();
    logLine(`boot: exeDir=${getExeDir()}`);
    logLine(`boot: composeFile=${composeFile}`);
    logLine(`boot: uiUrl=${uiUrl}`);
    try {
        await ensureDockerRunning();
        logLine('boot: docker running');
    }
    catch (e) {
        const diag = await diagnoseDockerBinary().catch(() => null);
        if (diag) {
            logLine(`boot: docker diagnostics: resolved=${diag.resolved}`);
            for (const c of diag.candidates) {
                logLine(`boot: docker candidate: ${c.path} exists=${c.exists}`);
            }
        }
        throw e;
    }
    await maybeLoadImages();
    logLine('boot: images loaded (if provided)');
    const restartOnStart = (process.env.SHARESPHERE_RESTART_STACK_ON_START || 'true') !== 'false';
    if (restartOnStart) {
        logLine('boot: restarting stack on start');
        try {
            await composeDown({ composeFile, projectName });
        }
        catch (e) {
            // If nothing is running yet, ignore.
            logLine(`boot: compose down ignored: ${e?.message || e}`);
        }
        await composeUpForceRecreate({ composeFile, projectName, noBuild: true });
    }
    else {
        await composeUp({ composeFile, projectName, noBuild: true });
    }
    logLine('boot: compose up finished');
    await waitForHttpOk(uiUrl, { timeoutMs: 180_000, intervalMs: 1_000 });
    logLine('boot: ui reachable');
    await createWindow();
}
function getDiagnosticsInfo() {
    return {
        composeFile: getComposeFile(),
        projectName: getProjectName(),
        exeDir: getExeDir(),
        userData: app.getPath('userData'),
        uiUrl: getUiUrl(),
        dockerVersion: process.env.DOCKER_VERSION || 'unknown',
        composeVersion: process.env.COMPOSE_VERSION || 'unknown'
    };
}
async function diagnostics() {
    try {
        return { ok: true, stage: 'config', details: getDiagnosticsInfo() };
    }
    catch (e) {
        return { ok: false, stage: 'config', details: e?.message || String(e) };
    }
}
app.whenReady().then(async () => {
    ipcMain.handle('sharesphere:diagnostics', diagnostics);
    // Create log file ASAP so it exists even if startup fails very early.
    void getLogPath();
    try {
        await boot();
    }
    catch (e) {
        const msg = e?.shortMessage || e?.message || String(e);
        const original = e?.original;
        const stderr = original?.stderr || original?.shortMessage || '';
        if (stderr)
            logLine(`boot failed stderr: ${stderr}`);
        logLine(`boot failed: ${msg}`);
        const logPath = getLogPath();
        await dialog.showErrorBox('ShareSphere failed to start', `${msg}\n\nLog file location:\n${logPath}\n\nIf the file is empty, Docker/Compose likely failed before any output was produced.`);
        app.quit();
    }
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            void createWindow();
        }
    });
});
// On close: stop containers (default) via before-quit.
app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
let shuttingDown = false;
// Optional: allow stopping containers when app quits via env var.
app.on('before-quit', async (event) => {
    // Default behavior: stop containers when the app is closed.
    // You can opt-out with SHARESPHERE_STOP_ON_EXIT=false.
    if ((process.env.SHARESPHERE_STOP_ON_EXIT || 'true') === 'false')
        return;
    if (shuttingDown)
        return;
    shuttingDown = true;
    event.preventDefault();
    try {
        await composeDown({ composeFile: getComposeFile(), projectName: getProjectName() });
    }
    catch (e) {
        // If we fail to stop containers, still allow app to exit.
        // eslint-disable-next-line no-console
        console.error(e);
    }
    finally {
        app.exit(0);
    }
});
