/**
 * TypeScript outline sample: interface, type, enum, namespace,
 * class members, constructor, methods, and a top-level function.
 */
export interface Repository<T> {
  find(id: string): T | undefined
  save(value: T): void
}

export type Identifier = string

export enum Status {
  Active,
  Archived,
}

export namespace RepositoryUtil {
  export function describe(id: Identifier): string {
    return `repository:${id}`
  }
}

export class UserService {
  private readonly cache = new Map<string, string>()
  public active = true

  constructor(private readonly repo: Repository<string>) {}

  async load(id: Identifier): Promise<string> {
    return this.repo.find(id) ?? ''
  }

  private clear(): void {
    this.cache.clear()
  }
}

export const createService = (repo: Repository<string>): UserService => new UserService(repo)
