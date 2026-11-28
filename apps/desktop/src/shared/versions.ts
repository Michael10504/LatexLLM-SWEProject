export interface VersionSummary {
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
    createVersion(data: Omit<VersionSnapshot, 'id' | 'createdAt' | 'label'> & { label?: string }): Promise<VersionSummary>;
    listVersions(data: { projectId: string; relativePath?: string }): Promise<VersionSummary[]>;
    getVersion(data: { projectId: string; versionId: string }): Promise<VersionSnapshot>;
    restoreVersion(data: { projectId: string; versionId: string }): Promise<VersionSnapshot>;
}
