from ..data import UserRepository
from .payment import PaymentGateway


class Checkout:
    def __init__(self, users: UserRepository, gateway: PaymentGateway) -> None:
        self._users = users
        self._gateway = gateway

    def buy(self, user_id: str, amount: int) -> None:
        if self._users.find(user_id):
            self._gateway.pay(amount)
