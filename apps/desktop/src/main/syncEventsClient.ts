import type WebSocket from 'ws';
import type { SyncEvent } from '../shared/sync';

const reasons: Record<number, string> = { 4001: 'ROLE_DOWNGRADED', 4401: 'SESSION_INVALIDATED', 4403: 'ACCESS_REVOKED', 4410: 'PROJECT_DELETED' };

/** Receives application notifications. The ws library handles protocol pongs. */
export class SyncEventsClient {
    private socket?: WebSocket;
    private retry?: ReturnType<typeof setTimeout>;
    private generation = 0;

    stop() {
        this.generation++;
        clearTimeout(this.retry);
        if (this.socket?.readyState === 1) this.socket.close();
        else this.socket?.terminate();
        this.socket = undefined;
    }

    constructor(private connect: (remote: string) => WebSocket, private notify: (event: SyncEvent) => void) {}

    open(projectId: string, remote: string) {
        this.stop();
        const generation = this.generation;
        let attempts = 0;
        const dial = () => {
            if (generation !== this.generation) return;
            const socket = this.socket = this.connect(remote);
            let finished = false;
            const finish = (code: number) => {
                if (finished || generation !== this.generation) return;
                finished = true;
                const reason = reasons[code];
                this.notify({ projectId, type: reason ? 'FORCE_DISCONNECT' : 'DISCONNECTED', reason });
                if (generation !== this.generation || (reason && code !== 4001)) return;
                this.retry = setTimeout(dial, code === 4001 ? 0 : Math.min(30000, 500 * 2 ** attempts++));
            };
            socket.on('error', () => { /* close handles retries */ });
            socket.on('unexpected-response', (_request, response) => {
                response.resume();
                finish(({401: 4401, 403: 4403, 404: 4410} as Record<number,number>)[response.statusCode ?? 0] ?? 1006);
                socket.terminate();
            });
            socket.on('close', finish);
            socket.on('message', raw => {
                if (generation !== this.generation || finished) return;
                let event: SyncEvent;
                try { event = JSON.parse(raw.toString()); } catch { return; }
                if (!event || event.projectId !== remote) return;
                if (event.type === 'FORCE_DISCONNECT') {
                    const code = Object.keys(reasons).find(key => reasons[Number(key)] === event.reason);
                    if (code) { finish(Number(code)); socket.close(); }
                } else if (event.type === 'REVISION' || event.type === 'HELLO' || event.type === 'ROLE_UPDATED') {
                    if (event.type !== 'REVISION' && !['OWNER','EDITOR','VIEWER'].includes(event.role ?? '')) return;
                    attempts = 0;
                    this.notify({ ...event, projectId });
                }
            });
        };
        dial();
    }
}
