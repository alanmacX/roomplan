from collections import defaultdict
from datetime import date


def recommend(devices, history):
    """Estimate daily loads from the closest weekdays in the local usage history."""
    today = date.today()
    daily = defaultdict(lambda: defaultdict(float))
    for row in history:
        day = date.fromisoformat(row["day"])
        if day < today:
            daily[row["device"]][day] += row["kwh"]

    def distance(day):
        gap = abs(day.weekday() - today.weekday())
        return min(gap, 7-gap) + (today-day).days / 90

    advice = []
    for device in devices:
        if device["capacity"] or not device["on"] or device["type"] not in {
            "ac", "lamp", "fan", "floor_heat", "purifier", "humidifier", "dehumidifier"
        }:
            continue
        samples = daily[device["id"]]
        neighbors = sorted(samples, key=distance)[:5]
        baseline = sum(samples[d] for d in neighbors) / max(1, len(neighbors))
        waste = device["waste"]
        excess = len(neighbors) >= 3 and device["kwh"] > 1.3 * baseline
        saving = (device["watts"] - device["idle"]) / 1000
        if saving > 0:
            advice.append(dict(name=device["name"], saving=saving, waste=waste,
                               excess=excess, baseline=baseline, samples=len(neighbors)))
    advice.sort(key=lambda a: (a["waste"], a["excess"], a["saving"]), reverse=True)
    return {"advice": advice[:5]}
