import { execa } from 'execa';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
let resolvedDockerCmd = null;
async function fileExists(p) {
    try {
        return fs.existsSync(p);
    }
    catch {
        return false;
    }
}
export function getWindowsDockerCandidates() {
    return [
        process.env['DOCKER_CLI_PATH'],
        path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Docker', 'Docker', 'resources', 'bin', 'docker.exe'),
        path.join(process.env['ProgramW6432'] || 'C:\\Program Files', 'Docker', 'Docker', 'resources', 'bin', 'docker.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Docker', 'Docker', 'resources', 'bin', 'docker.exe')
    ].filter((p) => Boolean(p));
}
export async function diagnoseDockerBinary() {
    const candidates = getWindowsDockerCandidates().map((p) => ({ path: p, exists: fs.existsSync(p) }));
    const resolved = await resolveDockerCmd();
    return { resolved, candidates };
}
async function resolveDockerCmd() {
    if (resolvedDockerCmd)
        return resolvedDockerCmd;
    // 0) explicit override
    const explicit = process.env['DOCKER_CLI_PATH'];
    if (explicit && fs.existsSync(explicit)) {
        resolvedDockerCmd = explicit;
        return resolvedDockerCmd;
    }
    // 1) If docker is on PATH, use it.
    try {
        await execa('docker', ['version'], { stdio: 'ignore' });
        resolvedDockerCmd = 'docker';
        return resolvedDockerCmd;
    }
    catch {
        // continue
    }
    for (const c of getWindowsDockerCandidates()) {
        if (await fileExists(c)) {
            resolvedDockerCmd = c;
            return resolvedDockerCmd;
        }
    }
    resolvedDockerCmd = 'docker';
    return resolvedDockerCmd;
}
export async function getComposeBinary() {
    const dockerCmd = await resolveDockerCmd();
    // Prefer Docker Compose v2 plugin: `<dockerCmd> compose`
    try {
        await execa(dockerCmd, ['compose', 'version'], { stdio: 'ignore' });
        return { cmd: dockerCmd, argsPrefix: ['compose'] };
    }
    catch {
        // Fallback to legacy `docker-compose`
        await execa('docker-compose', ['version'], { stdio: 'ignore' });
        return { cmd: 'docker-compose', argsPrefix: [] };
    }
}
async function sleep(ms) {
    await new Promise((r) => setTimeout(r, ms));
}
async function findDockerDesktopExeWindows() {
    const candidates = [
        path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Docker', 'Docker', 'Docker Desktop.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Docker', 'Docker', 'Docker Desktop.exe'),
        path.join(process.env['LOCALAPPDATA'] || '', 'Programs', 'Docker', 'Docker Desktop.exe'),
        path.join(process.env['ProgramW6432'] || 'C:\\Program Files', 'Docker', 'Docker', 'Docker Desktop.exe')
    ].filter(Boolean);
    const direct = candidates.find((p) => fs.existsSync(p));
    if (direct)
        return direct;
    // Fallback: desktop shortcut (common on student machines)
    try {
        const { execa } = await import('execa');
        const desktop = process.env['USERPROFILE'] ? path.join(process.env['USERPROFILE'], 'Desktop', 'Docker Desktop.lnk') : null;
        if (desktop && fs.existsSync(desktop)) {
            const ps = [
                '-NoProfile',
                '-NonInteractive',
                '-ExecutionPolicy',
                'Bypass',
                '-Command',
                `$lnk='${desktop.replace(/'/g, "''")}'; $w=New-Object -ComObject WScript.Shell; $s=$w.CreateShortcut($lnk); $s.TargetPath`
            ];
            const out = await execa('powershell', ps, { reject: false });
            const target = (out.stdout || '').trim();
            if (target && fs.existsSync(target))
                return target;
        }
    }
    catch {
        // ignore
    }
    // Registry-based lookup (works when Docker Desktop is installed elsewhere)
    // We'll query both 64-bit and 32-bit uninstall keys.
    const regKeys = [
        'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
        'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
    ];
    try {
        const { execa } = await import('execa');
        for (const key of regKeys) {
            // Find subkeys mentioning Docker Desktop
            const list = await execa('reg', ['query', key, '/s', '/f', 'Docker Desktop', '/d'], { reject: false });
            // The output may include multiple entries; try to find InstallLocation lines near a match.
            const out = `${list.stdout}\n${list.stderr}`;
            const installMatches = out.match(/InstallLocation\s+REG_\w+\s+(.+)/gi) || [];
            for (const line of installMatches) {
                const m = line.match(/InstallLocation\s+REG_\w+\s+(.+)/i);
                const loc = m?.[1]?.trim();
                if (!loc)
                    continue;
                const exe = path.join(loc, 'Docker Desktop.exe');
                if (fs.existsSync(exe))
                    return exe;
            }
        }
    }
    catch {
        // ignore
    }
    return null;
}
async function tryStartDockerDesktopWindows() {
    // Best-effort: start Docker Desktop if installed.
    const exe = await findDockerDesktopExeWindows();
    try {
        const { execa } = await import('execa');
        if (exe) {
            // Use cmd start so it acts like a user-launched app.
            await execa('cmd', ['/c', 'start', '""', exe], { windowsHide: true, detached: true, stdio: 'ignore' });
            return true;
        }
        // Fallback: try the docker-desktop URI scheme (registered by Docker Desktop)
        await execa('cmd', ['/c', 'start', '""', 'docker-desktop://'], { windowsHide: true, detached: true, stdio: 'ignore' });
        return true;
    }
    catch {
        return false;
    }
}
async function dockerDaemonReady(dockerCmd) {
    // On Windows, `docker version` can sometimes succeed even when the engine/pipe
    // used by `docker compose` isn’t ready yet. `docker info` is a better signal.
    try {
        await execa(dockerCmd, ['info'], { stdio: 'ignore' });
        return true;
    }
    catch {
        return false;
    }
}
export async function ensureDockerRunning() {
    const dockerCmd = await resolveDockerCmd();
    try {
        // Prefer daemon readiness check; fallback to version for older edge cases.
        if (await dockerDaemonReady(dockerCmd))
            return;
        await execa(dockerCmd, ['version'], { stdio: 'ignore' });
        // If version works but info doesn’t, treat it as not ready.
        throw Object.assign(new Error('Docker daemon not ready'), { code: 'DOCKER_NOT_READY' });
    }
    catch (e) {
        const raw = (e?.shortMessage || e?.message || String(e));
        const msg = raw.toLowerCase();
        // If docker binary truly isn't found.
        if (msg.includes('enoent') || msg.includes('not recognized') || (msg.includes('cannot find the file') && dockerCmd === 'docker')) {
            throw new Error('Docker was not found. Install Docker (Docker Desktop on Windows/macOS, Docker Engine on Linux) and try again.');
        }
        // Windows-specific: if we resolved an absolute docker.exe but version fails,
        // in practice this almost always means the Docker Desktop daemon isn't running / pipe not ready.
        const resolvedBinaryExists = process.platform === 'win32' && dockerCmd !== 'docker';
        // If daemon isn't running / not reachable: try to start Docker Desktop.
        const looksLikeDaemonNotRunning = resolvedBinaryExists ||
            msg.includes('docker daemon') ||
            msg.includes('is the docker daemon running') ||
            msg.includes('cannot connect') ||
            msg.includes('error during connect') ||
            msg.includes('this error may indicate that the docker daemon is not running') ||
            msg.includes('open //./pipe/docker_engine') ||
            msg.includes('open \\\\.\\pipe\\docker_engine') ||
            msg.includes('open //./pipe/dockerd') ||
            msg.includes('dockerdesktoplinuxengine') ||
            msg.includes('the system cannot find the file specified');
        if (looksLikeDaemonNotRunning) {
            if (process.platform === 'win32') {
                const started = await tryStartDockerDesktopWindows();
                const deadline = Date.now() + 240_000;
                while (Date.now() < deadline) {
                    try {
                        if (await dockerDaemonReady(dockerCmd))
                            return;
                    }
                    catch {
                        // ignore
                    }
                    await sleep(1_000);
                }
                if (started) {
                    throw new Error('Docker Desktop was started but is still not ready. Please wait for Docker Desktop to finish starting, then try again.');
                }
            }
            throw new Error('Docker is installed but not running. Please start Docker Desktop (Windows/macOS) or the docker daemon (Linux), then try again.');
        }
        // Otherwise: unknown docker failure
        throw new Error('Docker is installed but could not be used. Please ensure Docker Desktop is installed and running, then try again.');
    }
}
function formatCmd(cmd, args) {
    return [cmd, ...args.map((a) => (a.includes(' ') ? `"${a}"` : a))].join(' ');
}
async function runOrThrow(cmd, args) {
    const { execa } = await import('execa');
    try {
        await execa(cmd, args, { stdio: 'inherit' });
    }
    catch (e) {
        const msg = `Command failed with exit code ${e?.exitCode ?? 'unknown'}: ${formatCmd(cmd, args)}`;
        const err = new Error(msg);
        err.shortMessage = msg;
        err.original = e;
        // Bubble up stderr/stdout so GUI layer can log it.
        err.stderr = e?.stderr;
        err.stdout = e?.stdout;
        throw err;
    }
}
export async function dockerLoadTar(tarPath) {
    if (!fs.existsSync(tarPath)) {
        throw new Error(`Missing image archive: ${tarPath}`);
    }
    const dockerCmd = await resolveDockerCmd();
    const args = ['load', '-i', tarPath];
    await runOrThrow(dockerCmd, args);
}
export async function composeUp(opts) {
    const bin = await getComposeBinary();
    const args = [
        ...bin.argsPrefix,
        '-f',
        opts.composeFile,
        '-p',
        opts.projectName || 'sharesphere',
        'up',
        '-d'
    ];
    if (!opts.noBuild) {
        args.push('--build');
    }
    await runOrThrow(bin.cmd, args);
}
export async function composeDown(opts) {
    const bin = await getComposeBinary();
    const args = [...bin.argsPrefix, '-f', opts.composeFile, '-p', opts.projectName || 'sharesphere', 'down'];
    await runOrThrow(bin.cmd, args);
}
export async function composeLogs(opts) {
    const bin = await getComposeBinary();
    const args = [
        ...bin.argsPrefix,
        '-f',
        opts.composeFile,
        '-p',
        opts.projectName || 'sharesphere',
        'logs',
        '--tail',
        String(opts.tail ?? 200)
    ];
    await runOrThrow(bin.cmd, args);
}
export async function composeUpForceRecreate(opts) {
    const bin = await getComposeBinary();
    const args = [
        ...bin.argsPrefix,
        '-f',
        opts.composeFile,
        '-p',
        opts.projectName || 'sharesphere',
        'up',
        '-d',
        '--force-recreate'
    ];
    if (!opts.noBuild) {
        args.push('--build');
    }
    await runOrThrow(bin.cmd, args);
}
