import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { randomUUID } from 'node:crypto';
import type { IpcMain } from 'electron';
import { app } from 'electron';
import {
    DockerCompileService,
    SandboxRunner,
    StubCompileService,
    registerCompileIpc,
    type CompileBackend,
    type ProjectResolver
} from '@latexllm/compile-service';

/**
 * WS-3 wiring for the Electron main process.
 *
 * Environment switches (all off by default):
 *   LTX_STUB_COMPILE=1  use StubCompileService (no Docker; sample PDF after 1 s)
 *   LTX_DEV=1           renderer may skip the login overlay (dev only: auth backend not wired yet)
 */
export interface Ws3Options {
    cacheDir: string;
    resolveProject: ProjectResolver;
}

export function registerWs3(ipcMain: IpcMain, opts: Ws3Options): void {
    const useStub = process.env.LTX_STUB_COMPILE === '1';
    const runner = useStub ? undefined : new SandboxRunner();
    const impl = runner
        ? new DockerCompileService({ cacheDir: opts.cacheDir, sandbox: runner })
        : new StubCompileService();
    const service: CompileBackend = impl;

    // B5: remove containers left over from a crash. Runs in the background so the window opens at once
    // (Docker can take a while to answer while it starts); compiles wait for it. Never throws.
    const orphansCleaned: Promise<unknown> = runner ? runner.cleanupOrphans() : Promise.resolve(0);
    const backend: CompileBackend = {
        compile: async (p) => { await orphansCleaned; return service.compile(p); },
        cancel: (id) => service.cancel(id),
        getLatestLog: (p) => service.getLatestLog(p),
        getLastGoodPdf: service.getLastGoodPdf?.bind(service),
        getFirstError: (p) => impl.getFirstError(p),
        // TR-01.1 (Tasks 6-8): silent shadow compile before Accept. Waits for the orphan cleanup like a real compile.
        validateProposedPatch: async (p, file, content) => { await orphansCleaned; return impl.validateProposedPatch(p, file, content); },
        cancelValidation: (id) => impl.cancelValidation(id)
    };

    registerCompileIpc(ipcMain, backend, opts.resolveProject);

    ipcMain.handle('ws3:validateProposal', async (_event, id, file, content) => {
        if (!runner || typeof id !== 'string' || typeof file !== 'string' ||
            typeof content !== 'string' || content.length > 2_000_000) return false;
        const project = opts.resolveProject(id);
        if (!project || !file.endsWith('.tex') || !file.split('/').every((part: string) =>
            /^[a-zA-Z0-9_ .-]+$/.test(part) && part !== '..' && part !== '.')) return false;
        await orphansCleaned;
        const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'latex-review-'));
        const shadow = {id: randomUUID(), rootDir: path.join(temp, 'project')};
        try {
            await fs.cp(project.rootDir, shadow.rootDir, {recursive: true, filter: async entry =>
                !(await fs.lstat(entry)).isSymbolicLink() && !['.git','.recovery'].includes(path.basename(entry))});
            const target = path.join(shadow.rootDir, file);
            const relative = path.relative(await fs.realpath(shadow.rootDir), await fs.realpath(target));
            if (!relative || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)
                || !(await fs.stat(target)).isFile()) return false;
            await fs.writeFile(target, content, 'utf8');
            const compiler = new DockerCompileService({cacheDir: path.join(temp, 'cache'), sandbox: runner});
            return (await compiler.compile(shadow)).status === 'SUCCESS';
        } finally {
            try { await runner.stop(shadow.id); }
            finally { await fs.rm(temp, {recursive: true, force: true}); }
        }
    });

    // Tells the renderer which mode it runs in (shown in the status bar; enables the dev login skip).
    ipcMain.handle('ws3:info', () => ({ stub: useStub, dev: process.env.LTX_DEV === '1' }));

    // Stop the warm containers on exit (B5). Containers are named per project, so stop the ones we used.
    const used = new Set<string>();
    ipcMain.on('ws3:projectOpened', (_e, id: unknown) => {
        if (typeof id === 'string' && id.length > 0 && id.length <= 200) used.add(id);
    });
    let stopping = false;
    app.on('before-quit', (event) => {
        if (!runner || stopping || used.size === 0) return;
        stopping = true;
        event.preventDefault();
        Promise.allSettled([...used].map((id) => runner.stop(id))).finally(() => app.quit());
    });
}
