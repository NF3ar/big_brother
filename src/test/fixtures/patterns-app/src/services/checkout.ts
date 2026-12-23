import type { UserRepository } from "../data/userRepository";
import type { PaymentGateway } from "./payment";

export class Checkout {
  constructor(private readonly users: UserRepository, private readonly gateway: PaymentGateway) {}
  buy(userId: string, amount: number) {
    if (this.users.find(userId)) this.gateway.pay(amount);
  }
}
