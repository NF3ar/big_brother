export interface User { id: string; name: string }

export class UserRepository {
  private users = new Map<string, User>();
  find(id: string) { return this.users.get(id); }
  save(user: User) { this.users.set(user.id, user); }
}
