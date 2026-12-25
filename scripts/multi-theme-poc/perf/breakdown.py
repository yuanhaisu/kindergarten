"""Cumulative growth-page timestamps, from onShow through the layout probe."""

STAGES = ("login", "rights", "pair", "overview", "feed", "joined", "vue", "wx")


def validate(row):
    stages = row.get("stages")
    if row.get("page") != 2 or type(stages) is not dict or set(stages) != set(STAGES):
        raise ValueError("invalid growth stage fields")
    values = [stages[k] for k in STAGES]
    data, render = row.get("data_ms"), row.get("render_ms")
    if any(type(t) is not int or not 0 <= t < 65535 for t in [*values, data, render]):
        raise ValueError("invalid growth timestamp")
    login, rights, pair, overview, feed, joined, vue, wx = values
    if not (login <= rights <= pair <= min(overview, feed)
            and max(overview, feed) <= joined <= data <= vue <= wx <= render):
        raise ValueError("out-of-order growth timestamps")


def check_mode(row, enabled):
    if type(enabled) is not bool:
        raise ValueError("invalid growthBreakdown flag")
    if enabled and row.get("page") == 2:
        validate(row)
    elif "stages" in row:
        raise ValueError("unexpected growth stages")
