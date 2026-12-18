"""Pure helpers shared by the billing service."""

from __future__ import annotations


def clamp(value: float, low: float, high: float) -> float:
    """Keep ``value`` inside ``[low, high]``."""
    return max(low, min(high, value))


def round_money(value: float) -> float:
    """Round to two decimals (cents)."""
    return round(value + 1e-9, 2)


def tax_rate_for(country: str, *, vip: bool = False) -> float:
    """Flat tax rate per country, with a small VIP discount."""
    rates = {
        "CN": 0.06,
        "SG": 0.09,
        "US": 0.08,
        "DE": 0.19,
    }
    rate = rates.get(country.upper(), 0.0)
    return rate * 0.9 if vip else rate


def format_money(amount: float, currency: str = "CNY") -> str:
    """Render an amount with its currency code."""
    return f"{round_money(amount):.2f} {currency}"
