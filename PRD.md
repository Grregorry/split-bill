# Patungan · Group Bill Splitter

## Problem

After a group meal, one person usually has to turn a receipt and a chat full of messages into individual payment amounts. Shared dishes complicate the split. Tax, service, and discounts can leave a rounding difference, so the amounts people transfer may miss the actual bill total.

Patungan is for friends, classmates, and coworkers splitting a meal in Indonesian rupiah. The host enters one receipt. Friends open a link on their phones, join by name, and claim the items they ate. Everyone can see what they owe.

## MVP workflow

1. The host creates a bill and enters item names and receipt line totals. Use one row per dish or shared receipt line.
2. The host enters the tax, service charge, and discount amounts printed on the receipt and copies the guest link.
3. Friends join without an account. Each person can claim or unclaim their own items. Multiple people can claim a shared item, and the host can also assign items on someone’s behalf.
4. The app shows the receipt total, each person’s amount, and any amount still unassigned. The host compares the total to the receipt.
5. The host finalizes after all items are assigned. The bill becomes read-only, and any participant can copy the final breakdown into the group chat. The host can reopen the bill to correct it.

## Split rules

- Amounts use whole rupiah. A shared item is split equally among the people who claimed it.
- The app allocates each receipt-wide adjustment by each person’s share of the item subtotal. With unassigned items, their share of each adjustment stays in the unassigned balance.
- For each allocation, round down and give leftover rupiah to the largest fractional shares. Break ties by stable join order. A person's discount is capped at what they owe before the discount, with any excess redistributed, so amounts stay non-negative.
- Each row uses its amount from the receipt before receipt-wide adjustments. The grand total is item subtotal plus tax and service minus discount.
- Every allocated rupiah is accounted for. Assigned amounts plus the unassigned balance equal the grand total.

## Requirements and acceptance

| Requirement | Acceptance |
| --- | --- |
| Manual receipt entry | Host can add, edit, and remove items and set the three receipt adjustments. Invalid amounts get a clear message. |
| Account-free sharing | On a reachable server, the guest link opens the same persisted bill on another browser or device. The guest link grants no host privileges. |
| Shared items | Two people can claim the same item. Each claim updates independently, and connected views pick up changes without a refresh. |
| Clear totals | The group can see the receipt total, their individual amounts, and the number and value of unassigned items. A zero subtotal cannot carry adjustments. |
| Finalization | Finalization requires at least one item and all items assigned. Guests see the locked state. The host can reopen the bill. |
| Demo | A sample restaurant bill is available from the start screen and creates an independent bill. It includes a shared dish, individual items, a discount, and service. |
| Mobile | A guest can join, claim items, and read their total at a narrow phone width. |

## First pilot

Use the app at one meal with three or four friends. Check whether guests can claim their dishes without an explanation, whether the host needs to correct any claims, and whether the final amounts match the receipt exactly. Target a complete split in under two minutes after receipt entry.

Receipt scanning, in-app transfers, payment tracking, and unequal shares are future scope.
