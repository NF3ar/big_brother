from abc import ABC, abstractmethod

from stripe import StripeClient


class PaymentGateway(ABC):
    @abstractmethod
    def pay(self, amount: int) -> None: ...

    @abstractmethod
    def refund(self, payment_id: str) -> None: ...


class StripeAdapter(PaymentGateway):
    def __init__(self, client: StripeClient) -> None:
        self._client = client

    def pay(self, amount: int) -> None:
        self._client.charge(amount * 100)

    def refund(self, payment_id: str) -> None:
        self._client.reverse(payment_id)


class FakeGateway(PaymentGateway):
    def pay(self, amount: int) -> None:
        pass

    def refund(self, payment_id: str) -> None:
        pass


def create_gateway(live: bool) -> PaymentGateway:
    if live:
        return StripeAdapter(StripeClient("key"))
    return FakeGateway()
