/** What the config use cases need from a repository checkout. Paths are repository-relative. */
export interface RepositoryFiles {
  /** The file's UTF-8 text, or null when it does not exist. */
  read(path: string): Promise<string | null>;
  exists(path: string): Promise<boolean>;
  write(path: string, text: string): Promise<void>;
}
