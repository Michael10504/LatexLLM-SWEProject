import * as fs from 'fs';
import * as path from 'path';
import { ProjectFile, StorageStats } from './types';
import { randomUUID } from 'node:crypto';
import { BINARY_EXTENSIONS, TEXT_EXTENSIONS, MAX_FILES, MAX_PROJECT_BYTES, checkProjectLimits, encodeContent, isCompileOutput, isTextPath, normalisePath } from './syncFileRules';
import type { Tree } from '../shared/sync';
import { changes } from './merge';

export function resolveProjectFile(projectDir: string, relativePath: string): string {
    if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath)) throw new Error('Invalid file path.');
    const root = path.resolve(projectDir);
    if (fs.existsSync(root) && fs.lstatSync(root).isSymbolicLink()) throw new Error('Symbolic project roots are not allowed.');
    const target = path.resolve(root, relativePath);
    const relative = path.relative(root, target);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Path outside project.');
    let current = root;
    for (const part of relative.split(path.sep)) {
        current = path.join(current, part);
        if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Symbolic links are not allowed in project files.');
    }
    return target;
}

function isMetadataDirectory(name: string): boolean {
    return ['.recovery', '.versions', '.sync', '.git'].includes(name.toLowerCase());
}

export function documentPath(root: string, relativePath: string): string {
    const target = resolveProjectFile(root, relativePath);
    if (isMetadataDirectory(path.relative(root, target).split(path.sep)[0])) {
        throw new Error('Reserved project metadata directory.');
    }
    return target;
}

export class FileStore {
    private baseDir: string;
    private readonly ALLOWED_EXTENSIONS = new Set<string>([...TEXT_EXTENSIONS, ...BINARY_EXTENSIONS]);

    constructor(baseDir: string) {
        this.baseDir = baseDir;
        if (!fs.existsSync(this.baseDir)) {
            fs.mkdirSync(this.baseDir, { recursive: true });
        }
    }

    public getProjectPath(projectId: string): string {
        if (typeof projectId !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(projectId)) {
            throw new Error('Invalid project identifier.');
        }
        return path.join(this.baseDir, projectId);
    }

    public initProjectDirectory(projectId: string): string {
        const projectPath = this.getProjectPath(projectId);
        if (!fs.existsSync(projectPath)) {
            fs.mkdirSync(projectPath, { recursive: true });
        }
        // Create default main.tex (FR-01.1)
        const mainTexPath = path.join(projectPath, 'main.tex');
        if (!fs.existsSync(mainTexPath)) {
            const initialContent = `% Main LaTeX Document\n\\documentclass{article}\n\\begin{document}\nWelcome to your project!\n\\end{document}`;
            fs.writeFileSync(mainTexPath, initialContent, 'utf-8');
        }
        return projectPath;
    }

