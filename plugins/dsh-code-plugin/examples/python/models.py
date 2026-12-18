"""Domain models for the billing example.

Deliberately small and stdlib-only, so the preview's Python navigation can be
verified without installing a project venv.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum


class Channel(str, Enum):
    """How a customer is notified."""

    EMAIL = "email"
    SMS = "sms"
    NONE = "none"


@dataclass(frozen=True)
class Customer:
    """One billable customer."""

    customer_id: str
    name: str
    channel: Channel = Channel.EMAIL
    vip: bool = False

    @property
    def display_name(self) -> str:
        """Name to show on the invoice."""
        return self.name.strip() or self.customer_id


@dataclass
class LineItem:
    """One billable line."""

    sku: str
    unit_price: float
    quantity: int = 1

    @property
    def subtotal(self) -> float:
        """Unit price times quantity, rounded to cents."""
        return round(self.unit_price * self.quantity, 2)


@dataclass
class Invoice:
    """An invoice that starts unpaid and collects line items."""

    invoice_id: str
    customer: Customer
    items: list[LineItem] = field(default_factory=list)
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    paid: bool = False

    def add(self, item: LineItem) -> None:
        """Append one line item."""
        self.items.append(item)

    @property
    def total(self) -> float:
        """Sum of every line subtotal."""
        return round(sum(item.subtotal for item in self.items), 2)

    def mark_paid(self) -> bool:
        """Flag the invoice as paid; returns the new state."""
        self.paid = True
        return self.paid
