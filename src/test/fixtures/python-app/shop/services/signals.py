class Signal:
    def __init__(self) -> None:
        self._listeners = []

    def subscribe(self, listener) -> None:
        self._listeners.append(listener)

    def notify(self) -> None:
        for listener in list(self._listeners):
            listener()
