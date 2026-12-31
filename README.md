# Patungan · Split Bill

Patungan helps friends split a restaurant receipt in Indonesian rupiah. The host enters the receipt and shares a link. Guests claim what they ate, and Patungan calculates what each person owes, including shared dishes, tax, service, and discounts.

## What you can do

- Enter receipt items and adjustments by hand.
- Invite guests with a link. They can join without an account.
- Split dishes evenly between the people who claim them.
- See each person's total and flag any items nobody has claimed.
- Finalize the split, copy the results into your group chat, or reopen it to make a correction.

## Run locally

You need **Node.js 24 or newer**. Patungan uses Node.js and its built-in SQLite module, so there are no dependencies to install.

Clone this repository or download and extract it. In VS Code, open the folder containing `package.json`, then run this in the integrated terminal:

```sh
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and choose **Try a sample bill**. The demo includes a shared dish, a discount, and one unassigned item. To try the guest flow, copy the guest link and open it in another browser profile or a private window.

### If Windows blocks port 3000

Use port 4100 and open [http://127.0.0.1:4100](http://127.0.0.1:4100).

**Command Prompt**

```cmd
set "PORT=4100"
npm start
```

**PowerShell**

```powershell
$env:PORT = "4100"
npm start
```

### Try it with friends on the same Wi-Fi

Set `HOST` to `0.0.0.0` before running `npm start`. In Command Prompt, use `set "HOST=0.0.0.0"`. In PowerShell, use `$env:HOST = "0.0.0.0"`. Open the app using your computer's LAN IP and chosen port before copying the guest link. Keep the server running while people use it.

Bills are stored in `data/patungan.sqlite` by default. You can set `PATUNGAN_DB` to use a different path. Host and guest permissions are saved in the browser profile used to create or join the bill.

## How the split works

A receipt line is divided evenly among its claimants. Tax, service, and discounts are allocated in proportion to each person's share of the item subtotal. The allocator distributes leftover whole rupiah by largest fractional remainder. Ties follow join order. Unassigned items keep their own share of the adjustments until someone claims them.

The server saves each change in SQLite. Open browsers check for updates automatically. The guest link allows anyone who has it to view the bill and join while it is open. Host actions require the host's browser credential.

## Project files

| File | Purpose |
| --- | --- |
| `billing.mjs` | Whole-rupiah allocations and totals |
| `server.mjs` | HTTP API, guest and host permissions, SQLite persistence |
| `public/` | Browser interface |
| `test/` | Calculation and API tests |
| [`PRD.md`](PRD.md) | Product requirements and MVP scope |

Run the tests with `npm test`. They cover rounding, discounts, simultaneous claims, host and guest permissions, and persistence after a restart.