    public calculateStats(projectId: string, mainFile = 'main.tex'): StorageStats {
        const projectPath = this.getProjectPath(projectId);
        if (!fs.existsSync(projectPath)) return { fileCount: 0, totalSizeBytes: 0 };

        let fileCount = 0;
        let totalSizeBytes = 0;

        const traverse = (dir: string) => {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const entry of entries) {
                if (isMetadataDirectory(entry.name)) continue;
                const fullPath = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    traverse(fullPath);
                } else if (entry.isFile() && this.ALLOWED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
                    && !isCompileOutput(path.relative(projectPath, fullPath), mainFile)) {
                    fileCount++;
                    const stats = fs.statSync(fullPath);
                    totalSizeBytes += stats.size;
                }
            }
        };

        traverse(projectPath);
        return { fileCount, totalSizeBytes };
    }

    public validateNewFile(projectId: string, fileName: string, incomingSizeBytes: number, mainFile = 'main.tex'): void {
        const ext = path.extname(fileName).toLowerCase();
        if (!this.ALLOWED_EXTENSIONS.has(ext)) {
            throw new Error(`Invalid file extension '${ext}'. Allowed: .tex, .bib, .sty, .png, .jpg, .pdf`);
        }

        const currentStats = this.calculateStats(projectId, mainFile);
        if (currentStats.fileCount >= MAX_FILES) {
            throw new Error(`Project file count limit reached (${MAX_FILES} files max).`);
        }

        if (currentStats.totalSizeBytes + incomingSizeBytes > MAX_PROJECT_BYTES) {
            throw new Error(`Project storage limit exceeded (100 MB max).`);
        }
    }

    public saveFile(projectId: string, relativePath: string, content: string | Buffer, mainFile = 'main.tex'): void {
        const filePath = documentPath(this.getProjectPath(projectId), relativePath);
        const key = this.syncPath(projectId, relativePath, mainFile);
        if (path.resolve(this.getProjectPath(projectId), key) !== filePath) throw new Error('Non-canonical file path.');
        const data = typeof content === 'string' ? Buffer.from(content, encodeContent(key, content).encoding) : content;
        const bytes = data.byteLength;
        const previousSize = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
        if (this.calculateStats(projectId, mainFile).totalSizeBytes - previousSize + bytes > MAX_PROJECT_BYTES) throw new Error('Project storage limit exceeded (100 MB max).');

        // Validate if creating a new file
        if (!fs.existsSync(filePath)) {
            this.validateNewFile(projectId, path.basename(relativePath), bytes, mainFile);
        }

        const dir = path.dirname(filePath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        fs.writeFileSync(filePath, data);
    }

    public readFile(projectId: string, relativePath: string): string {
        const filePath = documentPath(this.getProjectPath(projectId), relativePath);
        if (!fs.existsSync(filePath)) {
            throw new Error(`File not found: ${relativePath}`);
        }
        return fs.readFileSync(filePath, isTextPath(relativePath) ? 'utf8' : 'base64');
    }

    public syncPath(id: string, raw: string, main: string): string {
        const key = normalisePath(raw);
        if (key.split('/').some(isMetadataDirectory) || isCompileOutput(key, main)) throw new Error('Reserved synchronization path.');
        if (process.platform === 'win32' && key.split('/').some(part =>
            /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part))) throw new Error('Invalid Windows filename.');
        documentPath(this.getProjectPath(id), key);
        return key;
    }

    public scan(id: string, main: string): Tree {
        const root = this.getProjectPath(id);
        const tree: Tree = {};
        let count = 0, bytes = 0;
        const walk = (folder: string) => {
            for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
                if (isMetadataDirectory(entry.name) || entry.isSymbolicLink()) continue;
                const file = path.join(folder, entry.name);
                if (entry.isDirectory()) { walk(file); continue; }
                const relative = path.relative(root, file).split(path.sep).join('/');
                if (!entry.isFile() || isCompileOutput(relative, main) || !this.ALLOWED_EXTENSIONS.has(path.extname(relative).toLowerCase())) continue;
                const key = this.syncPath(id, relative, main);
                if (key !== relative) throw new Error('Ambiguous project path: ' + relative);
                bytes += fs.statSync(file).size;
                checkProjectLimits(++count, bytes);
                const data = fs.readFileSync(file);
                tree[key] = isTextPath(key) ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data) : data.toString('base64');
            }
        };
        if (fs.existsSync(root)) {
            if (fs.lstatSync(root).isSymbolicLink()) throw new Error('Invalid project root.');
            walk(root);
        }
        return tree;
    }

    public validateTree(id: string, main: string, tree: Tree): void {
        const names = new Set<string>();
        let bytes = 0;
        for (const [key, content] of Object.entries(tree)) {
            if (this.syncPath(id, key, main) !== key) throw new Error('Non-canonical project path.');
            const name = process.platform === 'win32' ? key.toLowerCase() : key;
            if (names.has(name)) throw new Error('File names collide on this device.');
            names.add(name);
            bytes += encodeContent(key, content).sizeBytes;
        }
        checkProjectLimits(names.size, bytes);
    }

    public applyTree(id: string, main: string, before: Tree, after: Tree): void {
        this.validateTree(id, main, after);
        for (const change of changes(before, after)) {
            const target = documentPath(this.getProjectPath(id), change.path);
            const encoding = isTextPath(change.path) ? 'utf8' : 'base64';
            const current = fs.existsSync(target) ? fs.readFileSync(target, encoding) : undefined;
            if (current === after[change.path]) continue; // replay following an interrupted pull
            if (current !== before[change.path]) throw new Error('File changed during synchronization: ' + change.path);
            if (change.op === 'delete') fs.unlinkSync(target);
            else {
                fs.mkdirSync(path.dirname(target), { recursive: true });
                const temporary = target + '.' + randomUUID() + '.tmp';
                try {
                    fs.writeFileSync(temporary, change.content, { encoding, flag: 'wx' });
                    fs.renameSync(temporary, target);
                } finally { fs.rmSync(temporary, { force: true }); }
            }
        }
    }

    public deleteProjectFiles(projectId: string): void {
        const projectPath = this.getProjectPath(projectId);
        if (fs.existsSync(projectPath)) {
            fs.rmSync(projectPath, { recursive: true, force: true });
        }
    }
}
