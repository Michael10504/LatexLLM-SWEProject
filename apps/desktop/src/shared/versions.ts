export interface VersionSummary {
    number?: number;
    rev?: number;
    id: string;
    projectId: string;
    relativePath: string;
    authorId: string;
    label: string;
    createdAt: number;
}

export interface VersionSnapshot extends VersionSummary {
    content: string;
}

export interface VersionApi {
    inspectVersion(data: {projectId: string; versionId: string}): Promise<{mainFile: string; files: {path: string; sizeBytes: number; encoding: string}[]}>;
    createVersion(data: Omit<VersionSnapshot, 'id' | 'createdAt' | 'label'> & { label?: string }): Promise<VersionSummary>;
    listVersions(data: { projectId: string; relativePath?: string }): Promise<VersionSummary[]>;
    getVersion(data: { projectId: string; versionId: string; relativePath?: string }): Promise<VersionSnapshot & {files?: string[]}>;
    restoreVersion(data: { projectId: string; versionId: string; relativePath?: string; server?: boolean }):
        Promise<VersionSnapshot | { server: true; status: import('./sync').SyncStatus }>;
}
