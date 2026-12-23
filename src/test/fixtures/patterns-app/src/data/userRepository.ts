import { Database } from "./database";

export interface User { id: string; name: string }

export class UserRepository {
  private readonly rows = new Map<string, User>();
  find(id: string): User | undefined { Database.get().query("select"); return this.rows.get(id); }
  save(user: User): void { this.rows.set(user.id, user); }
  delete(id: string): void { this.rows.delete(id); }
}
