import Stripe from "stripe";

export interface PaymentGateway { pay(amount: number): void; refund(id: string): void }

export class StripeAdapter implements PaymentGateway {
  constructor(private readonly client: Stripe) {}
  pay(amount: number) { this.client.charge(amount * 100); }
  refund(id: string) { this.client.reverse(id); }
}

export class FakeGateway implements PaymentGateway {
  pay() {}
  refund() {}
}

export function createGateway(live: boolean): PaymentGateway {
  if (live) return new StripeAdapter(new Stripe("key"));
  return new FakeGateway();
}
