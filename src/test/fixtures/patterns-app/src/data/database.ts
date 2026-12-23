export class Database {
  private static instance?: Database;
  private constructor() {}
  static get(): Database {
    return (Database.instance ??= new Database());
  }
  query(sql: string): unknown[] { return [sql]; }
}
