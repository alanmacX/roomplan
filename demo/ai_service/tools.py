"""Inference-side tool client. Never opens a database or runs a device command."""
import json
import sys
from pathlib import Path

RULE_SCHEMA = json.loads((Path(__file__).resolve().parents[1] / "shared/rules.json").read_text())

class Problem(Exception):
    def __init__(self, message: str, status: int = 400):
        self.status = status
        super().__init__(message)


def point_in_poly(x: float, y: float, poly: list[list[float]]) -> bool:
    odd = False
    for (a, b), (c, d) in zip(poly, poly[1:] + poly[:1]):
        if ((b > y) != (d > y)) and x < (c - a) * (y - b) / (d - b) + a:
            odd = not odd
    return odd


def room_for_point(plan: dict, x: float, y: float) -> dict | None:
    for r in plan.get("rooms", []):
        if point_in_poly(x, y, r["p"]):
            return r
    return None


def room_for_item(plan: dict, item: dict) -> dict | None:
    return room_for_point(plan, item["x"], item["y"])

def send(**msg):
    print(json.dumps(msg, ensure_ascii=False), file=sys.__stdout__, flush=True)


class Tools:
    def __init__(self):
        self.repo = self.device_layer = self
        self.model = {}

    def __getattr__(self, name):
        def call(*args, **kwargs):
            params = [None if v is self.model else v for v in args]
            if name == 'write_model':
                name_to_send = 'explain'
                params = [self.model.get("last_explanation", "")]
            else:
                name_to_send = name
            send(tool=name_to_send, args=params, kwargs=kwargs)
            response = json.loads(sys.stdin.readline())
            if 'error' in response:
                raise Problem(response['error'], response.get('status', 400))
            if response.get('model'):
                self.model.update(response['model'])
            return response.get('value')
        return call
