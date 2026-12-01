export interface Project {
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

export interface ProjectFile {
    name: string;
    relativePath: string;
    sizeBytes: number;
    extension: string;
}

export interface StorageStats {
    fileCount: number;
    totalSizeBytes: number;
}
