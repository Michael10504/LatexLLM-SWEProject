/**
 * Share link formats (SCRUM-55/56, SRS FR-09.1/09.2).
 *
 * What the Owner copies and sends:   https://<server>/join/<token>
 * What the browser page hands over:  latexllm://join?server=<server origin>&token=<token>
 *
 * Both forms name the server that holds the project. The app only accepts a
 * link for the server it is configured to use: following a link to another
 * server would send the user's sign-in to whoever wrote the link.
 */
export const SHARE_PROTOCOL = 'latexllm';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export interface ShareLink { origin: string; token: string }

function httpOrigin(value: string): string | null {
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
        if (url.username || url.password) return null;
        return url.origin;
    } catch { return null; }
}

/** Accepts either link form, with surrounding whitespace. Returns null for anything else. */
export function parseShareLink(input: unknown): ShareLink | null {
    if (typeof input !== 'string' || input.length > 2048) return null;
    let url: URL;
    try { url = new URL(input.trim()); } catch { return null; }
    if (url.protocol === SHARE_PROTOCOL + ':') {
        // latexllm://join?... parses with host "join" (some shells add a trailing slash).
        if (url.hostname.toLowerCase() !== 'join' || !['', '/'].includes(url.pathname)) return null;
        const server = url.searchParams.get('server');
        const token = url.searchParams.get('token');
        const origin = server && httpOrigin(server);
        return origin && token && TOKEN.test(token) ? { origin, token } : null;
    }
    const origin = httpOrigin(url.href);
    const match = /^\/join\/([^/]+)\/?$/.exec(url.pathname);
    if (!origin || !match || url.search || !TOKEN.test(match[1])) return null;
    return { origin, token: match[1] };
}

export function buildShareLink(serverBaseUrl: string, token: string): string {
    if (!TOKEN.test(token)) throw new Error('Invalid share token.');
    return new URL('/join/' + token, serverBaseUrl).href;
}

export function sameServer(a: string, b: string): boolean {
    const left = httpOrigin(a), right = httpOrigin(b);
    return !!left && left === right;
}

/** The latexllm:// argument Windows passes when a link starts or re-launches the app. */
export function findLinkArgument(argv: readonly string[]): string | null {
    return argv.find(arg => typeof arg === 'string' && arg.toLowerCase().startsWith(SHARE_PROTOCOL + ':')) ?? null;
}
