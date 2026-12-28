export const KNOWLEDGE_FILE_TYPES = ['pdf', 'docx', 'txt', 'md'] as const;
export type KnowledgeFileType = (typeof KNOWLEDGE_FILE_TYPES)[number];

export interface KnowledgeSourceDto {
  id: string;
  title: string;
  kind: 'file' | 'text';
  /** `ready` sources can be searched. */
  status: 'processing' | 'ready' | 'failed';
  error: string | null;
  characters: number;
  createdAt: string;
  updatedAt: string;
}
export interface KnowledgeSourceDetailDto extends KnowledgeSourceDto {
  /** For files, the text that was read from the file. The file itself is not kept. */
  text: string;
}
export interface KnowledgePassageDto {
  sourceId: string;
  title: string;
  text: string;
  /** Similarity from 0 to 1. */
  score: number;
}
