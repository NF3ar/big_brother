from dataclasses import dataclass

from .database import Database


@dataclass
class User:
    id: str
    name: str


class UserRepository:
    def __init__(self) -> None:
        self._rows: dict[str, User] = {}

    def find(self, user_id: str) -> User | None:
        Database().query("select")
        return self._rows.get(user_id)

    def save(self, user: User) -> None:
        self._rows[user.id] = user

    def delete(self, user_id: str) -> None:
        self._rows.pop(user_id)
