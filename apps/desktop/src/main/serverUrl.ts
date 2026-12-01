import { execFileSync } from 'node:child_process';
import path from 'node:path';

export const LOCAL_SERVER_URL = 'http://127.0.0.1:3443';

export function desktopServerUrl(): string {
    let configured = process.env.LTX_SERVER_URL;
    // An already-open IDE can launch Electron without inheriting a value saved by setx.
    if (!configured && process.platform === 'win32' && process.env.SystemRoot) {
        const reg = path.join(process.env.SystemRoot, 'System32', 'reg.exe');
        try {
            const value = execFileSync(reg, ['query', 'HKCU\\Environment', '/v', 'LTX_SERVER_URL'], {
                encoding: 'utf8', windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore']
            });
            configured = /^\s*LTX_SERVER_URL\s+REG_SZ\s+(.+)$/im.exec(value)?.[1].trim();
        } catch { /* A local installation can have no saved server address. */ }
    }
    return new URL(configured || LOCAL_SERVER_URL).origin;
}
