import type { Ws3Api } from '@latexllm/compile-service';
import type { IntegrationApi } from '../shared/integration';
import type { AtomicEdit } from './renderer';
import type { RecoveredFile } from '../main/recoveryService';
import type { VersionApi } from '../shared/versions';

export {};

declare global {
    interface Project {
        remoteProjectId?: string | null;
        /** Set when the project is synced with a server other than the one the app uses now. */
        otherServer?: string | null;
        mainFile?: string;
        id: string;
        name: string;
        ownerId: string;
        role: 'OWNER' | 'EDITOR' | 'VIEWER';
        createdAt: string;
        updatedAt: string;
    }

    interface StorageStats {
        fileCount: number;
        totalSizeBytes: number;
    }

    interface Window {
        sync: import('../shared/sync').SyncApi;
        integration: IntegrationApi;
        editorSelection?: () => { projectId: string | null; file: string; role: string; from: number; revision: number; text: string; document: string };
        electronAPI: VersionApi & {
            writeRecovery(data: { projectId: string; relativePath: string; content: string }): Promise<void>;
            checkRecovery(data: { projectId: string }): Promise<RecoveredFile[]>;
            clearRecovery(data: { projectId: string; relativePath?: string }): Promise<void>;
            ping: () => Promise<string>;
            createProject: (data: {
                name: string;
                ownerId: string;
            }) => Promise<Project>;
            listProjects: (data: {
                ownerId: string;
            }) => Promise<Project[]>;
            deleteProject: (data: {
                id: string;
            }) => Promise<{ success: boolean }>;
            readFile: (data: {
                projectId: string;
                relativePath: string;
            }) => Promise<string>;
            saveFile: (data: {
                projectId: string;
                relativePath: string;
                content: string;
            }) => Promise<{ success: boolean }>;
            getStorageStats: (data: {
                projectId: string;
            }) => Promise<StorageStats>;
        };
        /** Active editor hooks for the compile panel and DiffView. */
        EditorView?: {
            applyAtomicChanges(edits: AtomicEdit[]): void;
            open(relativePath: string): Promise<void>;
            setCursor(line: number): void;
            saveAll(): Promise<void>;
        };
        /** WS-3 compile + preview bridge (see src/preload/preload.ts). */
        ws3: Ws3Api & {
            validateProposal(projectId: string, file: string, content: string): Promise<boolean>;
            info: () => Promise<{ stub: boolean; dev: boolean }>;
            projectOpened: (projectId: string) => void;
        };
    }
}
