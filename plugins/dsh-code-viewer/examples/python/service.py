"""Billing service: builds invoices, applies tax, charges customers."""

from __future__ import annotations

from models import Channel, Customer, Invoice, LineItem
from utils import clamp, format_money, round_money, tax_rate_for


class BillingError(RuntimeError):
    """Raised when an invoice cannot be created or charged."""


class BillingService:
    """Create and settle invoices for one country."""

    def __init__(self, country: str = "CN", max_items: int = 50) -> None:
        self.country = country.upper()
        self.max_items = max_items
        self._invoices: dict[str, Invoice] = {}

    # -- creation ---------------------------------------------------------

    def create_invoice(self, customer: Customer, items: list[LineItem]) -> Invoice:
        """Register a new invoice for ``customer``.

        Raises:
            BillingError: when the item list is empty or too long.
        """
        self._validate(customer, items)
        invoice = Invoice(invoice_id=f"inv-{len(self._invoices) + 1}", customer=customer)
        for item in items:
            invoice.add(item)
        self._invoices[invoice.invoice_id] = invoice
        return invoice

    def _validate(self, customer: Customer, items: list[LineItem]) -> None:
        if customer.customer_id.strip() == "":
            raise BillingError("customer id must not be blank")
        if not items:
            raise BillingError("an invoice needs at least one item")
        if len(items) > self.max_items:
            raise BillingError(f"at most {self.max_items} items per invoice")
        for item in items:
            if item.quantity <= 0:
                raise BillingError(f"invalid quantity for {item.sku}")

    # -- money ------------------------------------------------------------

    def tax_of(self, invoice: Invoice) -> float:
        """Tax owed for one invoice, in the service's currency."""
        rate = tax_rate_for(self.country, vip=invoice.customer.vip)
        return round_money(invoice.total * rate)

    def grand_total(self, invoice: Invoice) -> float:
        """Invoice total plus tax."""
        return round_money(invoice.total + self.tax_of(invoice))

    def charge(self, invoice: Invoice) -> Invoice:
        """Settle one invoice; returns the same invoice once paid."""
        if invoice.paid:
            raise BillingError(f"{invoice.invoice_id} was already paid")
        amount = self.grand_total(invoice)
        clamped = clamp(amount, 0.0, 1_000_000.0)
        if clamped != amount:
            raise BillingError(f"amount out of range: {format_money(amount)}")
        invoice.mark_paid()
        return invoice

    # -- reporting --------------------------------------------------------

    def notify(self, customer: Customer) -> Channel:
        """Pick a channel for the payment notice."""
        if customer.channel is Channel.NONE:
            return Channel.EMAIL
        return customer.channel

    def summary(self, invoices: list[Invoice]) -> dict[str, float]:
        """Aggregate totals for a batch of invoices."""
        paid = [invoice for invoice in invoices if invoice.paid]
        return {
            "count": float(len(invoices)),
            "paid_count": float(len(paid)),
            "revenue": round_money(sum(invoice.total for invoice in paid)),
        }
