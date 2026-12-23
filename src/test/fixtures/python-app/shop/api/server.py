from fastapi import FastAPI

from shop import data
from shop.services.checkout import Checkout
from shop.services.payment import create_gateway

app = FastAPI()


@app.post("/api/buy")
def buy(user_id: str, amount: int) -> None:
    Checkout(data.UserRepository(), create_gateway(False)).buy(user_id, amount)
