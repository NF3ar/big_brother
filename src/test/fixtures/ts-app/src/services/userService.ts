import { UserRepository, type User } from "@data/userRepository";
import { bus } from "./events.js";

export class UserService {
  private readonly users = new UserRepository();
  register(user: User) {
    this.users.save(user);
    bus.emit("user:registered", user);
  }
}
