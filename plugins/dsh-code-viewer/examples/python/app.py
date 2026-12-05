"""Run the billing example end to end.

Open this file in the DSH preview and try:
  - Cmd+Click ``BillingService``      -> service.py
  - Cmd+Click ``LineItem``            -> models.py
  - hover ``invoice.total``           -> float property signature
  - Alt+Click ``create_invoice``      -> every call site
  - outline button                    -> classes, methods, functions
"""

from __future__ import annotations

from models import Channel, Customer, Invoice, LineItem
from service import BillingError, BillingService
from utils import format_money


def build_customer() -> Customer:
    """A VIP customer billed by SMS."""
    return Customer(customer_id="c-001", name="Ada Lovelace", channel=Channel.SMS, vip=True)


def build_items() -> list[LineItem]:
    """Three lines with different quantities."""
    return [
        LineItem(sku="notebook", unit_price=19.9, quantity=2),
        LineItem(sku="pen", unit_price=3.5, quantity=10),
        LineItem(sku="desk-lamp", unit_price=129.0),
    ]


def main() -> None:
    service = BillingService(country="CN", max_items=10)
    customer = build_customer()
    invoice = service.create_invoice(customer, build_items())

    print(f"customer : {customer.display_name}")
    print(f"items    : {len(invoice.items)}")
    print(f"subtotal : {format_money(invoice.total)}")
    print(f"tax      : {format_money(service.tax_of(invoice))}")
    print(f"total    : {format_money(service.grand_total(invoice))}")

    paid = service.charge(invoice)
    print(f"paid     : {paid.paid}")
    print(f"notify   : {service.notify(customer).value}")
    print(f"summary  : {service.summary([invoice])}")


if __name__ == "__main__":
    try:
        main()
    except BillingError as error:
        raise SystemExit(f"billing failed: {error}") from error
