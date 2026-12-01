import { execFileSync } from 'node:child_process';
import path from 'node:path';

export const LOCAL_SERVER_URL = 'http://127.0.0.1:3443';

/** The server this app uses: LTX_SERVER_URL, else the value saved with setx, else the local server. */
export function desktopServerUrl(): string {
    let configured = process.env.LTX_SERVER_URL?.trim();
    // An already-open IDE can launch Electron without inheriting a value saved by setx.
    if (!configured && process.platform === 'win32' && process.env.SystemRoot) {
        const reg = path.join(process.env.SystemRoot, 'System32', 'reg.exe');
        try {
            const value = execFileSync(reg, ['query', 'HKCU\\Environment', '/v', 'LTX_SERVER_URL'], {
                encoding: 'utf8', windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore']
            });
            configured = /^\s*LTX_SERVER_URL\s+REG_(?:EXPAND_)?SZ\s+(.+)$/im.exec(value)?.[1].trim();
        } catch { /* A local installation can have no saved server address. */ }
    }
    if (!configured) return LOCAL_SERVER_URL;
    let url: URL | undefined;
    try { url = new URL(configured); } catch { /* reported below */ }
    if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
        throw new Error(`LTX_SERVER_URL is not a valid server address: "${configured}". `
            + 'Use the full address including https://, for example https://your-team.ngrok-free.app');
    }
    return url.origin;
}
