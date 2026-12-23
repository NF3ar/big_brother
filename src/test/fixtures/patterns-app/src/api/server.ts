import { Checkout } from "../services/checkout";
import { createGateway } from "../services/payment";
import { UserRepository } from "../data/userRepository";

export const checkout = new Checkout(new UserRepository(), createGateway(false));
